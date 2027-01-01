const test = require('node:test'),
  assert = require('node:assert/strict');
const M = require('../game/game-model'),
  { Tracker, filesFor, effectFiles } = require('../web/shared/card-audio');
test('every configured effect exists in the local sound pack', (t) => {
  const fs = require('node:fs'),
    path = require('node:path');
  const root = path.join(__dirname, '..');
  if (!fs.existsSync(path.join(root, 'Sounds'))) return t.skip('Optional local sound pack is not installed');
  for (const filename of effectFiles) assert.ok(fs.statSync(path.join(root, filename)).size > 100, filename);
});
const camera = (zone, cardId) => ({
  type: 'camera',
  updates: [{ zoneId: zone, entries: cardId ? [{ cardId }] : [] }],
});
const observe = (zone, ids, updates = []) => ({
  type: 'camera',
  updates,
  audioObserved: [{ zoneId: zone, entries: ids.map((cardId) => ({ cardId })) }],
});

test('Geralt uses registry voices for both imported and manually uploaded entries, with no built-in fallback', () => {
  const event = { cardId: 'geralt', name: 'Geralt of Rivia', hero: true };
  for (const custom of [false, true])
    assert.deepEqual(
      filesFor(event, { cards: { geralt: { custom, files: ['media/registry-voice.mp3'] } } }, () => 0),
      ['Sounds/hero.wav', 'media/registry-voice.mp3'],
    );
  assert.deepEqual(filesFor(event, { cards: { geralt: { custom: true, files: [] } } }), ['Sounds/hero.wav']);
});

test('English and muted voice settings keep effects without falling back to Russian', () => {
  const geralt = { cardId: 'geralt', hero: true },
    effect = 'Sounds/hero.wav';
  const manifest = {
    cards: { geralt: { files: ['ru.mp3'] } },
    englishCards: { geralt: { files: ['en.mp3'] } },
  };
  assert.deepEqual(
    filesFor(geralt, manifest, () => 0, 'en'),
    [effect, 'en.mp3'],
  );
  assert.deepEqual(
    filesFor(geralt, manifest, () => 0, 'off'),
    [effect],
  );
  assert.deepEqual(
    filesFor(geralt, { cards: manifest.cards }, () => 0, 'en'),
    [effect],
  );
});

test('first appearance plays audio only; confirmation adds points without another event', () => {
  const card = M.catalog().find((c) => c.name === 'Cirilla Fiona Elen Riannon'),
    track = new Tracker();
  let state = M.blank();
  track.update(state);
  state = M.reduce(state, observe('top-melee', [card.id]));
  assert.equal(M.view(state).scores.top, 0);
  assert.equal(track.update(state).length, 1);
  assert.equal(state.soundEvents.length, 1);
  state = M.reduce(state, observe('top-melee', [card.id], camera('top-melee', card.id).updates));
  assert.equal(M.view(state).scores.top, 15);
  assert.equal(track.update(state).length, 0);
  assert.equal(state.soundEvents.length, 1);
  for (let i = 0; i < 10; i++) {
    state = M.reduce(state, observe('top-melee', [card.id], camera('top-melee', card.id).updates));
    assert.equal(track.update(state).length, 0);
  }
});

test('early ability audio never executes an ability before confirmation', () => {
  const card = M.catalog().find((c) => c.type === 'unit' && c.abilities?.includes('scorch'));
  let state = M.reduce(M.blank(), observe('top-melee', [card.id]));
  assert.equal(state.abilityLog.length, 0);
  assert.equal(state.cards.length, 0);
  assert.equal(filesFor(state.soundEvents[0], {})[0], 'Sounds/scorch.wav');
  state = M.reduce(state, camera('top-melee', card.id));
  assert.equal(state.abilityLog.length, 1);
  assert.equal(state.soundEvents.length, 1);
});

test('audio reservations survive reload; new identical copies still sound exactly once', () => {
  const card = M.catalog().find((c) => c.name === 'Cirilla Fiona Elen Riannon'),
    track = new Tracker();
  let state = M.blank();
  track.update(state);
  state = M.reduce(state, observe('top-melee', [card.id]));
  assert.equal(track.update(state).length, 1);
  state = JSON.parse(JSON.stringify(state));
  state = M.reduce(state, camera('top-melee', card.id));
  assert.equal(track.update(state).length, 0);
  const updates = [{ zoneId: 'top-melee', entries: [{ cardId: card.id }, { cardId: card.id }] }];
  state = M.reduce(state, observe('top-melee', [card.id, card.id], updates));
  assert.equal(track.update(state).length, 1);
  assert.equal(state.soundEvents.length, 2);
  assert.equal(M.view(state).scores.top, 30);
});

test('large row movements preserve score, instance IDs, ability log and sound count end to end', () => {
  const { CardMemory } = require('../web/camera/recognition'),
    memory = new CardMemory(),
    card = M.catalog().find((c) => c.name === 'Cirilla Fiona Elen Riannon'),
    audio = new Tracker();
  let state = M.blank();
  audio.update(state);
  const frame = (x) => {
    const m = {
      cardId: card.id,
      card,
      polygon: [
        [x, 0.2],
        [x + 0.07, 0.2],
        [x + 0.07, 0.34],
        [x, 0.34],
      ],
      confidence: 0.9,
      inliers: 20,
    };
    const tracks = memory.update('top-melee', [m], () => false),
      entries = tracks.filter((t) => t.confirmed).map((t) => ({ cardId: t.cardId }));
    state = M.reduce(
      state,
      observe(
        'top-melee',
        tracks.map((t) => t.cardId),
        [{ zoneId: 'top-melee', entries }],
      ),
    );
    return audio.update(state);
  };
  assert.equal(frame(0.1).length, 1);
  assert.equal(frame(0.1).length, 0);
  const id = state.cards[0].id;
  for (const x of [0.8, 0.2, 0.7, 0.1]) {
    assert.equal(frame(x).length, 0);
    assert.equal(state.cards.length, 1);
    assert.equal(state.cards[0].id, id);
    assert.equal(M.view(state).scores.top, 15);
    assert.equal(state.soundEvents.length, 1);
  }
});

test('leader early placement remains once per match, while new-round units can sound again', () => {
  const leader = M.catalog().find((c) => c.type === 'leader'),
    unit = M.catalog().find((c) => c.name === 'Cirilla Fiona Elen Riannon');
  let state = M.blank();
  state = M.reduce(state, observe('top-leader', [leader.id]));
  state = M.reduce(state, camera('top-leader', leader.id));
  assert.equal(state.soundEvents.length, 1);
  state = M.reduce(state, observe('top-melee', [unit.id]));
  state = M.reduce(state, camera('top-melee', unit.id));
  assert.equal(state.soundEvents.length, 2);
  state = M.reduce(state, { type: 'finish-round' });
  state = M.reduce(state, { type: 'next-round' });
  state = M.reduce(state, observe('top-leader', [leader.id]));
  state = M.reduce(state, camera('top-leader', leader.id));
  assert.equal(state.soundEvents.filter((e) => e.kind === 'leader-place').length, 1);
  state = M.reduce(state, observe('top-melee', [unit.id]));
  assert.equal(state.soundEvents.filter((e) => e.cardId === unit.id).length, 2);
});

test('old previews from a cached camera cannot start early audio', () => {
  const card = M.catalog().find((c) => c.name === 'Cirilla Fiona Elen Riannon');
  const state = M.reduce(M.blank(), {
    type: 'camera',
    updates: [],
    previews: [{ zoneId: 'top-melee', entries: [{ cardId: card.id }] }],
  });
  assert.equal(state.soundEvents, undefined);
});
test('new round effect uses the replacement WAV', () =>
  assert.deepEqual(filesFor({ kind: 'round' }, {}), ['Sounds/round complete 2.wav']));
test('melee and leader activation use the two replacement effects', () => {
  assert.deepEqual(filesFor({ kind: 'card', row: 'melee' }, {}), ['Sounds/melee.wav']);
  assert.deepEqual(filesFor({ kind: 'card', cardType: 'leader' }, {}), ['Sounds/leader.wav']);
});

test('camera arrival sounds once; repeated scans and uncertain held cards are silent', () => {
  const unit = M.catalog().find((c) => c.type === 'unit' && c.row === 'melee'),
    track = new Tracker();
  let state = M.blank();
  track.update(state);
  state = M.reduce(state, camera('top-melee', unit.id));
  const events = track.update(state);
  assert.equal(events.length, 1);
  assert.equal(events[0].cardId, unit.id);
  state = M.reduce(state, camera('top-melee', unit.id));
  assert.equal(track.update(state).length, 0);
  assert.equal(state.soundEvents.length, 1);
  state = M.reduce(state, camera('top-melee', null));
  assert.equal(track.update(state).length, 0);
  state = M.reduce(state, camera('top-melee', unit.id));
  assert.equal(track.update(state).length, 0);
});
test('moving an already counted card between rows is silent, including split camera updates', () => {
  const unit = M.catalog().find((c) => c.type === 'unit'),
    track = new Tracker();
  let state = M.blank();
  track.update(state);
  state = M.reduce(state, camera('top-melee', unit.id));
  assert.equal(track.update(state).length, 1);
  state = M.reduce(state, camera('top-melee', null));
  assert.equal(track.update(state).length, 0);
  state = M.reduce(state, camera('top-ranged', unit.id));
  assert.equal(track.update(state).length, 0);
});
test('a new identical copy and a copy on the other side still sound independently', () => {
  const unit = M.catalog().find((c) => c.type === 'unit'),
    track = new Tracker();
  let state = M.blank();
  track.update(state);
  state = M.reduce(state, camera('top-melee', unit.id));
  assert.equal(track.update(state).length, 1);
  state = M.reduce(state, {
    type: 'camera',
    updates: [{ zoneId: 'top-melee', entries: [{ cardId: unit.id }, { cardId: unit.id }] }],
  });
  assert.equal(track.update(state).length, 1);
  state = M.reduce(state, camera('bottom-melee', unit.id));
  assert.equal(track.update(state).length, 1);
});
test('repeated brief disappearances stay silent; a sustained removal rearms that copy', () => {
  const unit = M.catalog().find((c) => c.type === 'unit'),
    track = new Tracker(),
    now = Date.now();
  let state = M.blank();
  track.update(state, now);
  state = M.reduce(state, camera('top-melee', unit.id));
  assert.equal(track.update(state, now).length, 1);
  for (let i = 1; i < 5; i++) {
    state = M.reduce(state, camera('top-melee', null));
    track.update(state, now + i * 1000);
    state = M.reduce(state, camera('top-melee', unit.id));
    assert.equal(track.update(state, now + i * 1000 + 100).length, 0);
  }
  state = M.reduce(state, camera('top-melee', null));
  track.update(state, now + 4500);
  state = M.reduce(state, camera('top-melee', unit.id));
  assert.equal(track.update(state, now + 14600).length, 1);
});
test('reload seeds presence from existing cards and does not re-sound their new camera IDs', () => {
  const unit = M.catalog().find((c) => c.type === 'unit');
  let state = M.reduce(M.blank(), camera('top-melee', unit.id));
  const track = new Tracker();
  track.update(state);
  state = M.reduce(state, camera('top-melee', null));
  track.update(state);
  state = M.reduce(state, camera('top-melee', unit.id));
  assert.equal(track.update(state).length, 0);
});
test('a brief loss of one identical copy does not re-sound it; a third copy is still new', () => {
  const unit = M.catalog().find((c) => c.type === 'unit'),
    track = new Tracker();
  let state = M.blank();
  track.update(state);
  const copies = (n) => ({
    type: 'camera',
    updates: [{ zoneId: 'top-melee', entries: Array.from({ length: n }, () => ({ cardId: unit.id })) }],
  });
  state = M.reduce(state, copies(2));
  assert.equal(track.update(state).length, 2);
  state = M.reduce(state, copies(1));
  track.update(state);
  state = M.reduce(state, copies(2));
  assert.equal(track.update(state).length, 0);
  state = M.reduce(state, copies(3));
  assert.equal(track.update(state).length, 1);
});
test('a shifted physical weather card is silent too', () => {
  const frost = M.catalog().find((c) => c.name === 'Biting Frost'),
    track = new Tracker();
  let state = M.blank();
  track.update(state);
  state = M.reduce(state, camera('top-weather', frost.id));
  assert.equal(track.update(state).length, 1);
  state = M.reduce(state, camera('top-weather', null));
  track.update(state);
  state = M.reduce(state, camera('top-weather', frost.id));
  assert.equal(track.update(state).length, 0);
});
test('the next round and explicit board clearing allow the same card to sound again', () => {
  const unit = M.catalog().find((c) => c.type === 'unit'),
    track = new Tracker();
  let state = M.blank();
  track.update(state);
  state = M.reduce(state, camera('top-melee', unit.id));
  track.update(state);
  state = M.reduce(state, { type: 'clear-board' });
  track.update(state);
  state = M.reduce(state, camera('top-melee', unit.id));
  assert.equal(track.update(state).length, 1);
  state = M.reduce(state, { type: 'finish-round' });
  track.update(state);
  state = M.reduce(state, { type: 'next-round' });
  track.update(state);
  state = M.reduce(state, camera('top-melee', unit.id));
  assert.equal(track.update(state).length, 1);
});
test('initial connection/reload never replays existing cards; stale reconnect events expire', () => {
  const unit = M.catalog()[0];
  let state = M.reduce(M.blank(), camera('top-melee', unit.id));
  const track = new Tracker();
  assert.deepEqual(track.update(state), []);
  state = M.reduce(state, camera('bottom-melee', unit.id));
  assert.equal(track.update(state).length, 1);
  state = M.reduce(state, camera('top-ranged', unit.id));
  assert.equal(track.update(state, Date.now() + 30000).length, 0);
  assert.deepEqual(track.update(M.reduce(state, { type: 'new-game' })), []);
});
test('passing on another device produces one round sound including match end', () => {
  let state = M.blank();
  const track = new Tracker();
  track.update(state);
  state = M.reduce(state, { type: 'pass', player: 'top' });
  assert.equal(track.update(state).length, 0);
  state = M.reduce(state, { type: 'pass', player: 'bottom' });
  assert.equal(track.update(state)[0].kind, 'round');
  state = M.reduce(state, { type: 'finish-round' });
  assert.equal(track.update(state).length, 0);
  state = M.reduce(state, { type: 'next-round' });
  state = M.reduce(state, { type: 'finish-round' });
  assert.equal(state.phase, 'match-ended');
  assert.equal(track.update(state)[0].kind, 'round');
});
test('physical/manual weather gets the correct local sound; toggling off is silent', () => {
  let state = M.blank();
  const track = new Tracker();
  track.update(state);
  state = M.reduce(state, { type: 'weather', weather: 'frost' });
  assert.deepEqual(filesFor(track.update(state)[0], {}), ['Sounds/frost.wav']);
  state = M.reduce(state, { type: 'weather', weather: 'frost' });
  assert.equal(track.update(state).length, 0);
  const frost = M.catalog().find((c) => c.name === 'Biting Frost');
  state = M.reduce(state, camera('top-weather', frost.id));
  assert.deepEqual(filesFor(track.update(state)[0], {}), ['Sounds/frost.wav']);
});
test('voice selection is bounded and an absent registry entry requires no voice', () => {
  assert.deepEqual(filesFor({ name: 'Geralt of Rivia', hero: true }, { cards: {} }), ['Sounds/hero.wav']);
  assert.deepEqual(
    filesFor(
      { cardId: 'elf', row: 'melee', abilities: ['spy'] },
      { cards: { elf: { files: ['a.mp3', 'b.mp3'] } } },
      () => 0.99,
    ),
    ['Sounds/spy.wav', 'b.mp3'],
  );
  for (const row of ['melee', 'ranged', 'siege']) assert.equal(filesFor({ row }, {}).length, 1);
});
test('audio history is bounded and does not alter scoring', () => {
  let state = M.blank();
  for (let i = 0; i < 90; i++)
    state = M.reduce(state, {
      type: 'add-card',
      card: { name: 'Unit', power: 1, player: 'top', row: 'melee' },
    });
  assert.equal(state.soundEvents.length, 64);
  assert.equal(M.view(state).scores.top, 90);
});

test('new local effects cover special cards and leader activation', () => {
  for (const [name, file] of [
    ['Decoy', 'decoy.wav'],
    ['Cow', 'cow.mp3'],
    ['Scorch', 'scorch.wav'],
    ["Commander's Horn", 'horn.wav'],
    ['Clear Weather', 'clear-weather.wav'],
    ['Torrential Rain', 'rain-effect.mp3'],
  ]) {
    const card = M.catalog().find((c) => c.name === name);
    assert.ok(card, name);
    const state = M.reduce(M.blank(), camera('top-weather', card.id)),
      event = state.soundEvents.at(-1);
    assert.equal(filesFor(event, {})[0], 'Sounds/' + file, name);
  }
  assert.deepEqual(filesFor({ cardType: 'leader' }, {}), ['Sounds/leader.wav']);
});

test('leader placement and activation have distinct sounds and placement tolerates missed scans', () => {
  const leader = M.catalog().find((c) => c.type === 'leader' && c.faction === 'Nilfgaard'),
    track = new Tracker();
  let state = M.blank();
  track.update(state);
  state = M.reduce(state, camera('top-leader', leader.id));
  assert.deepEqual(filesFor(track.update(state)[0], {}), ['Sounds/leader-place.wav']);
  state = M.reduce(state, camera('top-leader', leader.id));
  assert.equal(track.update(state).length, 0);
  state = M.reduce(state, camera('top-leader', null));
  track.update(state);
  state = M.reduce(state, camera('top-leader', leader.id));
  assert.equal(track.update(state).length, 0);
  state = M.reduce(state, { type: 'leader', player: 'top' });
  assert.deepEqual(filesFor(track.update(state)[0], {}), ['Sounds/leader.wav']);
  state = M.reduce(state, { type: 'leader', player: 'top' });
  assert.equal(track.update(state).length, 0);
});

test('leader installation stays silent across rounds and reloads, but not a new match or other player', () => {
  const leader = M.catalog().find((c) => c.type === 'leader' && c.faction === 'Nilfgaard');
  let state = M.blank();
  state = M.reduce(state, camera('top-leader', leader.id));
  assert.equal(state.soundEvents.filter((e) => e.kind === 'leader-place').length, 1);
  state = M.reduce(state, { type: 'finish-round' });
  state = M.reduce(state, { type: 'next-round' });
  state = JSON.parse(JSON.stringify(state));
  state = M.reduce(state, camera('top-leader', leader.id));
  assert.equal(state.soundEvents.filter((e) => e.kind === 'leader-place').length, 1);
  state = M.reduce(state, { type: 'leader', player: 'top' });
  assert.equal(state.soundEvents.at(-1).cardType, 'leader');
  assert.equal(state.soundEvents.at(-1).kind, 'card');
  state = M.reduce(state, camera('bottom-leader', leader.id));
  assert.equal(state.soundEvents.filter((e) => e.kind === 'leader-place').length, 2);
  state = M.reduce(state, { type: 'new-game' });
  state = M.reduce(state, camera('top-leader', leader.id));
  assert.equal(state.soundEvents.filter((e) => e.kind === 'leader-place').length, 1);
});

test('a placed leader stays silent when the round changes', () => {
  const leader = M.catalog().find((c) => c.type === 'leader');
  let state = M.reduce(M.blank(), camera('top-leader', leader.id));
  state.soundEvents = [];
  state = M.reduce(state, { type: 'finish-round' });
  state = M.reduce(state, { type: 'next-round' });
  state = M.reduce(state, camera('top-leader', leader.id));
  assert.equal(
    state.soundEvents.some((e) => e.kind === 'leader-place'),
    false,
  );
});

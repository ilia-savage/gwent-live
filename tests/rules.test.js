const test = require('node:test');
const assert = require('node:assert/strict');
const { scoreRow } = require('../game/rules.js');

const card = (id, name, power, ability = 'none') => ({ id, name, power, ability });

test('weather reduces ordinary unit to one', () => {
  const result = scoreRow([card('a', 'Redanian Foot Soldier', 10)], { weathered: true, horn: false });
  assert.equal(result.total, 1);
});

test('hero is immune to weather, morale, and horn', () => {
  const result = scoreRow(
    [card('geralt', 'Geralt of Rivia', 15, 'hero'), card('morale', 'Trumpeter', 1, 'morale')],
    { weathered: true, horn: true },
  );
  assert.deepEqual(result.values, [
    { id: 'geralt', value: 15 },
    { id: 'morale', value: 2 },
  ]);
  assert.equal(result.total, 17);
});

test('tight bond multiples identical bond cards after weather', () => {
  const result = scoreRow(
    [card('catapult-1', 'Catapult', 8, 'bond'), card('catapult-2', 'Catapult', 8, 'bond')],
    { weathered: false, horn: false },
  );
  assert.equal(result.total, 32);
});

test('morale affects other ordinary units and horn doubles them', () => {
  const result = scoreRow([card('soldier', 'Soldier', 5), card('morale', 'Trumpeter', 1, 'morale')], {
    weathered: false,
    horn: true,
  });
  assert.deepEqual(result.values, [
    { id: 'soldier', value: 12 },
    { id: 'morale', value: 2 },
  ]);
  assert.equal(result.total, 14);
});
test('base leader effects match legacy rules and survive translated card descriptions', () => {
  const Model = require('../game/game-model');
  const Rules = require('../game/rules');
  const compare = (effect) => [
    effect.kind,
    effect.row,
    effect.weather,
    effect.discard,
    !!effect.cancel,
    !!effect.halfWeather,
    !!effect.doubleSpies,
  ];
  const leaders = Model.catalog().filter(
    (card) => card.type === 'leader' && !card.id.startsWith('retail-2025-'),
  );
  assert.equal(leaders.length, 22);
  for (const card of leaders) {
    const original = Rules.leaderEffect({ ...card, _editedDescription: true });
    const translated = Rules.leaderEffect({ ...card, description: 'English presentation copy' });
    assert.deepEqual(compare(translated), compare(original), card.id);
  }
  const leader = leaders.find((card) => Rules.leaderEffect(card).weather === 'rain');
  const state = Model.blank();
  state.matchCatalog = [{ ...leader, description: 'Play Torrential Rain from your deck.' }];
  state.players.top.leader = leader.name;
  const result = Model.reduce(state, { type: 'leader', player: 'top' });
  assert.deepEqual(result.weather, ['rain']);
  assert.equal(result.players.top.leaderUsed, true);
});

test('retail Geralt and Ciri prompt the player to play Roach and score it on placement', () => {
  const Model = require('../game/game-model');
  for (const cardId of ['retail-2025-geralt', 'retail-2025-ciri']) {
    const game = Model.create(Model.blank());
    const camera = { type: 'camera', updates: [{ zoneId: 'top-melee', entries: [{ cardId }] }] };
    game.action(camera);
    game.action(camera);
    const { hints, scores } = game.view();
    assert.equal(scores.top, 15);
    assert.equal(game.state().cards.length, 1);
    assert.equal(hints.length, 1);
    assert.equal(hints[0].player, 'top');
    assert.match(hints[0].text, /Roach/);

    game.action({
      type: 'camera',
      updates: [{ zoneId: 'top-melee', entries: [{ cardId }, { cardId: 'retail-2025-roach' }] }],
    });
    assert.equal(game.view().scores.top, 18);
    assert.equal(game.view().hints.length, 1);
  }
  for (const cardId of ['geralt-of-rivia-neutral', 'cirilla-fiona-elen-riannon-neutral']) {
    const game = Model.create(Model.blank());
    game.action({ type: 'camera', updates: [{ zoneId: 'top-melee', entries: [{ cardId }] }] });
    assert.equal(game.view().scores.top, 15);
    assert.equal(game.view().hints.length, 0);
  }
});

test('three retail Skellige leaders retain their physical instructions after camera activation', () => {
  const Model = require('../game/game-model');
  for (const [id, effect] of [
    ['arnjolf', /Tight Bond/],
    ['eist', /Skellige Storm/],
    ['harald', /Mardroeme/],
  ]) {
    const game = Model.create(Model.blank());
    game.action({
      type: 'camera',
      updates: [{ zoneId: 'bottom-leader', entries: [{ cardId: 'retail-2025-' + id }] }],
    });
    game.action({ type: 'camera', updates: [{ zoneId: 'bottom-leader', leaderBack: 'Skellige' }] });
    assert.equal(game.state().players.bottom.leaderUsed, true);
    assert.match(game.view().hints[0].text, effect);
    assert.equal(game.view().scores.bottom, 0);
    assert.deepEqual(game.activeWeather(), []);
  }
});

test('tabletop Endrega and Hjalmar match their printed rows', () => {
  const Model = require('../game/game-model');
  const { assignZone } = require('../web/camera/recognition');
  const catalog = Model.catalog();
  for (const [id, row, power] of [
    ['endrega', 'siege', 2],
    ['hjalmar', 'ranged', 10],
  ]) {
    const card = catalog.find((entry) => entry.id === 'retail-2025-' + id);
    const zone = { id: 'top-' + row, x: 0.2, y: 0.1, w: 0.6, h: 0.2 };
    const polygon = [
      [0.3, 0.11],
      [0.4, 0.11],
      [0.4, 0.29],
      [0.3, 0.29],
    ];
    assert.equal(assignZone(polygon, [zone], card), zone);
    const state = Model.reduce(Model.blank(), {
      type: 'camera',
      updates: [{ zoneId: zone.id, entries: [{ cardId: card.id }] }],
    });
    assert.equal(Model.view(state).scores.top, power);
  }
  assert.equal(catalog.find((entry) => entry.id === 'retail-2025-yaevinn').faction, 'Scoia’tael');
});

test('Toad and Schirrú scorch only their opposing row at ten strength', () => {
  const Model = require('../game/game-model');
  for (const [cardId, row, printedPower] of [
    ['toad-monsters', 'ranged', 7],
    ['retail-2025-toad', 'ranged', 7],
    ['schirru-scoiatael', 'siege', 8],
  ]) {
    for (const power of [4, 5]) {
      const game = Model.create(Model.blank());
      for (const [name, targetRow, strength] of [
        ['Target A', row, 5],
        ['Target B', row, power],
        ['Swordsman', 'melee', 12],
      ]) {
        game.action({
          type: 'add-card',
          card: { name, row: targetRow, power: strength, player: 'bottom', type: 'unit' },
        });
      }
      game.action({ type: 'camera', updates: [{ zoneId: 'top-' + row, entries: [{ cardId }] }] });
      const hint = game.view().hints[0];
      assert.equal(hint.ability, 'scorch');
      assert.deepEqual(
        hint.targetInfo.map((card) => card.name).sort(),
        power === 5 ? ['Target A', 'Target B'] : [],
      );
      assert.equal(game.view().scores.top, printedPower);
    }
  }
});

test('retail Bran protects only his side and White Flame cancels him as soon as it is recognized', () => {
  const Model = require('../game/game-model');
  const game = Model.create(Model.blank());
  game.action({
    type: 'camera',
    updates: [{ zoneId: 'top-leader', entries: [{ cardId: 'retail-2025-king-bran' }] }],
  });
  for (const player of ['top', 'bottom']) {
    game.action({
      type: 'add-card',
      card: { player, row: 'melee', power: 5, name: 'Swordsman', type: 'unit' },
    });
  }
  game.action({ type: 'weather', weather: 'frost' });
  assert.deepEqual(game.view().scores, { top: 2, bottom: 1 });
  game.action({ type: 'camera', updates: [{ zoneId: 'top-leader', leaderBack: 'Skellige' }] });
  assert.equal(game.state().players.top.leaderUsed, undefined);
  game.action({
    type: 'camera',
    updates: [{ zoneId: 'bottom-leader', entries: [{ cardId: 'retail-2025-emhyr-white-flame' }] }],
  });
  assert.deepEqual(game.view().scores, { top: 1, bottom: 1 });
});

test('retail Treacherous and Invader apply their passive effects to both sides', () => {
  const Model = require('../game/game-model');
  const game = Model.create(Model.blank());
  game.action({
    type: 'camera',
    updates: [
      { zoneId: 'top-leader', entries: [{ cardId: 'retail-2025-eredin-treacherous' }] },
      { zoneId: 'bottom-leader', entries: [{ cardId: 'retail-2025-emhyr-invader' }] },
    ],
  });
  for (const player of ['top', 'bottom']) {
    game.action({
      type: 'add-card',
      card: { player, row: 'melee', power: 4, name: 'Spy', type: 'unit', ability: 'spy' },
    });
    game.action({
      type: 'add-card',
      card: { player, row: 'ranged', power: 3, name: 'Medic', type: 'unit', ability: 'medic' },
    });
  }
  assert.deepEqual(game.view().scores, { top: 11, bottom: 11 });
  const medicHints = game.view().hints.filter((hint) => hint.ability === 'medic');
  assert.deepEqual(
    medicHints.map((hint) => hint.message),
    ['medic-random', 'medic-random'],
  );
});

test('printed Russian Treacherous doubles spy strength without triggering a spy draw', () => {
  const Model = require('../game/game-model');
  const cardId = 'eredin-the-treacherous-monsters';
  const game = Model.create(Model.blank());
  game.action({ type: 'camera', updates: [{ zoneId: 'top-leader', entries: [{ cardId }] }] });
  assert.equal(game.view().hints.length, 0);
  game.action({
    type: 'add-card',
    card: { player: 'bottom', row: 'melee', power: 4, name: 'Spy', type: 'unit', ability: 'spy' },
  });
  assert.deepEqual(game.view().scores, { top: 0, bottom: 8 });
  assert.equal(game.view().hints.length, 1);
  assert.equal(game.view().hints[0].ability, 'spy');
});

test('Daisy gives one opening draw hint after both leaders are known, without a flip', () => {
  const Model = require('../game/game-model');
  const daisy = Model.catalog().find((card) => card.id === 'retail-2025-francesca-daisy');
  const leader = { type: 'player', player: 'top', key: 'leader', value: daisy.name };
  const camera = {
    type: 'camera',
    updates: [{ zoneId: 'bottom-leader', entries: [{ cardId: 'retail-2025-king-bran' }] }],
  };
  const game = Model.create(Model.blank());
  game.action(leader);
  assert.equal(game.view().hints.length, 0);
  game.action(camera);
  const [hint] = game.view().hints;
  assert.equal(hint.message, 'leader-opening-draw');
  assert.equal(hint.player, 'top');
  const restored = Model.create(game.state());
  restored.action(camera);
  restored.action({ type: 'camera', updates: [{ zoneId: 'top-leader', entries: [{ cardId: daisy.id }] }] });
  restored.action({ type: 'camera', updates: [{ zoneId: 'top-leader', leaderBack: 'Scoia’tael' }] });
  assert.equal(restored.state().players.top.leaderUsed, undefined);
  assert.deepEqual(
    restored.view().hints.map((item) => item.id),
    [hint.id],
  );
});

test('White Flame cancels the opening draw and Daisy cannot grant it after play starts', () => {
  const Model = require('../game/game-model');
  const daisy = Model.catalog().find((card) => card.id === 'retail-2025-francesca-daisy');
  const game = Model.create(Model.blank());
  const setLeaders = (opponent) =>
    game.action({
      type: 'camera',
      updates: [
        { zoneId: 'top-leader', entries: [{ cardId: daisy.id }] },
        { zoneId: 'bottom-leader', entries: [{ cardId: opponent }] },
      ],
    });
  const openingHints = () => game.view().hints.filter((hint) => hint.message === 'leader-opening-draw');
  setLeaders('retail-2025-king-bran');
  assert.equal(openingHints().length, 1);
  setLeaders('retail-2025-emhyr-white-flame');
  assert.equal(openingHints().length, 0);
  game.action({
    type: 'add-card',
    card: { player: 'bottom', row: 'melee', power: 5, name: 'Swordsman', type: 'unit' },
  });
  game.action({ type: 'clear-board' });
  setLeaders('retail-2025-king-bran');
  assert.equal(openingHints().length, 0);
});

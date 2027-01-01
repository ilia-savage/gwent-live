const test = require('node:test'),
  assert = require('node:assert/strict'),
  M = require('../game/game-model'),
  A = require('../web/shared/card-audio');
const adult = 'berserker-skellige',
  young = 'young-berserker-skellige',
  mard = 'mardroeme-skellige',
  ermion = 'ermion-skellige',
  kambi = 'kambi-skellige',
  hemdall = 'hemdall-skellige';
const zone = (zoneId, ids) => ({ zoneId, entries: ids.map((cardId) => ({ cardId })) });
const scan = (s, ...updates) => M.reduce(s, { type: 'camera', updates });
const roars = (s) => (s.soundEvents || []).filter((e) => e.kind === 'berserker-transform');
const manual = (s, id, player = 'top') => {
  const c = M.catalog().find((c) => c.id === id);
  return M.reduce(s, { type: 'add-card', card: { ...c, registryId: id, player, row: c.row || 'melee' } });
};
test('Mardroeme and Ermion transform both rows in one batch with exactly one group roar', () => {
  let s = scan(M.blank(), zone('top-melee', [adult]), zone('top-ranged', [young, young]));
  assert.equal(roars(s).length, 0);
  s = scan(s, zone('top-melee-horn', [mard]), zone('top-ranged', [young, young, ermion]));
  assert.equal(roars(s).length, 1);
  assert.equal(M.view(s).scores.top, 54);
  assert.ok(
    s.cards
      .filter((c) => c.registryId === adult || c.registryId === young)
      .every((c) => c.formRegistryId && c.transformed && !c.abilities.includes('berserker')),
  );
  assert.deepEqual(A.filesFor(roars(s)[0], { cards: {} }), ['Sounds/berserker-transform.mp3']);
  for (let i = 0; i < 3; i++)
    s = scan(
      s,
      zone('top-melee', [adult]),
      zone('top-ranged', [young, young, ermion]),
      zone('top-melee-horn', [mard]),
    );
  assert.equal(roars(s).length, 1);
  assert.equal(M.view(s).scores.top, 54);
  s = scan(s, zone('top-melee-horn', []), zone('top-ranged', [young, young]));
  assert.equal(M.view(s).scores.top, 46);
  assert.equal(roars(s).length, 1);
});
test('manual mushrooms transform all waiting berserkers together, including morale buffs', () => {
  let s = manual(manual(M.blank(), adult), adult);
  assert.equal(M.view(s).scores.top, 8);
  s = manual(s, mard);
  assert.equal(M.view(s).scores.top, 30);
  assert.equal(roars(s).length, 1);
});
test('resurrected physical berserkers keep bear form across reload and do not roar again', () => {
  let s = scan(M.blank(), zone('bottom-ranged', [young, young, ermion]));
  assert.equal(roars(s).length, 1);
  s = scan(s, zone('bottom-ranged', []));
  assert.equal(M.view(s).scores.bottom, 0);
  assert.equal(s.bearReserves.length, 2);
  s = JSON.parse(JSON.stringify(s));
  s = scan(s, zone('bottom-ranged', [young, young]));
  assert.equal(M.view(s).scores.bottom, 32);
  assert.equal(roars(s).length, 1);
  assert.equal(s.bearReserves.length, 0);
});
test('transformed bears leave round score but can be restored as bears in a later round', () => {
  let s = scan(M.blank(), zone('top-melee', [adult]), zone('top-melee-horn', [mard]));
  s = M.reduce(s, { type: 'finish-round' });
  s = M.reduce(s, { type: 'next-round' });
  assert.equal(M.view(s).scores.top, 0);
  s = scan(s, zone('top-melee', [adult]));
  assert.equal(M.view(s).scores.top, 14);
  assert.equal(roars(s).length, 1);
});
test('Kambi summons immune eleven-point Hemdall next round, then Hemdall is discarded', () => {
  let s = M.blank();
  s.players.bottom.faction = 'Nilfgaard';
  s = scan(s, zone('bottom-melee', [kambi]));
  assert.equal(s.abilityLog.at(-1).ability, 'info');
  assert.match(s.abilityLog.at(-1).text, /Hemdall/);
  s = M.reduce(s, { type: 'finish-round' });
  s = M.reduce(s, { type: 'next-round' });
  assert.equal(M.view(s).scores.bottom, 11);
  assert.equal(s.cards[0].formRegistryId, hemdall);
  assert.equal(s.cards[0].hero, true);
  s = scan(s, zone('bottom-melee', [kambi]));
  s = M.reduce(s, { type: 'weather', weather: 'frost' });
  s = M.reduce(s, { type: 'horn', player: 'bottom', row: 'melee' });
  assert.equal(M.view(s).scores.bottom, 11);
  s = M.reduce(s, {
    type: 'add-card',
    card: { name: 'Hero', power: 12, hero: true, type: 'unit', row: 'melee', player: 'top' },
  });
  s = M.reduce(s, { type: 'finish-round' });
  s = M.reduce(s, { type: 'next-round' });
  assert.equal(M.view(s).scores.bottom, 0);
});
test('removing Kambi creates one virtual Hemdall; scanning its actual card does not double count or sound', () => {
  let s = scan(M.blank(), zone('bottom-melee', [kambi]));
  s = scan(s, zone('bottom-melee', []));
  assert.equal(M.view(s).scores.bottom, 11);
  const count = s.soundEvents.length;
  s = scan(s, zone('bottom-melee', [hemdall]));
  assert.equal(M.view(s).scores.bottom, 11);
  assert.equal(s.cards.length, 1);
  assert.equal(s.soundEvents.length, count);
});

const retailKambi = 'retail-2025-kambi',
  decoy = 'decoy-neutral';
test('a retail Kambi returned by Decoy stays out of the discard pile', () => {
  let s = scan(M.blank(), zone('bottom-melee', [retailKambi]));
  s = scan(s, zone('bottom-melee', [decoy]));
  assert.deepEqual(s.graveyard.bottom, []);
  assert.deepEqual(
    s.cards.map((card) => card.registryId),
    [decoy],
  );
});

test('retail Kambi discards and reconciles an early physical Hemdall without adding a second one', () => {
  let s = scan(M.blank(), zone('bottom-melee', [retailKambi, hemdall]));
  const existing = s.cards.find((card) => card.registryId === hemdall);
  s = scan(s, zone('bottom-melee', [hemdall]));
  assert.deepEqual(
    s.cards.map((card) => card.id),
    [existing.id],
  );
  assert.equal(s.graveyard.bottom[0].registryId, retailKambi);
  s = scan(s, zone('bottom-melee', [retailKambi, hemdall]));
  s = scan(s, zone('bottom-melee', [hemdall]));
  assert.equal(M.view(s).scores.bottom, 11);
});

test('retail Kambi summons Hemdall in round two and a late camera frame cannot replay Kambi', () => {
  let s = scan(M.blank(), zone('bottom-melee', [retailKambi]));
  s = M.reduce(s, {
    type: 'add-card',
    card: { name: 'Opponent', power: 4, row: 'melee', player: 'top', type: 'unit' },
  });
  s = M.reduce(s, { type: 'finish-round' });
  s = M.reduce(s, { type: 'next-round' });
  const [summoned] = s.cards;
  assert.equal(summoned.registryId, hemdall);
  assert.equal(summoned.source, 'virtual');
  assert.equal(s.abilityLog.at(-1).message, 'retail-kambi-summon');
  s = scan(s, zone('bottom-melee', [retailKambi]));
  s = scan(s, zone('bottom-melee', [hemdall]));
  assert.deepEqual(
    s.cards.map((card) => card.id),
    [summoned.id],
  );
  s = M.reduce(s, { type: 'finish-round' });
  s = M.reduce(s, { type: 'next-round' });
  assert.equal(s.round, 3);
  assert.equal(M.view(s).scores.bottom, 0);
});

const test = require('node:test'),
  assert = require('node:assert/strict'),
  M = require('../game/game-model'),
  R = require('../game/rules');
const { CardMemory } = require('../web/camera/recognition');
const unit = M.catalog().find(
    (c) => c.type === 'unit' && c.row === 'melee' && !c.hero && !c.abilities.length && c.power >= 4,
  ),
  decoy = M.catalog().find((c) => c.type === 'special' && /Decoy/i.test(c.name));
const polygon = (x = 0.2, y = 0.2) => [
  [x, y],
  [x + 0.08, y],
  [x + 0.08, y + 0.16],
  [x, y + 0.16],
];
const match = (card, x = 0.2) => ({
  cardId: card.id,
  card,
  polygon: polygon(x),
  confidence: 0.95,
  inliers: 20,
});
const camera = (s, tracks) =>
  M.reduce(s, {
    type: 'camera',
    updates: [
      { zoneId: 'top-melee', entries: tracks.filter((t) => t.confirmed).map((t) => ({ cardId: t.cardId })) },
    ],
  });

for (const offset of [0, 0.015])
  test('decoy overlap does not change score or replace a known unit, offset ' + offset, () => {
    const memory = new CardMemory();
    let s = M.blank(),
      tracks;
    for (let i = 0; i < 2; i++)
      s = camera(
        s,
        memory.update('top-melee', [match(unit), match(unit, 0.4)], () => false),
      );
    assert.equal(M.view(s).scores.top, unit.power * 2);
    for (let i = 0; i < 6; i++) {
      tracks = memory.update('top-melee', [match(unit, 0.4), match(decoy, 0.2 + offset)], () => false);
      s = camera(s, tracks);
      assert.equal(
        M.view(s).scores.top,
        unit.power * 2,
        'Covering an ordinary unit must preserve its points',
      );
    }
    assert.equal(tracks.filter((t) => t.cardId === unit.id).length, 2);
    assert.equal(
      tracks.some((t) => t.cardId === decoy.id && t.confirmed),
      true,
    );
    // Only confirmed empty space removes a remembered card.
    for (let i = 0; i < 3; i++)
      s = camera(
        s,
        memory.update('top-melee', [match(unit, 0.4)], (p) => p[0][0] < 0.3),
      );
    assert.equal(M.view(s).scores.top, unit.power);
  });

test('obsolete overlap metadata does not suppress a unit or replay its effects', () => {
  let s = M.reduce(M.blank(), {
    type: 'camera',
    updates: [{ zoneId: 'top-melee', entries: [{ cardId: unit.id }, { cardId: decoy.id }] }],
  });
  s.cards.find((c) => c.registryId === unit.id).decoyCovered = true;
  s.cameraSlots['top-melee'].find((c) => c.registryId === unit.id).decoyCovered = true;
  const history = structuredClone(s.roundHistory),
    sounds = structuredClone(s.soundEvents);
  s = M.reduce(s, { type: 'restore-card-counting' });
  assert.equal(M.view(s).scores.top, unit.power);
  assert.equal(s.cards.find((c) => c.registryId === unit.id).power, unit.power);
  assert.deepEqual(s.roundHistory, history);
  assert.deepEqual(s.soundEvents, sounds);
  s = M.reduce(s, {
    type: 'camera',
    updates: [
      { zoneId: 'top-melee', entries: [{ cardId: unit.id, coveredByDecoy: true }, { cardId: decoy.id }] },
    ],
  });
  assert.equal(M.view(s).scores.top, unit.power);
});

test('obsolete overlap flags do not affect buffs or scorch eligibility', () => {
  const a = { id: 'a', name: 'Regular', type: 'unit', power: 5, row: 'melee', player: 'top' },
    b = {
      id: 'b',
      name: 'Horn',
      type: 'unit',
      power: 1,
      row: 'melee',
      player: 'top',
      abilities: ['horn', 'morale'],
      decoyCovered: true,
    };
  assert.equal(R.scoreCard(a, [a, b]), 12);
  assert.equal(R.scoreCard(b, [a, b]), 1);
  assert.deepEqual(
    R.scorchTargets([a, { ...b, power: 20 }], () => ({})),
    ['b'],
  );
});

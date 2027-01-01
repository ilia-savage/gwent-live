const test = require('node:test'),
  assert = require('node:assert/strict'),
  M = require('../game/game-model');
const cow = 'cow-neutral';
const scan = (entries) => ({
  type: 'camera',
  updates: [{ zoneId: 'bottom-melee', entries: entries.map((cardId) => ({ cardId })) }],
});
test('a transformed cow is discarded after its fiend round, including without another camera scan', () => {
  let s = M.blank();
  s.players.bottom.faction = 'Nilfgaard';
  s = M.reduce(s, scan([cow]));
  s = M.reduce(s, { type: 'finish-round' });
  s = M.reduce(s, { type: 'next-round' });
  assert.equal(M.view(s).scores.bottom, 8);
  // The top player must win round two so the match reaches round three.
  s = M.reduce(s, {
    type: 'add-card',
    card: { name: 'Unit', power: 12, row: 'melee', player: 'top', type: 'unit' },
  });
  s = M.reduce(s, { type: 'finish-round' });
  assert.equal(s.phase, 'round-ended');
  s = JSON.parse(JSON.stringify(s));
  s = M.reduce(s, { type: 'next-round' });
  assert.equal(s.round, 3);
  assert.equal(M.view(s).scores.bottom, 0);
  assert.equal(s.cards.length, 0);
  assert.deepEqual(s.cameraSlots, {});
  s = M.reduce(s, scan([]));
  assert.equal(M.view(s).scores.bottom, 0);
});
test('a cow first played in round two still transforms for round three', () => {
  let s = M.blank();
  s.round = 2;
  s = M.reduce(s, scan([cow]));
  s = M.reduce(s, { type: 'finish-round' });
  s = M.reduce(s, { type: 'next-round' });
  assert.equal(s.round, 3);
  assert.equal(M.view(s).scores.bottom, 8);
});
test('physical cow becomes eight-point fiend next round and survives rescans and reload', () => {
  let s = M.reduce(M.blank(), scan([cow]));
  const id = s.cards[0].id;
  s = M.reduce(s, { type: 'finish-round' });
  s = M.reduce(s, { type: 'next-round' });
  assert.equal(M.view(s).scores.bottom, 8);
  assert.equal(s.cards[0].id, id);
  assert.equal(s.cards[0].cowFiend, true);
  const sounds = s.soundEvents.length;
  for (let i = 0; i < 4; i++) s = M.reduce(s, scan([cow]));
  assert.equal(M.view(s).scores.bottom, 8);
  assert.equal(s.cards[0].id, id);
  assert.equal(s.soundEvents.length, sounds);
  s = M.reduce(s, scan([]));
  assert.equal(M.view(s).scores.bottom, 0);
});
test('only a cow actually targeted by confirmed scorch transforms, once', () => {
  let s = M.reduce(M.blank(), scan([cow]));
  // Morale makes this zero-base-strength cow eligible for scorch.
  s = M.reduce(s, {
    type: 'add-card',
    card: { name: 'Support', power: 0, row: 'melee', player: 'bottom', type: 'unit', abilities: ['morale'] },
  });
  s = M.reduce(s, {
    type: 'add-card',
    card: { name: 'Scorch', power: 0, row: 'melee', player: 'top', type: 'special', abilities: ['scorch'] },
  });
  const event = s.abilityLog.at(-1);
  assert.ok(event.targets.includes(s.cards[0].id));
  s = M.reduce(s, { type: 'ack', id: event.id });
  assert.equal(s.cards.find((c) => c.registryId === cow).cowFiend, true);
  const sounds = s.soundEvents.length;
  s = M.reduce(s, { type: 'ack', id: event.id });
  assert.equal(s.soundEvents.length, sounds);
  s = M.reduce(s, scan([cow]));
  assert.equal(s.cards.find((c) => c.registryId === cow).power, 8);
});
test('an unrelated scorch does not turn a zero-strength cow into a fiend', () => {
  let s = M.reduce(M.blank(), scan([cow]));
  s = M.reduce(s, {
    type: 'add-card',
    card: { name: 'Target', power: 6, row: 'melee', player: 'top', type: 'unit' },
  });
  s = M.reduce(s, {
    type: 'add-card',
    card: { name: 'Scorch', power: 0, row: 'melee', player: 'top', type: 'special', abilities: ['scorch'] },
  });
  s = M.reduce(s, { type: 'ack', id: s.abilityLog.at(-1).id });
  assert.equal(M.view(s).scores.bottom, 0);
  assert.ok(!s.cards[0].cowFiend);
});

const retailCow = 'retail-2025-cow',
  bovine = 'bovine-defense-force-neutral',
  decoy = 'decoy-neutral';
const ranged = (...cards) => ({ zoneId: 'bottom-ranged', entries: cards.map((cardId) => ({ cardId })) });

test('discarded retail Cow summons a separate melee card and reconciles it with the camera', () => {
  const game = M.create(M.blank());
  game.action({ type: 'camera', updates: [ranged(retailCow)] });
  assert.equal(game.state().cards[0].row, 'ranged');
  assert.equal(game.view().scores.bottom, 0);
  game.action({ type: 'camera', updates: [ranged()] });
  const [token] = game.state().cards;
  assert.equal(token.registryId, bovine);
  assert.equal(token.source, 'virtual');
  assert.equal(game.view().scores.bottom, 8);
  assert.equal(game.state().graveyard.bottom[0].registryId, retailCow);
  assert.equal(game.view().hints.at(-1).message, 'retail-cow-summon');
  const soundCount = game.state().soundEvents.length;
  game.action({ ...scan([bovine]), audioObserved: scan([bovine]).updates });
  assert.equal(game.state().cards[0].id, token.id);
  assert.equal(game.view().scores.bottom, 8);
  assert.equal(game.state().soundEvents.length, soundCount);
});

test('retail Cow returned to hand by Decoy stays out of the discard pile', () => {
  const game = M.create(M.blank());
  game.action({ type: 'camera', updates: [ranged(retailCow)] });
  game.action({ type: 'camera', updates: [ranged(), ...scan([decoy]).updates] });
  assert.deepEqual(
    game.state().cards.map((c) => c.registryId),
    [decoy],
  );
  assert.deepEqual(game.state().graveyard.bottom, []);
});

test('retail Cow uses a Bovine already placed in the same scan and can summon a second copy later', () => {
  const game = M.create(M.blank());
  game.action({ type: 'camera', updates: [ranged(retailCow)] });
  game.action({ type: 'camera', updates: [ranged(), ...scan([bovine]).updates] });
  assert.equal(game.view().scores.bottom, 8);
  assert.equal(game.state().cards.length, 1);
  game.action({ type: 'camera', updates: [ranged(retailCow)] });
  game.action({ type: 'camera', updates: [ranged()] });
  assert.equal(game.view().scores.bottom, 16);
});

test('an early camera sighting of Bovine is reused when Cow disappears in a later scan', () => {
  let state = M.reduce(M.blank(), { type: 'camera', updates: [ranged(retailCow)] });
  state = M.reduce(state, scan([bovine]));
  state = M.reduce(state, scan([bovine]));
  const token = state.cards.find((card) => card.registryId === bovine);
  state = M.reduce(JSON.parse(JSON.stringify(state)), { type: 'camera', updates: [ranged()] });
  assert.deepEqual(
    state.cards.map((card) => card.id),
    [token.id],
  );
  assert.equal(M.view(state).scores.bottom, 8);
});

test('round cleanup discards retail Cow once even while its old print is still visible', () => {
  const game = M.create(M.blank());
  game.action({ type: 'camera', updates: [ranged(retailCow)] });
  game.action({
    type: 'add-card',
    card: { name: 'Opponent', power: 4, row: 'melee', player: 'top', type: 'unit' },
  });
  game.action({ type: 'finish-round' });
  game.action({ type: 'next-round' });
  const soundCount = game.state().soundEvents.length;
  game.action({ type: 'camera', updates: [ranged(retailCow)], audioObserved: [ranged(retailCow)] });
  assert.deepEqual(
    game.state().cards.map((c) => c.registryId),
    [bovine],
  );
  assert.equal(game.state().soundEvents.length, soundCount);
  game.action({ type: 'camera', updates: [ranged()] });
  game.action({ type: 'finish-round' });
  game.action({ type: 'next-round' });
  assert.equal(game.state().round, 3);
  assert.equal(game.view().scores.bottom, 0);
  assert.equal(game.state().graveyard.bottom.filter((c) => c.registryId === retailCow).length, 1);
});

test('retail Cow retained by the Monsters faction does not summon Bovine Defence Force', () => {
  const state = M.blank();
  state.players.bottom.faction = 'Monsters';
  const game = M.create(state);
  game.action({ type: 'camera', updates: [ranged(retailCow)] });
  game.action({
    type: 'add-card',
    card: { name: 'Opponent', power: 4, row: 'melee', player: 'top', type: 'unit' },
  });
  game.action({ type: 'finish-round' });
  game.action({ type: 'next-round' });
  assert.deepEqual(
    game.state().cards.map((card) => card.registryId),
    [retailCow],
  );
  assert.deepEqual(game.state().graveyard.bottom, []);
  assert.equal(game.view().scores.bottom, 0);
});

test('confirmed Scorch discards retail Cow without replacing its physical instance in the ranged row', () => {
  const game = M.create(M.blank());
  game.action({ type: 'camera', updates: [ranged(retailCow)] });
  game.action({ type: 'weather', weather: 'fog' });
  game.action({
    type: 'add-card',
    card: { name: 'Scorch', power: 0, row: 'melee', player: 'top', type: 'special', abilities: ['scorch'] },
  });
  game.action({ type: 'ack', id: game.view().hints.at(-1).id });
  game.action({ type: 'camera', updates: [ranged(retailCow)] });
  const units = game.state().cards.filter((card) => card.type === 'unit');
  assert.equal(units.length, 1);
  const [token] = units;
  assert.equal(token.registryId, bovine);
  assert.equal(token.row, 'melee');
  assert.equal(game.view().scores.bottom, 8);
});

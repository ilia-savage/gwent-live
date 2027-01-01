const test = require('node:test'),
  assert = require('node:assert/strict'),
  M = require('../game/game-model');
const card = (name, power, player = 'top', extra = {}) => ({
  type: 'add-card',
  card: { name, power, player, row: 'melee', type: 'unit', ...extra },
});
test('new match chooses a starter once and keeps it in snapshots', () => {
  let state = M.reduce(M.blank(), { type: 'new-game' });
  assert.ok(['top', 'bottom'].includes(state.startingPlayer));
  const first = state.startingPlayer;
  state = M.reduce(state, card('Unit', 7));
  assert.equal(M.view(state).startingPlayer, first);
});
test('both passes settle exactly once; next round resets passes but preserves lives and history', () => {
  let state = M.reduce(M.blank(), card('Unit', 7));
  state = M.reduce(state, { type: 'pass', player: 'top' });
  assert.equal(state.phase, 'playing');
  state = M.reduce(state, { type: 'pass', player: 'bottom' });
  assert.equal(state.phase, 'round-ended');
  assert.equal(state.players.bottom.lives, 1);
  state = M.reduce(state, { type: 'pass', player: 'bottom' });
  assert.equal(state.players.bottom.lives, 1);
  state = M.reduce(state, { type: 'next-round' });
  assert.equal(state.round, 2);
  assert.equal(state.players.top.passed, false);
  assert.equal(state.players.bottom.lives, 1);
  assert.equal(state.cards.length, 0);
  assert.equal(state.roundHistory.length, 1);
});
test('Nilfgaard tie wins; ordinary tie costs both a life', () => {
  let state = M.blank();
  state.players.top.faction = 'Nilfgaard';
  state = M.reduce(state, { type: 'finish-round' });
  assert.equal(state.result.winner, 'top');
  assert.equal(state.players.top.lives, 2);
  state = M.reduce(M.blank(), { type: 'finish-round' });
  assert.equal(state.players.top.lives, 1);
  assert.equal(state.players.bottom.lives, 1);
});
test('scorch lists all equal strongest ordinary cards across both sides, excludes heroes, and freezes exact targets', () => {
  let state = M.blank();
  for (const action of [
    card('A', 8),
    card('B', 8, 'bottom'),
    card('Lesser', 6),
    card('Hero', 15, 'bottom', { hero: true }),
  ])
    state = M.reduce(state, action);
  state = M.reduce(state, {
    type: 'add-card',
    card: { name: 'Scorch', type: 'special', power: 0, row: 'melee', player: 'top', abilities: ['scorch'] },
  });
  const event = state.abilityLog.at(-1);
  assert.deepEqual(event.targetInfo.map((t) => t.name).sort(), ['A', 'B']);
  assert.ok(event.targetInfo.every((t) => t.power === 8));
  assert.throws(() => M.reduce(state, { type: 'finish-round' }), /Scorch/);
  state = M.reduce(state, card('New', 10));
  state = M.reduce(state, { type: 'ack', id: event.id });
  assert.deepEqual(
    state.cards
      .filter((c) => !c.hero && c.type === 'unit')
      .map((c) => c.name)
      .sort(),
    ['Lesser', 'New'],
  );
});
test('camera batch calculates scorch after all rows and buffs are updated', () => {
  const unit = M.catalog().find(
      (c) => c.type === 'unit' && !c.hero && c.row === 'melee' && !c.abilities.length,
    ),
    scorch = M.catalog().find((c) => c.type === 'special' && c.abilities.includes('scorch'));
  const state = M.reduce(M.blank(), {
    type: 'camera',
    updates: [
      { zoneId: 'top-weather', entries: [{ cardId: scorch.id }] },
      { zoneId: 'bottom-melee', entries: [{ cardId: unit.id }] },
    ],
  });
  assert.equal(state.abilityLog.at(-1).targetInfo[0].name, unit.name);
});
test('spy hint belongs to the player who played it, not the side receiving its points', () => {
  const state = M.reduce(M.blank(), card('Spy', 4, 'bottom', { abilities: ['spy'] }));
  assert.equal(state.abilityLog.at(-1).player, 'top');
  assert.match(state.abilityLog.at(-1).text, /two cards/);
  assert.equal(M.view(state).scores.bottom, 4);
});

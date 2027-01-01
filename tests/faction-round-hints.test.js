const test = require('node:test'),
  assert = require('node:assert/strict'),
  M = require('../game/game-model');
const add = (s, name, power = 4, player = 'top', extra = {}) =>
  M.reduce(s, { type: 'add-card', card: { name, power, player, row: 'melee', type: 'unit', ...extra } });
const advance = (s) =>
  M.reduce({ ...s, phase: 'round-ended', result: { winner: 'top' } }, { type: 'next-round' });
const factionHint = (s, p) => M.view(s).hints.find((h) => h.player === p && h.ability === 'faction');
const zone = (zoneId, ids) => ({ zoneId, entries: ids.map((cardId) => ({ cardId })) });
const scan = (s, ...updates) => M.reduce(s, { type: 'camera', updates });

test('Skellige activation back triggers the selected leader only once', () => {
  let s = M.blank();
  const leader = M.catalog().find((c) => c.type === 'leader' && c.faction === 'Skellige');
  s = M.reduce(s, { type: 'player', player: 'top', key: 'leader', value: leader.name });
  const activate = { type: 'camera', updates: [{ zoneId: 'top-leader', leaderBack: 'Skellige' }] };
  s = M.reduce(s, activate);
  assert.equal(s.players.top.leaderUsed, true);
  const sounds = s.soundEvents.length;
  s = M.reduce(s, activate);
  assert.equal(s.soundEvents.length, sounds);
});

test('Monster choice is shown when the round ends and carried forward without rerolling or changing final scores', () => {
  let s = M.blank();
  s.players.top.faction = 'Monsters';
  s = add(add(s, 'A', 4), 'B', 6);
  s = M.reduce(s, { type: 'finish-round' });
  const hint = factionHint(s, 'top');
  assert.equal(s.phase, 'round-ended');
  assert.equal(hint.round, 1);
  assert.equal(hint.carryTo, 2);
  assert.equal(hint.selection.length, 1);
  assert.equal(M.view(s).scores.top, 10);
  const chosen = hint.selection[0].id;
  s = M.reduce(JSON.parse(JSON.stringify(s)), { type: 'finish-round' });
  assert.equal(M.view(s).hints.filter((h) => h.ability === 'faction').length, 1);
  s = M.reduce(s, { type: 'next-round' });
  assert.equal(s.cards[0].id, chosen);
  assert.equal(factionHint(s, 'top').id, hint.id);
});
test('Skellige choice is shown at the end of round two, including units about to enter the graveyard', () => {
  let s = M.blank();
  s.players.top.faction = 'Skellige';
  s = add(s, 'Round one', 4);
  s = add(s, 'Opponent', 8, 'bottom');
  s = M.reduce(s, { type: 'finish-round' });
  s = M.reduce(s, { type: 'next-round' });
  s = add(s, 'Round two', 20);
  s = M.reduce(s, { type: 'finish-round' });
  const hint = factionHint(s, 'top');
  assert.equal(s.round, 2);
  assert.equal(s.phase, 'round-ended');
  assert.equal(hint.carryTo, 3);
  assert.deepEqual(hint.selection.map((c) => c.name).sort(), ['Round one', 'Round two']);
  assert.equal(M.view(s).scores.top, 20);
  s = M.reduce(s, { type: 'next-round' });
  assert.equal(s.round, 3);
  assert.equal(factionHint(s, 'top').id, hint.id);
  assert.deepEqual(factionHint(s, 'top').selection, hint.selection);
});
test('the end of a finished match does not select cards for a nonexistent round', () => {
  let s = M.blank();
  s.players.top.faction = 'Monsters';
  s.players.bottom.lives = 1;
  s = add(s, 'Ghoul', 4);
  s = M.reduce(s, { type: 'finish-round' });
  assert.equal(s.phase, 'match-ended');
  assert.equal(factionHint(s, 'top'), undefined);
});
test('a saved already-finished round gets its hint once without changing the result or board', () => {
  let s = M.blank();
  s.players.top.faction = 'Monsters';
  s = add(s, 'Saved unit', 4);
  s.phase = 'round-ended';
  s.result = { scores: { top: 4, bottom: 0 }, winner: 'top' };
  const before = JSON.stringify([s.cards, s.result, s.players]);
  s = M.reduce(s, { type: 'prepare-round-carry' });
  const hint = factionHint(s, 'top');
  assert.ok(hint);
  assert.equal(hint.round, 1);
  assert.equal(JSON.stringify([s.cards, s.result, s.players]), before);
  s = M.reduce(s, { type: 'prepare-round-carry' });
  assert.equal(factionHint(s, 'top').id, hint.id);
});

test('Monsters keep a concrete random ordinary unit in both following rounds, excluding heroes and enemy cards', () => {
  let s = M.blank();
  s.players.top.faction = 'Monsters';
  s = add(s, 'Ghoul', 1);
  s = add(s, 'Hero', 20, 'top', { hero: true });
  s = add(s, 'Opponent', 8, 'bottom');
  const id = s.cards[0].id;
  s = advance(s);
  assert.equal(s.round, 2);
  assert.deepEqual(
    s.cards.map((c) => c.id),
    [id],
  );
  assert.equal(M.view(s).scores.top, 1);
  const h = factionHint(s, 'top');
  assert.match(h.text, /Ghoul/);
  assert.equal(h.selection[0].id, id);
  assert.equal(h.targets, null);
  assert.equal(s.graveyard.top.length, 1);
  assert.equal(s.graveyard.bottom.length, 1);
  const copy = JSON.parse(JSON.stringify(s));
  assert.deepEqual(factionHint(copy, 'top').selection, h.selection);
  s = advance(s);
  assert.equal(s.round, 3);
  assert.equal(s.cards[0].id, id);
  assert.equal(factionHint(s, 'top').selection[0].id, id);
});
test('Monsters with only heroes keep no unit, and both Monster players get independent choices', () => {
  let s = M.blank();
  s.players.top.faction = s.players.bottom.faction = 'Monsters';
  s = add(s, 'Hero', 10, 'top', { hero: true });
  s = add(s, 'Ghoul', 1, 'bottom');
  s = advance(s);
  assert.equal(factionHint(s, 'top').selection.length, 0);
  assert.equal(factionHint(s, 'bottom').selection[0].name, 'Ghoul');
  assert.equal(s.cards.length, 1);
  assert.equal(s.cards[0].player, 'bottom');
});
test('a Monster unit left by the camera is reacquired without duplicates', () => {
  let s = M.blank();
  s.players.top.faction = 'Monsters';
  const id = 'ghoul-monsters';
  s = scan(s, zone('top-melee', [id]));
  const instance = s.cards[0].id;
  s = advance(s);
  s = scan(s, zone('top-melee', [id]));
  assert.equal(s.cards.length, 1);
  assert.equal(s.cards[0].id, instance);
  assert.equal(M.view(s).scores.top, 1);
  assert.equal(s.graveyard.top.length, 0);
});
test('Skellige draws two distinct physical units from both rounds, never heroes or the opponent graveyard', () => {
  let s = M.blank();
  s.players.top.faction = 'Skellige';
  s = add(s, 'A', 4);
  s = add(s, 'B', 6);
  s = add(s, 'Hero', 20, 'top', { hero: true });
  s = add(s, 'Other', 7, 'bottom');
  s = advance(s);
  assert.equal(factionHint(s, 'top'), undefined);
  s = add(s, 'C', 8);
  s = advance(s);
  const h = factionHint(s, 'top');
  assert.equal(s.round, 3);
  assert.equal(h.selection.length, 2);
  assert.equal(new Set(h.selection.map((c) => c.id)).size, 2);
  assert.ok(h.selection.every((c) => ['A', 'B', 'C'].includes(c.name)));
  assert.equal(s.cards.length, 0, 'Returned cards count after physical placement, not from a hint');
  for (let i = 0; i < 5; i++)
    assert.deepEqual(factionHint(JSON.parse(JSON.stringify(s)), 'top').selection, h.selection);
});
test('Skellige with one eligible unit returns one, and empty graveyard reports no candidates', () => {
  let s = M.blank();
  s.players.top.faction = 'Skellige';
  s.round = 2;
  s = add(s, 'Only', 3);
  s = advance(s);
  assert.equal(factionHint(s, 'top').selection.length, 1);
  s = M.blank();
  s.players.top.faction = 'Skellige';
  s.round = 2;
  s = advance(s);
  assert.equal(factionHint(s, 'top').selection.length, 0);
  assert.match(factionHint(s, 'top').text, /No eligible/);
});
test('departed camera units enter the graveyard once, decoy pickup and moving rows do not', () => {
  const unit = M.catalog().find((c) => c.type === 'unit' && !c.hero && !c.abilities.length),
    decoy = M.catalog().find((c) => /Decoy/i.test(c.name));
  let s = scan(M.blank(), zone('top-melee', [unit.id]));
  s = scan(s, zone('top-melee', []));
  s = scan(s, zone('top-melee', []));
  assert.equal(s.graveyard.top.length, 1);
  s = scan(M.blank(), zone('top-melee', [unit.id]));
  s = scan(s, zone('top-melee', [decoy.id]));
  assert.equal(s.graveyard.top.length, 0);
  s = scan(M.blank(), zone('top-melee', [unit.id]));
  s = scan(s, zone('top-melee', []), zone('top-ranged', [unit.id]));
  assert.equal(s.graveyard.top.length, 0);
});
test('replaying a discarded physical copy consumes only one graveyard copy', () => {
  let s = M.blank();
  s = add(s, 'Copy', 4);
  s = add(s, 'Copy', 4);
  s = advance(s);
  assert.equal(s.graveyard.top.length, 2);
  s = add(s, 'Copy', 4);
  assert.equal(s.graveyard.top.length, 1);
  s = M.reduce(s, { type: 'remove-card', id: s.cards[0].id });
  assert.equal(s.graveyard.top.length, 2);
});
test('confirmed scorch tracks discarded units and later camera cleanup cannot duplicate them', () => {
  let s = add(M.blank(), 'Target', 8),
    victim = s.cards[0].id;
  const scorch = M.catalog().find((c) => c.type === 'special' && c.abilities.includes('scorch'));
  s = add(s, scorch.name, 0, 'bottom', { ...scorch, registryId: scorch.id, row: 'melee', player: 'bottom' });
  const h = M.view(s).hints.find((h) => h.targets?.includes(victim));
  s = M.reduce(s, { type: 'ack', id: h.id });
  assert.equal(s.graveyard.top.length, 1);
  s = M.reduce(s, { type: 'remove-card', id: victim });
  assert.equal(s.graveyard.top.length, 1);
});
test('legacy saves keep an explicit physical-selection fallback; new games start a complete history', () => {
  let s = M.blank();
  delete s.graveyard;
  delete s.graveyardComplete;
  s.round = 2;
  s.players.top.faction = 'Skellige';
  s = M.normalize(s);
  s = advance(s);
  assert.equal(s.graveyardComplete, false);
  assert.match(factionHint(s, 'top').text, /history|History/);
  s = M.reduce(s, { type: 'new-game' });
  assert.equal(s.graveyardComplete, true);
  assert.deepEqual(s.graveyard, { top: [], bottom: [] });
});
test('Crach empties both tracked graveyards before the third-round draw', () => {
  let s = add(add(M.blank(), 'Own', 4), 'Other', 6, 'bottom');
  s = advance(s);
  const leader = M.catalog().find((c) => c.type === 'leader' && c.id.startsWith('crach-an-craite-'));
  s.players.top.leader = leader.name;
  s = M.reduce(s, { type: 'leader', player: 'top' });
  assert.deepEqual(s.graveyard, { top: [], bottom: [] });
  assert.equal(s.graveyardComplete, true);
  s = advance(s);
  assert.equal(factionHint(s, 'top').selection.length, 0);
});
test('two identical physical copies are two eligible Skellige draws', () => {
  let s = M.blank();
  s.players.top.faction = 'Skellige';
  s = add(add(s, 'Copy', 4), 'Copy', 4);
  s = advance(advance(s));
  const selected = factionHint(s, 'top').selection;
  assert.equal(selected.length, 2);
  assert.equal(new Set(selected.map((c) => c.id)).size, 2);
  assert.deepEqual(
    selected.map((c) => c.name),
    ['Copy', 'Copy'],
  );
});
test('Skellige hint uses the transformed bear name and revival preserves its form', () => {
  let s = M.blank();
  s.players.top.faction = 'Skellige';
  s = scan(s, zone('top-melee', ['berserker-skellige']), zone('top-melee-horn', ['mardroeme-skellige']));
  assert.equal(s.cards[0].formRegistryId, 'transformed-vildkaarl-skellige');
  s = advance(s);
  s = advance(s);
  const h = factionHint(s, 'top');
  assert.equal(h.selection.length, 1);
  assert.match(h.text, /Transformed/);
  assert.equal(h.selection[0].power, 14);
  s = scan(s, zone('top-melee', ['berserker-skellige']));
  assert.equal(M.view(s).scores.top, 14);
  assert.equal(s.graveyard.top.length, 0);
});

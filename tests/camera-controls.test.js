const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm');
const R = require('../game/rules'),
  { CardMemory, controlEmpty } = require('../web/camera/recognition');
const catalog = JSON.parse(fs.readFileSync('data/recognition-registry.json', 'utf8'));
const unit = catalog.find(
  (c) => c.type === 'unit' && c.row === 'melee' && !c.hero && c.power > 1 && !c.abilities.length,
);
const horn = catalog.find((c) => c.type === 'special' && c.abilities.includes('horn'));
const rain = catalog.find(
  (c) => c.type === 'leader' && c.faction === 'Nilfgaard' && c.description.includes('Torrential Rain'),
);
function game(saved = null) {
  const source = fs.readFileSync('web/match/app.js', 'utf8'),
    prefix = source.slice(0, source.indexOf('  globalThis.GwentGame='));
  const context = {
    renders: 0,
    localStorage: { getItem: () => saved },
    document: { querySelector: () => null },
    GwentModel: require('../game/game-model'),
    GwentRules: R,
    GwentFullCatalog: catalog,
  };
  vm.runInNewContext(
    prefix +
      'globalThis.game={applyCamera,applyCameraBatch,observeLeaderBack,leaderEnabled,score:playerScore,state:()=>state};function render(){globalThis.renders++;};})();',
    context,
  );
  return context;
}

test('new faction backs activate only the matching known leader once per match', () => {
  const M = require('../game/game-model');
  for (const faction of ['Northern Realms', 'Monsters', 'Scoia’tael']) {
    const leader = M.catalog().find((c) => c.type === 'leader' && c.faction === faction);
    assert.ok(leader);
    const g = M.create(M.blank());
    g.action({ type: 'camera', updates: [{ zoneId: 'top-leader', entries: [{ cardId: leader.id }] }] });
    const flip = (player, value) =>
      g.action({ type: 'camera', updates: [{ zoneId: player + '-leader', leaderBack: value }] });
    flip('top', 'Nilfgaard');
    flip('bottom', faction);
    assert.equal(g.state().players.top.leaderUsed, undefined);
    assert.equal(g.state().players.bottom.leaderUsed, undefined);
    flip('top', faction);
    assert.equal(g.state().players.top.leaderUsed, true);
    const count = g.state().soundEvents.length;
    flip('top', faction);
    assert.equal(g.state().soundEvents.length, count);
    g.action({ type: 'finish-round' });
    g.action({ type: 'next-round' });
    const afterRound = g.state().soundEvents.length;
    flip('top', faction);
    assert.equal(g.state().soundEvents.length, afterRound);
  }
});

test('green back works with a pinned catalogue without changing saved rules', () => {
  const M = require('../game/game-model'),
    leader = M.catalog().find((c) => c.type === 'leader' && c.faction === 'Scoia’tael');
  const state = M.blank();
  state.matchCatalog = [{ ...leader }];
  state.players.top.leader = leader.name;
  const g = M.create(state);
  g.action({ type: 'camera', updates: [{ zoneId: 'top-leader', leaderBack: 'Scoia’tael' }] });
  assert.equal(g.state().players.top.leaderUsed, true);
  assert.equal(g.state().matchCatalog[0].faction, 'Scoia’tael');
});
test('removing a physical horn removes the multiplier, including stale manual flags and frost', () => {
  const { game: g } = game();
  g.applyCamera('top-melee', [{ cardId: unit.id }, { cardId: 'cirilla-fiona-elen-riannon-neutral' }]);
  g.state().horns.top.melee = true;
  g.applyCamera('top-melee-horn', [{ cardId: horn.id }]);
  assert.equal(g.score('top'), unit.power * 2 + 15);
  g.state().horns.top.melee = true;
  g.applyCamera('top-melee-horn', []);
  assert.equal(g.score('top'), unit.power + 15);
  g.applyCamera('top-weather', [{ cardId: 'biting-frost-special' }]);
  g.applyCamera('top-melee-horn', [{ cardId: horn.id }]);
  assert.equal(g.score('top'), 17);
  g.applyCamera('top-melee-horn', []);
  assert.equal(g.score('top'), 16);
});
test('removing a horn does not cancel the independent horn ability of a unit', () => {
  const { game: g } = game(),
    bard = catalog.find((c) => c.type === 'unit' && c.row === 'melee' && c.abilities.includes('horn'));
  g.applyCamera('top-melee', [{ cardId: unit.id }, { cardId: bard.id }]);
  const before = g.score('top');
  g.applyCamera('top-melee-horn', [{ cardId: horn.id }]);
  g.applyCamera('top-melee-horn', []);
  assert.equal(g.score('top'), before);
  assert.ok(before > unit.power + bard.power);
});
test('Nilfgaard back activates the known leader only once and only in its slot', () => {
  const env = game(),
    g = env.game;
  g.applyCamera('top-leader', [{ cardId: rain.id }]);
  assert.equal(g.state().players.top.leaderUsed, undefined);
  g.applyCameraBatch([{ zoneId: 'top-ranged', leaderBack: 'Nilfgaard' }]);
  assert.equal(g.state().players.top.leaderUsed, undefined);
  g.applyCameraBatch([{ zoneId: 'top-leader', leaderBack: 'Nilfgaard' }]);
  assert.equal(g.state().players.top.leaderUsed, true);
  assert.ok(g.state().weather.includes('rain'));
  const events = g.state().abilityLog.length,
    renders = env.renders;
  for (let i = 0; i < 8; i++) g.applyCameraBatch([{ zoneId: 'top-leader', leaderBack: 'Nilfgaard' }]);
  assert.equal(g.state().abilityLog.length, events);
  assert.equal(env.renders, renders);
  g.applyCamera('top-leader', [{ cardId: rain.id }]);
  assert.equal(g.observeLeaderBack('top', 'Nilfgaard'), false);
});
test('back cannot guess an unknown leader or activate another faction', () => {
  const { game: g } = game();
  assert.equal(g.observeLeaderBack('top', 'Nilfgaard'), false);
  const leader = catalog.find((c) => c.type === 'leader' && c.faction !== 'Nilfgaard');
  g.applyCamera('top-leader', [{ cardId: leader.id }]);
  assert.equal(g.observeLeaderBack('top', 'Nilfgaard'), false);
  assert.equal(g.state().players.top.leaderUsed, undefined);
});
test('leader identity and once-per-match usage survive reload', () => {
  const { game: g } = game();
  g.applyCamera('top-leader', [{ cardId: rain.id }]);
  g.observeLeaderBack('top', 'Nilfgaard');
  const { game: restored } = game(JSON.stringify(g.state()));
  assert.equal(restored.state().players.top.leader, rain.name);
  assert.equal(restored.observeLeaderBack('top', 'Nilfgaard'), false);
});
test('White Flame cancellation starts on activation, not merely on face recognition', () => {
  const { game: g } = game(),
    white = catalog.find((c) => c.type === 'leader' && c.name.includes('White Flame'));
  g.applyCamera('top-leader', [{ cardId: white.id }]);
  assert.equal(g.leaderEnabled('bottom'), true);
  g.observeLeaderBack('top', 'Nilfgaard');
  assert.equal(g.leaderEnabled('bottom'), false);
});
test('empty horn core removes a held card despite an imperfect bounding polygon', () => {
  const m = new CardMemory(),
    match = {
      cardId: horn.id,
      card: horn,
      confidence: 0.9,
      inliers: 20,
      polygon: [
        [0.2, 0.2],
        [0.3, 0.2],
        [0.3, 0.4],
        [0.2, 0.4],
      ],
    };
  for (let i = 0; i < 2; i++) m.update('top-melee-horn', [match], () => false);
  for (let i = 0; i < 2; i++) assert.equal(m.update('top-melee-horn', [], () => false, true).length, 1);
  assert.equal(m.update('top-melee-horn', [], () => false, true).length, 0);
  assert.equal(controlEmpty('top-melee-horn', { ratio: 0 }), true);
  assert.equal(controlEmpty('top-melee', { ratio: 0 }), false);
  assert.equal(controlEmpty('top-melee-horn', {}), false);
});

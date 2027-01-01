const { test } = require('node:test'),
  assert = require('node:assert/strict');
const R = require('../game/rules'),
  G = require('../web/camera/geometry'),
  fs = require('node:fs'),
  vm = require('node:vm');

const catalog = JSON.parse(fs.readFileSync('data/recognition-registry.json', 'utf8'));

// Run the real camera API up to the point where the page binds DOM controls.
function mountGame() {
  const source = fs.readFileSync('web/match/app.js', 'utf8');
  const api = source.indexOf('globalThis.GwentGame=');
  assert.ok(api > 0);
  const context = {
    renders: 0,
    localStorage: { getItem: () => null },
    document: { querySelector: () => null },
    GwentModel: require('../game/game-model'),
    GwentRules: R,
    GwentFullCatalog: structuredClone(catalog),
  };
  vm.runInNewContext(
    source.slice(0, source.indexOf('\n', api)) + '\nfunction render(){globalThis.renders++;} })();',
    context,
  );
  return context;
}

test('actual game camera bridge adds Ciri and Gaunter to 19 and preserves instance IDs', () => {
  const context = mountGame();
  context.GwentGame.applyCamera('bottom-melee', [{ cardId: 'cirilla-fiona-elen-riannon-neutral' }]);
  context.GwentGame.applyCamera('bottom-ranged', [{ cardId: 'gaunter-odimm-darkness-neutral' }]);
  assert.equal(context.GwentGame.score('bottom'), 19);
  const id = context.GwentGame.getCards()[1].id;
  context.GwentGame.applyCamera('bottom-ranged', [{ cardId: 'gaunter-odimm-darkness-neutral' }]);
  assert.equal(context.GwentGame.score('bottom'), 19);
  assert.equal(context.GwentGame.getCards()[1].id, id);
});
test('camera batch updates several rows with one render and preserves total', () => {
  const context = mountGame();
  context.GwentGame.applyCameraBatch([
    { zoneId: 'bottom-melee', entries: [{ cardId: 'cirilla-fiona-elen-riannon-neutral' }] },
    { zoneId: 'bottom-ranged', entries: [{ cardId: 'gaunter-odimm-darkness-neutral' }] },
  ]);
  assert.equal(context.renders, 1);
  assert.equal(context.GwentGame.score('bottom'), 19);
  context.GwentGame.applyCameraBatch([]);
  assert.equal(context.renders, 1);
});
test('physical frost affects both melee rows, protects Ciri, and is undone on removal', () => {
  const context = mountGame();
  const ordinary = catalog.find(
    (c) => c.type === 'unit' && c.row === 'melee' && !c.hero && c.power > 1 && !c.abilities.length,
  );
  context.GwentGame.applyCamera('top-melee', [{ cardId: ordinary.id }]);
  context.GwentGame.applyCamera('bottom-melee', [
    { cardId: ordinary.id },
    { cardId: 'cirilla-fiona-elen-riannon-neutral' },
  ]);
  context.GwentGame.applyCamera('top-weather', [{ cardId: 'biting-frost-special' }]);
  assert.equal(context.GwentGame.score('top'), 1);
  assert.equal(context.GwentGame.score('bottom'), 16);
  context.GwentGame.applyCamera('top-weather', []);
  assert.equal(context.GwentGame.score('top'), ordinary.power);
  assert.equal(context.GwentGame.score('bottom'), ordinary.power + 15);
});
test('repair collapsed upper melee row and its adjacent slots without touching healthy manual zones', () => {
  const input = G.defaultZones();
  for (const z of input)
    if (['top-melee', 'top-melee-horn', 'top-weather'].includes(z.id)) {
      z.y = 0.35;
      z.h = 0.085;
    }
  const fixed = G.repairRows(input);
  assert.equal(fixed.changed, true);
  for (const id of ['top-melee', 'top-melee-horn', 'top-weather'])
    assert.ok(fixed.zones.find((z) => z.id === id).h >= 0.125);
  assert.deepEqual(
    input.find((z) => z.id === 'bottom-ranged'),
    fixed.zones.find((z) => z.id === 'bottom-ranged'),
  );
  assert.equal(G.repairRows(fixed.zones).changed, false);
});
test('repeated refinement cannot progressively collapse a row onto its central emblem', () => {
  const width = 480,
    height = 680,
    data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      data.fill(y % 13 < 2 || x % 79 < 3 ? 220 : 45, (y * width + x) * 4, (y * width + x) * 4 + 4);
  let zones = G.defaultZones();
  for (let i = 0; i < 20; i++) zones = G.refine({ width, height, data }, zones).zones;
  for (const z of zones.filter((z) => /^(top|bottom)-(melee|ranged|siege)$/.test(z.id)))
    assert.ok(z.h >= 0.11, z.id + ': ' + z.h);
});

const test = require('node:test'),
  assert = require('node:assert/strict');
const L = require('../web/playmats/field-layouts'),
  G = require('../web/camera/geometry'),
  { assignZone } = require('../web/camera/recognition');
const inside = (z) => [
  [z.x + z.w * 0.2, z.y + z.h * 0.2],
  [z.x + z.w * 0.8, z.y + z.h * 0.2],
  [z.x + z.w * 0.8, z.y + z.h * 0.8],
  [z.x + z.w * 0.2, z.y + z.h * 0.8],
];
test('legacy calibration keys and dimensions remain compatible', () => {
  assert.equal(G.fieldLayout('classic').storageKey, 'mat');
  assert.equal(G.fieldLayout('retail-2025').storageKey, 'mat:retail-2025');
  assert.equal(G.fieldLayout('manual').storageKey, 'mat:manual');
  assert.equal(G.fieldLayout('retail-2025').aspect, 591 / 438);
});
test('physical mat variants have unique selection and calibration identities', () => {
  const list = L.list();
  assert.equal(new Set(list.map((s) => s.id)).size, list.length);
  assert.equal(new Set(list.map((s) => s.storageKey)).size, list.length);
  assert.equal(list.filter((s) => s.geometry === 'paired' && !s.templateOf).length, 1);
  assert.deepEqual(
    list.map((s) => s.id),
    ['retail-2025', 'nlg-paired', 'classic', 'manual', 'manual-retail', 'manual-paired'],
  );
  for (const key of [
    'wood',
    'geralt',
    'ciri',
    'northern-realms',
    'nilfgaard',
    'monsters',
    'scoiatael',
    'skellige',
  ]) {
    const old = L.get('nlg-' + key);
    assert.equal(old.storageKey, 'mat:nlg-' + key);
    assert.equal(G.fieldLayout(old.id).storageKey, old.storageKey);
    const choice = L.list(old.id).find((option) => option.id === old.id);
    assert.equal(choice.storageKey, old.storageKey);
    assert.deepEqual(choice.name, L.get('nlg-paired').name);
    assert.deepEqual(L.zones(old.id), L.zones('nlg-paired'));
  }
  for (const spec of list) {
    assert.ok(typeof spec.name === 'string' && spec.name.length);
    assert.ok(Number.isFinite(spec.aspect) && spec.aspect > 0);
  }
});
for (const spec of L.list().filter((s) => s.geometry === 'paired' && !s.templateOf)) {
  test(`${spec.id} follows opposing 1P mats and assigns rows, leaders and weather`, () => {
    const zones = G.fieldLayout(spec.id).zones();
    assert.equal(zones.length, 16);
    assert.equal(G.fieldLayout(spec.id).aspect, 73 / 58);
    assert.equal(spec.referenceProfile, 'en');
    for (const z of zones) {
      assert.ok(z.x >= 0 && z.y >= 0 && z.x + z.w <= 1.000001 && z.y + z.h <= 1.000001);
    }
    for (const side of ['top', 'bottom']) {
      for (const row of ['melee', 'ranged', 'siege']) {
        const zone = zones.find((z) => z.id === side + '-' + row);
        assert.equal(assignZone(inside(zone), zones, { type: 'unit', row }).id, zone.id);
      }
      const leader = zones.find((z) => z.id === side + '-leader');
      assert.equal(assignZone(inside(leader), zones, { type: 'leader' }).id, leader.id);
    }
    const horn = zones.find((z) => z.id === 'top-melee-horn');
    assert.ok(horn.x > 0.7);
    assert.ok(zones.find((z) => z.id === 'bottom-melee-horn').x < 0.2);
    assert.ok(zones.find((z) => z.id === 'top-melee').y > zones.find((z) => z.id === 'top-siege').y);
    const first = zones[0];
    first.x = 99;
    assert.notEqual(L.zones(spec.id)[0].x, 99);
  });
}

test('every preferences page loads the catalog before preferences and geometry', () => {
  const fs = require('node:fs');
  for (const page of ['index.html', 'camera.html', 'settings.html', 'players.html']) {
    const html = fs.readFileSync(require('../web/assets.json')[page], 'utf8'),
      catalog = html.indexOf('src="./field-layouts.js"'),
      prefs = html.indexOf('src="./preferences.js"');
    assert.ok(catalog >= 0 && prefs > catalog, page);
    const geometry = html.indexOf('src="./geometry.js"');
    if (geometry >= 0) assert.ok(geometry > catalog, page);
  }
});

test('manual templates clone their base geometry with distinct persistence identities', () => {
  const keys = new Set();
  for (const spec of L.list().filter((s) => s.templateOf)) {
    const base = L.get(spec.templateOf);
    assert.deepEqual(L.zones(spec.id), L.zones(base.id));
    assert.equal(spec.aspect, base.aspect);
    assert.equal(spec.markers, false);
    assert.equal(spec.referenceProfile, null);
    assert.notEqual(spec.storageKey, base.storageKey);
    keys.add(spec.storageKey);
    const zones = L.zones(spec.id);
    zones[0].x = 0.9;
    assert.notEqual(L.zones(base.id)[0].x, 0.9);
    assert.notEqual(L.zones(spec.id)[0].x, 0.9);
  }
  assert.equal(keys.size, 3);
});

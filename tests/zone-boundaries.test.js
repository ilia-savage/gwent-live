const test = require('node:test'),
  assert = require('node:assert/strict'),
  G = require('../web/camera/geometry'),
  V = require('../web/camera/occupancy');
const R = require('../web/camera/recognition');
test('unit spilling into a service slot is assigned to its legal row, not dropped', () => {
  const zones = [
    { id: 'bottom-ranged', x: 0.3, y: 0.3, w: 0.3, h: 0.2 },
    { id: 'bottom-weather', x: 0.6, y: 0.3, w: 0.2, h: 0.2 },
    { id: 'top-ranged', x: 0.3, y: 0.05, w: 0.3, h: 0.2 },
  ];
  const polygon = [
      [0.57, 0.34],
      [0.67, 0.34],
      [0.67, 0.47],
      [0.57, 0.47],
    ],
    card = { type: 'unit', row: 'ranged' };
  assert.equal(R.assignZone(polygon, zones, card)?.id, 'bottom-ranged');
  assert.equal(R.assignZone(polygon, zones)?.id, 'bottom-weather');
});
test('legal-row selection allows crossing a painted line without assigning the wrong row or side', () => {
  const zones = [
    { id: 'bottom-ranged', x: 0.3, y: 0.3, w: 0.3, h: 0.1 },
    { id: 'bottom-siege', x: 0.3, y: 0.41, w: 0.3, h: 0.1 },
    { id: 'top-ranged', x: 0.3, y: 0.1, w: 0.3, h: 0.1 },
  ];
  const card = { type: 'unit', row: 'ranged' },
    polygon = [
      [0.35, 0.37],
      [0.42, 0.37],
      [0.42, 0.47],
      [0.35, 0.47],
    ];
  assert.equal(R.assignZone(polygon, zones, card)?.id, 'bottom-ranged');
  assert.equal(
    R.assignZone(
      [
        [0.7, 0.7],
        [0.8, 0.7],
        [0.8, 0.8],
        [0.7, 0.8],
      ],
      zones,
      card,
    ),
    null,
  );
});
test('old deck, discard and gem zones are removed without changing retained geometry', () => {
  const zones = G.defaultZones(),
    legacy = [...zones, { id: 'top-deck' }, { id: 'bottom-discard' }, { id: 'top-gems' }];
  assert.deepEqual(legacy.filter(G.cameraZone), zones);
  const a = { w: 96, h: 136, data: new Uint8Array(96 * 136 * 3) };
  assert.deepEqual(V.zones(a, a, legacy.slice(-3), { dx: 0, dy: 0 }), []);
});
test('all display zones gain a clipped non-cumulative border allowance', () => {
  for (const z of G.defaultZones()) {
    const expanded = G.detectionZone(z);
    assert.ok(expanded.x <= z.x && expanded.y <= z.y);
    assert.ok(expanded.w > z.w && expanded.h > z.h);
    assert.ok(
      expanded.x >= 0 && expanded.y >= 0 && expanded.x + expanded.w <= 1 && expanded.y + expanded.h <= 1,
    );
    assert.deepEqual(G.detectionZone(z), expanded);
  }
});
test('border allowance recovers a card outside core without assigning it twice', () => {
  const zone = { id: 'top-melee', x: 0.3, y: 0.3, w: 0.3, h: 0.1 },
    p = [
      [0.35, 0.373],
      [0.4, 0.373],
      [0.4, 0.423],
      [0.35, 0.423],
    ];
  assert.equal(R.assignZone(p, [zone])?.id, zone.id);
  assert.equal(R.assignZone(p, [{ ...zone, id: 'top-deck' }]), null);
});
test('a small intrusion across a row boundary does not activate neighbouring row', () => {
  const w = 96,
    h = 136,
    a = { w, h, data: new Uint8Array(w * h * 3).fill(60) },
    b = { w, h, data: a.data.slice() },
    regions = [
      { id: 'upper', x: 0.2, y: 0.2, w: 0.6, h: 0.2 },
      { id: 'lower', x: 0.2, y: 0.4, w: 0.6, h: 0.2 },
    ];
  for (let y = 36; y < 56; y++)
    for (let x = 30; x < 45; x++) b.data.fill(220, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const r = V.zones(a, b, regions, { dx: 0, dy: 0 });
  assert.ok(r[0].ratio > 0.075);
  assert.equal(r[1].ratio, 0);
});
test('legacy camera gem regions are ignored', () => {
  const w = 96,
    h = 136,
    a = { w, h, data: new Uint8Array(w * h * 3) };
  assert.deepEqual(V.zones(a, a, [{ id: 'top-gems', x: 0.1, y: 0.1, w: 0.1, h: 0.1 }], { dx: 0, dy: 0 }), []);
});
test('refinement preserves common row edges and column alignment', () => {
  const width = 480,
    height = 680,
    data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const value = x % 83 < 3 || y % 100 < 3 ? 200 : 50;
      data.fill(value, (y * width + x) * 4, (y * width + x) * 4 + 4);
    }
  const zones = G.defaultZones(),
    out = G.refine({ width, height, data }, zones).zones;
  const mains = out.filter((z) => /^(top|bottom)-(melee|ranged|siege)$/.test(z.id));
  assert.equal(new Set(mains.map((z) => z.x)).size, 1);
  for (const row of mains) {
    const horn = out.find((z) => z.id === row.id + '-horn');
    assert.equal(row.y, horn.y);
    assert.ok(Math.abs(row.h - horn.h) < 1e-8);
  }
});

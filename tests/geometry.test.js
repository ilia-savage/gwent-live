const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../web/camera/geometry.js');
test('perspective maps all four corners and rectangle centre', () => {
  const p = [
      { x: 0.1, y: 0.2 },
      { x: 0.9, y: 0.1 },
      { x: 0.8, y: 0.9 },
      { x: 0.2, y: 0.8 },
    ],
    f = G.transform(p);
  [
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
  ].forEach(([u, v], i) => {
    assert.ok(Math.abs(f(u, v).x - p[i].x) < 1e-8);
    assert.ok(Math.abs(f(u, v).y - p[i].y) < 1e-8);
  });
  const square = G.transform([
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ]);
  assert.deepEqual(square(0.5, 0.5), { x: 0.5, y: 0.5 });
});
test('crossed and degenerate corners are rejected', () => {
  assert.equal(
    G.validCorners([
      { x: 0, y: 0 },
      { x: 1, y: 1 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
    ]),
    false,
  );
  assert.equal(G.validCorners(Array(4).fill({ x: 0.5, y: 0.5 })), false);
});
test('automatic projective tracking permits partial offscreen mat without relaxing manual corners', () => {
  const corners = [
    { x: -0.1, y: 0.1 },
    { x: 0.8, y: 0.1 },
    { x: 0.8, y: 0.9 },
    { x: -0.1, y: 0.9 },
  ];
  assert.equal(G.validCorners(corners), false);
  assert.equal(G.validCorners(corners, true), true);
  const project = G.transform(corners, true);
  assert.ok(Math.abs(project(0, 0).x + 0.1) < 1e-8);
});
test('mat profile has six rows and horns, no camera gems, and valid auxiliary zones', () => {
  const zones = G.defaultZones();
  assert.equal(zones.length, 16);
  assert.equal(zones.filter((z) => z.id.endsWith('-horn')).length, 6);
  assert.equal(
    zones.some((z) => /(?:gems|deck|discard)$/.test(z.id)),
    false,
  );
  assert.equal(new Set(zones.map((z) => z.id)).size, zones.length);
  zones.forEach((z) =>
    assert.ok(z.x >= 0 && z.y >= 0 && z.w > 0 && z.h > 0 && z.x + z.w <= 1 && z.y + z.h <= 1),
  );
});

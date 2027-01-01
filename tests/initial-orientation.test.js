const test = require('node:test'),
  assert = require('node:assert/strict'),
  G = require('../web/camera/geometry');
test('manual quarter turns rotate corner correspondence, not only the visible preview', () => {
  const corners = [
    { x: 0.2, y: 0.1 },
    { x: 0.9, y: 0.15 },
    { x: 0.95, y: 0.8 },
    { x: 0.1, y: 0.9 },
  ];
  const clockwise = G.rotateCorners(corners, 1),
    counterclockwise = G.rotateCorners(corners, -1);
  assert.deepEqual(clockwise[0], corners[3]);
  assert.deepEqual(counterclockwise[0], corners[1]);
  for (let turn = 0; turn < 4; turn++) {
    const rotated = G.rotateCorners(corners, turn);
    assert.equal(G.validCorners(rotated), true);
    const map = G.transform(rotated);
    assert.deepEqual(map(0, 0), rotated[0]);
  }
  assert.deepEqual(G.rotateCorners(clockwise, -1), corners);
  assert.deepEqual(G.rotateCorners(corners, 4), corners);
});
test('observed marker rows align units, horns, leaders and weather together', () => {
  const bounds = [0.08, 0.23, 0.37, 0.52, 0.67, 0.82].map((y) => ({ y, h: 0.12 })),
    zones = G.markerZones(bounds);
  assert.equal(zones.find((z) => z.id === 'top-siege').y, 0.08);
  assert.equal(zones.find((z) => z.id === 'top-leader').y, 0.08);
  assert.equal(zones.find((z) => z.id === 'top-melee-horn').y, 0.37);
  assert.equal(zones.find((z) => z.id === 'top-weather').y, 0.37);
  assert.equal(zones.find((z) => z.id === 'bottom-weather').y, 0.52);
  assert.deepEqual(G.markerZones([{ y: NaN, h: 0.12 }]), G.defaultZones());
});

test('retail paper board assigns its right-side leader and shared left-side weather', () => {
  const { assignZone } = require('../web/camera/recognition');
  const retail = G.fieldLayout('retail-2025'),
    classic = G.fieldLayout('classic');
  const rectangle = (x, y, w, h) => [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
  assert.notEqual(retail.storageKey, classic.storageKey);
  assert.deepEqual(G.fieldSize(retail, 1360), { width: 1360, height: 1008 });
  assert.equal(
    assignZone(rectangle(0.85, 0.05, 0.06, 0.13), retail.zones(), { type: 'leader' }).id,
    'top-leader',
  );
  assert.equal(
    assignZone(rectangle(0.11, 0.46, 0.07, 0.13), retail.zones(), { type: 'weather' }).id,
    'top-weather',
  );
});

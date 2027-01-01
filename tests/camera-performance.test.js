const test = require('node:test'),
  assert = require('node:assert/strict');
const V = require('../web/camera/occupancy'),
  G = require('../web/camera/geometry'),
  { ScanSchedule, steadyPolygon, CardMemory } = require('../web/camera/recognition'),
  W = require('../web/camera/camera-warp');
test('stable field backs off expensive scans, changes trigger a confirmation burst', () => {
  const gate = new ScanSchedule(),
    sample = new Uint8Array(2816).fill(80);
  let requests = 0;
  for (let now = 0; now <= 10000; now += 200)
    if (gate.due(now, sample)) {
      gate.record(now, sample);
      requests++;
    }
  assert.ok(requests <= 7, requests);
  assert.match(gate.mode, /reduced/);
  const changed = sample.slice();
  changed.fill(180, 100, 150);
  assert.equal(gate.due(10200, changed), true);
  gate.record(10200, changed);
  for (const now of [10800, 11400, 12000]) {
    assert.equal(gate.due(now, changed), true);
    gate.record(now, changed);
  }
});
test('global exposure drift does not force continuous scans; a small card strip does', () => {
  const gate = new ScanSchedule(),
    sample = new Uint8Array(2816).fill(80);
  gate.record(0, sample);
  const brighter = Uint8Array.from(sample, (v) => v + 15);
  assert.equal(gate.changed(brighter), false);
  brighter.fill(160, 300, 320);
  assert.equal(gate.changed(brighter), true);
});
test('small polygon jitter is damped without damping a real card move', () => {
  const a = [
      [0.2, 0.2],
      [0.3, 0.2],
      [0.3, 0.4],
      [0.2, 0.4],
    ],
    jitter = a.map((p) => [p[0] + 0.002, p[1]]);
  const smooth = steadyPolygon(a, jitter);
  assert.ok(smooth[0][0] > 0.2 && smooth[0][0] < 0.201);
  const moved = a.map((p) => [p[0] + 0.05, p[1]]);
  assert.deepEqual(steadyPolygon(a, moved), moved);
  assert.deepEqual(steadyPolygon(a, [...a.slice(2), ...a.slice(0, 2)]), a);
});
test('overlapping identical copies select nearest track even if detections reorder', () => {
  const memory = new CardMemory(),
    match = (x) => ({
      cardId: 'a',
      card: { name: 'A' },
      confidence: 0.9,
      inliers: 20,
      polygon: [
        [x, 0.2],
        [x + 0.07, 0.2],
        [x + 0.07, 0.34],
        [x, 0.34],
      ],
    });
  for (let i = 0; i < 2; i++) memory.update('row', [match(0.2), match(0.24)], () => false);
  const tracks = memory.update('row', [match(0.24), match(0.2)], () => false);
  assert.equal(tracks.length, 2);
  assert.equal(tracks[0].polygon[0][0], 0.2);
  assert.equal(tracks[1].polygon[0][0], 0.24);
});
test('stationary mat needs one pose evaluation; loss is still detected', () => {
  const w = 96,
    h = 136,
    data = Uint8Array.from({ length: w * h * 3 }, (_, i) => 40 + ((i * 37) % 150)),
    a = { w, h, data };
  const initial = V.align(a, a),
    steady = V.align(a, a, true, initial);
  assert.equal(steady.reliable, true);
  assert.equal(steady.evaluations, 1);
  assert.ok(initial.evaluations > 100);
  assert.equal(
    V.align(a, { w, h, data: new Uint8Array(data.length).fill(100) }, true, steady).reliable,
    false,
  );
});
test('WebGL homography equals original projection, including corners outside frame', () => {
  for (const corners of [
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
    [
      { x: 0.1, y: 0.05 },
      { x: 0.9, y: 0.1 },
      { x: 0.8, y: 0.95 },
      { x: -0.1, y: 0.8 },
    ],
  ]) {
    const m = W.matrix(corners),
      project = G.transform(corners, true);
    for (const [x, y] of [
      [0, 0],
      [1, 1],
      [0.3, 0.6],
      [0.1, 0.9],
    ]) {
      const z = m[2] * x + m[5] * y + m[8],
        p = project(x, y);
      assert.ok(Math.abs((m[0] * x + m[3] * y + m[6]) / z - p.x) < 1e-6);
      assert.ok(Math.abs((m[1] * x + m[4] * y + m[7]) / z - p.y) < 1e-6);
    }
  }
  assert.equal(W.create(480, 680), null, 'Missing browser/GPU must use CPU fallback');
});

const test = require('node:test'),
  assert = require('node:assert/strict');
const G = require('../web/camera/geometry'),
  V = require('../web/camera/occupancy');
const corners = [
    { x: 0.1, y: 0.05 },
    { x: 0.9, y: 0.05 },
    { x: 0.9, y: 0.95 },
    { x: 0.1, y: 0.95 },
  ],
  local = { reliable: false, error: 15, agreement: 0.25 };
const pose = (time) => ({ state: 'found', reliable: true, inliers: 70, time, corners, visible: 1 });
const sample = {
  w: 96,
  h: 136,
  data: Uint8Array.from({ length: 96 * 136 * 3 }, (_, i) => 40 + ((i * 17) % 150)),
};
test('verified pose recovers a populated board even when empty-board alignment rejects it', () => {
  const recovery = new V.PoseRecovery(),
    guard = new V.TrackingGuard();
  guard.arm();
  for (let now = 0; now <= 1400; now += 200) {
    const quiet = recovery.observe(sample, now),
      decision = recovery.decide(local, pose(0), corners, true, quiet, now);
    guard.update(decision.reliable, now);
  }
  assert.equal(guard.state, 'ready');
  assert.equal(guard.locked, false);
});
test('fresh server proof, matching warp and quiet scene are all required for fallback', () => {
  const recovery = new V.PoseRecovery();
  assert.equal(recovery.decide(local, pose(0), corners, true, true, 1000).reliable, true);
  for (const [proof, visible, quiet, now] of [
    [pose(0), true, true, 3000],
    [{ ...pose(0), inliers: 17 }, true, true, 1000],
    [pose(0), true, false, 1000],
    [pose(0), false, true, 1000],
    [{ ...pose(0), corners: corners.map((p) => ({ ...p, x: p.x + 0.02 })) }, true, true, 1000],
    [{ ...pose(0), state: 'absent' }, true, true, 1000],
  ])
    assert.equal(recovery.decide(local, proof, corners, visible, quiet, now).reliable, false);
  assert.equal(
    recovery.decide({ reliable: true }, { ...pose(0), state: 'absent' }, corners, true, true, 1000).reliable,
    false,
  );
});
test('cropping decorative mat border does not block visible slots, cutting a slot does', () => {
  const mat = (left) => [
    { x: left, y: -0.015 },
    { x: 1 + left, y: -0.015 },
    { x: 1 + left, y: 0.985 },
    { x: left, y: 0.985 },
  ];
  assert.equal(G.playableVisible(mat(-0.02), G.defaultZones()), true);
  assert.equal(G.playableVisible(mat(-0.12), G.defaultZones()), false);
});
test('minor pose corrections do not restart the readiness timer; real moves still pause', () => {
  const guard = new V.TrackingGuard();
  guard.arm();
  guard.update(true, 0);
  guard.update(true, 600);
  const minor = corners.map((p) => ({ ...p, x: p.x + 0.005 })),
    correction = G.poseCorrection(corners, minor, false, guard.state === 'ready');
  assert.equal(correction.apply, true);
  assert.equal(correction.reset, false);
  const major = G.poseCorrection(
    corners,
    corners.map((p) => ({ ...p, x: p.x + 0.03 })),
    false,
    true,
  );
  assert.equal(major.reset, true);
  assert.ok(major.settleMs + 600 < 1200, 'Must settle before next recovery request');
  assert.equal(guard.update(true, 1200), 'ready');
});
test('camera motion invalidates scene stability, lighting drift alone does not', () => {
  const recovery = new V.PoseRecovery();
  recovery.observe(sample, 0);
  assert.equal(recovery.observe(sample, 400), true);
  const brighter = { ...sample, data: Uint8Array.from(sample.data, (v) => v + 10) };
  assert.equal(recovery.observe(brighter, 600), true);
  const moved = {
    ...sample,
    data: Uint8Array.from(sample.data, (_, i) => sample.data[(i + 21) % sample.data.length]),
  };
  assert.equal(recovery.observe(moved, 800), false);
  assert.equal(recovery.observe(moved, 1200), true);
});

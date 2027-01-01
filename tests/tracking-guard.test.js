const { test } = require('node:test'),
  assert = require('node:assert/strict');
const { TrackingGuard } = require('../web/camera/occupancy');
test('tracking is blocked until calibration is armed and a stable view is observed', () => {
  const g = new TrackingGuard();
  assert.equal(g.update(true, 0), 'setup');
  g.arm();
  assert.equal(g.update(true, 0), 'checking');
  assert.equal(g.update(true, 600), 'ready');
});
test('brief obstruction freezes recognition then recovers without recalibration', () => {
  const g = new TrackingGuard();
  g.arm();
  g.update(true, 0);
  g.update(true, 600);
  assert.equal(g.update(false, 1000), 'unstable');
  assert.equal(g.update(false, 2000), 'unstable');
  assert.equal(g.locked, false);
  assert.equal(g.update(true, 2100), 'checking');
  assert.equal(g.update(true, 2700), 'ready');
});
test('only continuous explicit absence for fifteen seconds requires new calibration', () => {
  const g = new TrackingGuard();
  g.arm();
  g.update(false, 1000, true);
  assert.equal(g.update(false, 15000, true), 'unstable');
  assert.equal(g.update(false, 16000, true), 'locked');
  assert.equal(g.locked, true);
  for (const time of [17000, 20000, 30000]) assert.equal(g.update(true, time), 'locked');
  g.arm();
  assert.equal(g.update(true, 31000), 'checking');
  assert.equal(g.update(true, 31600), 'ready');
});
test('uncertain tracking, hands, unavailable server and large movement never discard calibration', () => {
  const g = new TrackingGuard();
  g.arm();
  for (let t = 0; t < 120000; t += 1000) assert.equal(g.update(false, t), 'unstable');
  assert.equal(g.locked, false);
  assert.equal(g.update(true, 120000), 'checking');
  assert.equal(g.update(true, 120600), 'ready');
});
test('unknown evidence interrupts the absence countdown', () => {
  const g = new TrackingGuard();
  g.arm();
  g.update(false, 0, true);
  g.update(false, 14000, true);
  g.update(false, 14500);
  assert.equal(g.update(false, 15000, true), 'unstable');
  assert.equal(g.update(false, 29000, true), 'unstable');
  assert.equal(g.locked, false);
});
test('small reliable adjustments do not accumulate toward a false lock', () => {
  const g = new TrackingGuard();
  g.arm();
  for (let time = 0; time < 100000; time += 350) g.update(true, time);
  assert.equal(g.state, 'ready');
  assert.equal(g.locked, false);
});

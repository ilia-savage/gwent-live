const test = require('node:test'),
  assert = require('node:assert/strict'),
  V = require('../web/camera/occupancy');
function grid() {
  const w = 96,
    h = 136,
    data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++) data[(y * w + x) * 3 + c] = (x * 17 + y * 31 + c * 23) % 200;
  return { w, h, data };
}
test('unchanged field is empty and an inserted patch changes the relevant zone', () => {
  const a = grid(),
    b = { ...a, data: a.data.slice() },
    regions = [{ id: 'row', x: 0.1, y: 0.1, w: 0.5, h: 0.4 }];
  assert.equal(V.zones(a, b, regions, { dx: 0, dy: 0 })[0].ratio, 0);
  for (let y = 20; y < 40; y++)
    for (let x = 20; x < 40; x++) b.data.fill(255, (y * b.w + x) * 3, (y * b.w + x) * 3 + 3);
  assert.ok(V.zones(a, b, regions, { dx: 0, dy: 0 })[0].ratio > 0.1);
});
test('small translation is recovered without occupied-zone error', () => {
  const a = grid(),
    b = { ...a, data: new Uint8Array(a.data.length) };
  for (let y = 0; y < a.h - 1; y++)
    for (let x = 0; x < a.w - 2; x++) {
      const i = (y * a.w + x) * 3,
        j = ((y + 1) * a.w + x + 2) * 3;
      b.data.set(a.data.subarray(i, i + 3), j);
    }
  const shift = V.align(a, b);
  assert.equal(shift.dx, 2);
  assert.equal(shift.dy, 1);
  assert.equal(shift.reliable, true);
  assert.equal(V.zones(a, b, [{ id: 'row', x: 0.1, y: 0.1, w: 0.5, h: 0.5 }], shift)[0].ratio, 0);
});
test('brief occlusion does not trigger events; stable appearance and removal do', () => {
  let s = V.transition(null, 0, 0);
  s = V.transition(s, 0.3, 100);
  s = V.transition(s, 0, 500);
  assert.equal(s.occupied, false);
  s = V.transition(s, 0.3, 1000);
  s = V.transition(s, 0.3, 1700);
  assert.equal(s.event, 'appeared');
  s = V.transition(s, 0, 2000);
  s = V.transition(s, 0, 2700);
  assert.equal(s.event, 'disappeared');
});

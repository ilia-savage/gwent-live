const test = require('node:test'),
  assert = require('node:assert/strict'),
  V = require('../web/camera/occupancy'),
  R = require('../web/camera/geometry');
function scene() {
  const w = 96,
    h = 136,
    data = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 3; c++)
        data[(y * w + x) * 3 + c] =
          110 +
          35 * Math.sin(x * 0.33 + c) +
          30 * Math.cos(y * 0.27 + x * 0.11) +
          20 * Math.sin(y * 0.6 - x * 0.2);
  return { w, h, data };
}
function rotated(a, angle, dx, dy) {
  const b = { ...a, data: new Uint8Array(a.data.length) },
    t = (angle * Math.PI) / 180,
    c = Math.cos(t),
    s = Math.sin(t);
  for (let y = 0; y < a.h; y++)
    for (let x = 0; x < a.w; x++) {
      const xx = x - a.w / 2 - dx,
        yy = y - a.h / 2 - dy,
        sx = Math.round(c * xx + s * yy + a.w / 2),
        sy = Math.round(-s * xx + c * yy + a.h / 2);
      if (sx < 0 || sy < 0 || sx >= a.w || sy >= a.h) continue;
      for (let k = 0; k < 3; k++) b.data[(y * a.w + x) * 3 + k] = a.data[(sy * a.w + sx) * 3 + k];
    }
  return b;
}
test('remembered cards are excluded from tracking cost, not from loss detection', () => {
  const a = scene(),
    b = rotated(a, 1, 1, -1),
    polygons = [];
  for (const y of [15, 43, 74, 102])
    for (const x of [21, 42, 63]) {
      polygons.push([
        [x / 96, y / 136],
        [(x + 12) / 96, y / 136],
        [(x + 12) / 96, (y + 21) / 136],
        [x / 96, (y + 21) / 136],
      ]);
      for (let yy = y; yy < y + 21; yy++)
        for (let xx = x; xx < x + 12; xx++) b.data.fill(245, (yy * 96 + xx) * 3, (yy * 96 + xx) * 3 + 3);
    }
  const shift = V.align(a, b, true, { dx: 1, dy: -1, angle: 1, reliable: true }, polygons);
  assert.equal(shift.reliable, true);
  assert.ok(Math.abs(shift.dx - 1) < 0.8 && Math.abs(shift.dy + 1) < 0.8, JSON.stringify(shift));
  const lost = { ...a, data: new Uint8Array(a.data.length).fill(100) };
  assert.equal(V.align(a, lost, true, shift, polygons).reliable, false);
});
test('rotation and translation tracked despite a card covering part of mat', () => {
  const a = scene(),
    b = rotated(a, 2, 1, -1);
  for (let y = 60; y < 80; y++)
    for (let x = 40; x < 55; x++) b.data.fill(240, (y * b.w + x) * 3, (y * b.w + x) * 3 + 3);
  const shift = V.align(a, b);
  assert.equal(shift.reliable, true);
  assert.ok(Math.abs(shift.angle - 2) < 0.8, JSON.stringify(shift));
  assert.ok(Math.abs(shift.dx - 1) < 0.8);
  assert.ok(Math.abs(shift.dy + 1) < 0.8);
});
test('loss of patterned reference rejects tracking', () => {
  const a = scene(),
    b = { ...a, data: new Uint8Array(a.data.length).fill(100) };
  assert.equal(V.align(a, b).reliable, false);
});
test('refinement snaps to nearby painted boundaries and keeps bounds on textureless frame', () => {
  const width = 480,
    height = 680,
    data = new Uint8ClampedArray(width * height * 4);
  data.fill(80);
  for (let y = 100; y < 200; y++)
    for (let x = 150; x < 300; x++) {
      const i = (y * width + x) * 4;
      data[i] = data[i + 1] = data[i + 2] = 180;
      data[i + 3] = 255;
    }
  const z = { id: 'test', x: 145 / width, y: 95 / height, w: 160 / width, h: 110 / height };
  const result = R.refine({ width, height, data }, [z]);
  assert.ok(result.found >= 3);
  assert.ok(Math.abs(result.zones[0].x - 150 / width) < 0.015);
  const blank = R.refine({ width, height, data: new Uint8ClampedArray(data.length) }, [z]);
  assert.equal(blank.found, 0);
  assert.deepEqual(blank.zones, [z]);
});

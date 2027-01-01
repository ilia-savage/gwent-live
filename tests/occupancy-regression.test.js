const test = require('node:test'),
  assert = require('node:assert/strict'),
  V = require('../web/camera/occupancy');
test('textured baseline PNG pixel round trip produces identical sampling', () => {
  const width = 480,
    height = 680,
    data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i++) data[i] = (i * 43 + Math.floor(i / 17) * 31) % 256;
  const frame = { width, height, data },
    decoded = { width, height, data: data.slice() };
  const a = V.sample(frame),
    b = V.sample(decoded);
  assert.deepEqual(a, b);
  const shift = V.align(a, b);
  assert.equal(shift.dx, 0);
  assert.equal(shift.dy, 0);
  assert.equal(V.zones(a, b, [{ id: 'all', x: 0, y: 0, w: 1, h: 1 }], shift)[0].ratio, 0);
});
test('global camera exposure change is suppressed but inserted card stays visible', () => {
  const w = 96,
    h = 136,
    data = new Uint8Array(w * h * 3);
  for (let i = 0; i < data.length; i++) data[i] = 40 + ((i * 17) % 110);
  const a = { w, h, data },
    b = { w, h, data: Uint8Array.from(data, (v) => v + 35) };
  const regions = [{ id: 'row', x: 0.1, y: 0.1, w: 0.5, h: 0.5 }];
  let shift = V.align(a, b);
  assert.equal(V.zones(a, b, regions, shift)[0].ratio, 0);
  for (let y = 20; y < 50; y++)
    for (let x = 20; x < 40; x++) b.data.fill(250, (y * w + x) * 3, (y * w + x) * 3 + 3);
  shift = V.align(a, b);
  assert.ok(V.zones(a, b, regions, shift)[0].ratio > 0.1);
});

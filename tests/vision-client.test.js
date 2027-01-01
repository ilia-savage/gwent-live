const test = require('node:test'),
  assert = require('node:assert/strict'),
  vm = require('node:vm'),
  fs = require('node:fs');
function client(fetch) {
  const context = { fetch, AbortController, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync('web/camera/vision-client.js', 'utf8'), context);
  return context.GwentVision;
}
test('tracking and recognition uploads never overlap and preserve queue order', async () => {
  let release;
  const paths = [];
  const api = client((path) => {
    paths.push(path);
    return path === 'track'
      ? new Promise((resolve) => (release = () => resolve({ ok: true, json: async () => ({}) })))
      : Promise.resolve({ ok: true, json: async () => ({}) });
  });
  const a = api.post('track', {}),
    b = api.post('scan', {});
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(paths, ['track']);
  release();
  await Promise.all([a, b]);
  assert.deepEqual(paths, ['track', 'scan']);
});
test('bad gateway HTML is a recoverable response, not a raw Safari JSON syntax error', async () => {
  const api = client(async () => ({ ok: false, status: 502, text: async () => '<html>Bad Gateway</html>' }));
  await assert.rejects(
    api.post('/scan', {}),
    (e) => e.retryable === true && /incomplete response/.test(e.message),
  );
});
test('load failed does not poison following queued requests', async () => {
  let n = 0;
  const api = client(async () => {
    if (++n === 1) throw new TypeError('Load failed');
    return { ok: true, json: async () => ({ ok: true }) };
  });
  await assert.rejects(api.post('/scan', {}), (e) => e.retryable === true);
  assert.equal((await api.post('/track', {})).ok, true);
});
test('server validation errors are not retried forever', async () => {
  const api = client(async () => ({ ok: false, status: 400, json: async () => ({ error: 'bad frame' }) }));
  await assert.rejects(api.post('/scan', {}), (e) => e.retryable === false);
});

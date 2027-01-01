'use strict';

const assert = require('node:assert/strict');
const { X509Certificate } = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const { mkdtemp, rm } = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { checkServerIdentity } = require('node:tls');
const { loadIdentity } = require('../desktop/lan-cert.cjs');
const { startLan } = require('../desktop/lan.cjs');

test('trusted phone access scopes game commands and revokes connected devices', async (t) => {
  const ip = '127.0.0.1';
  const directory = await mkdtemp(path.join(os.tmpdir(), 'gwent-tls-'));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const identity = await loadIdentity(directory, ip);
  const ca = new X509Certificate(identity.ca);
  const leaf = new X509Certificate(identity.leaf);
  assert.equal(leaf.checkIP(ip), ip);
  assert.equal(leaf.verify(ca.publicKey), true);
  assert.equal((await loadIdentity(directory, ip)).ca, identity.ca);
  const requests = [];
  const backend = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    const route = new URL(req.url, 'http://localhost');
    requests.push({ url: req.url, body, cookie: req.headers.cookie, host: req.headers.host });
    const viewOnly = route.searchParams.get('view') === '1' || body?.viewOnly;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(viewOnly ? { view: { score: 7 } } : { state: { round: 1 } }));
  });
  backend.listen(0, ip);
  await once(backend, 'listening');
  t.after(() => backend.close());
  const gateway = await startLan({
    ip,
    port: 0,
    identity,
    desktopToken: 'private-desktop-token',
    backend: 'http://' + ip + ':' + backend.address().port,
    pairPage: '<h1>Pair</h1>',
    pairScript: '',
  });
  t.after(gateway.close);

  function request(route, { key, data, origin = gateway.origin, host, trusted = true } = {}) {
    const headers = {};
    if (key) headers.Cookie = key;
    if (host) headers.Host = host;
    const body = data === undefined ? null : Buffer.from(JSON.stringify(data));
    if (body)
      Object.assign(headers, {
        Origin: origin,
        'Content-Type': 'application/json',
        'Content-Length': body.length,
      });
    return new Promise((resolve, reject) => {
      const req = https.request(
        gateway.origin + route,
        {
          ca: trusted ? identity.ca : undefined,
          headers,
          checkServerIdentity: (_hostname, cert) => checkServerIdentity(ip, cert),
          method: body ? 'POST' : 'GET',
        },
        (res) => {
          let value = '';
          res.on('data', (chunk) => {
            value += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, value }));
        },
      );
      req.on('error', reject);
      req.end(body);
    });
  }
  async function pair(role, defaults, expected) {
    const code = new URL(gateway.invite(role, defaults).url).hash.slice(1);
    const response = await request('/pair', { data: { code, language: 'ru', fieldLayout: 'manual' } });
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(response.value), { page: '/' + role + '.html', ...expected });
    assert.match(response.headers['set-cookie'][0], /; Secure; HttpOnly; SameSite=Strict;/);
    assert.equal((await request('/pair', { data: { code } })).status, 403);
    return response.headers['set-cookie'][0].split(';')[0];
  }

  await assert.rejects(request('/pair', { trusted: false }), { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' });
  assert.equal((await request('/pair')).status, 200);
  assert.equal((await request('/pair', { host: 'wrong.invalid' })).status, 403);
  assert.equal((await request('/api/game')).status, 401);
  const oldCode = new URL(gateway.invite('camera').url).hash.slice(1);
  const defaults = { language: 'en', fieldLayout: 'retail-2025' };
  const camera = await pair('camera', defaults, defaults);
  const players = await pair('players', defaults, { language: 'en' });
  await pair(
    'camera',
    { language: 'en', fieldLayout: 'nlg-wood' },
    { language: 'en', fieldLayout: 'nlg-wood' },
  );
  assert.equal((await request('/field-layouts.js', { key: camera })).status, 200);
  assert.equal((await request('/field-layout-picker.js', { key: camera })).status, 200);
  assert.equal((await request('/pair', { data: { code: oldCode } })).status, 403);
  assert.equal((await request('/', { key: camera })).headers.location, '/camera.html');
  assert.equal((await request('/players.js', { key: players })).status, 200);
  assert.equal((await request('/hint-feed.js', { key: players })).status, 200);
  assert.equal((await request('/camera-game.js', { key: camera })).status, 200);
  assert.equal((await request('/camera.html', { key: players })).status, 403);
  assert.equal((await request('/cards.html', { key: camera })).status, 403);
  assert.equal((await request('/settings.html', { key: camera })).status, 200);
  assert.equal((await request('/settings.html', { key: players })).status, 200);
  assert.equal((await request('/data/card-sounds.json', { key: players })).status, 200);
  assert.equal((await request('/media/voice-123.wav', { key: players })).status, 200);
  assert.equal((await request('/media/reference-123.jpg', { key: players })).status, 403);
  assert.equal((await request('/Sounds/..%2fmedia%2fvoice.wav', { key: players })).status, 403);
  assert.equal(
    JSON.parse((await request('/manifest.webmanifest', { key: players })).value).start_url,
    '/players.html',
  );
  assert.deepEqual(JSON.parse((await request('/api/game?view=0&view=0', { key: players })).value), {
    view: { score: 7 },
  });
  assert.equal(requests.at(-1).cookie, 'gwent_desktop=private-desktop-token');
  assert.equal(requests.at(-1).host, ip + ':' + backend.address().port);
  const action = (type) => ({ id: type, action: { type }, viewOnly: false });
  assert.equal((await request('/api/game/action', { key: players, data: action('camera') })).status, 403);
  assert.equal(
    (
      await request('/api/game/action', {
        key: players,
        data: action('pass'),
        origin: 'https://wrong.invalid',
      })
    ).status,
    403,
  );
  assert.equal((await request('/api/game/action', { key: players, data: action('pass') })).status, 200);
  assert.equal(requests.at(-1).body.viewOnly, true);
  assert.equal((await request('/api/game/action', { key: camera, data: action('new-game') })).status, 403);
  assert.equal((await request('/api/game/action', { key: camera, data: action('camera') })).status, 200);
  assert.equal((await request('/api/vision/scan', { key: players, data: {} })).status, 403);
  assert.equal((await request('/api/vision/scan', { key: camera, data: { image: 'jpeg' } })).status, 200);
  assert.equal((await request('/api/vision/artwork', { key: players, data: {} })).status, 403);
  assert.equal((await request('/api/vision/artwork', { key: camera, data: { image: 'jpeg' } })).status, 200);
  assert.equal((await request('/api/vision/learn', { key: players, data: {} })).status, 403);
  assert.equal((await request('/api/vision/learn', { key: camera, data: { image: 'jpeg' } })).status, 200);
  assert.equal(
    (await request('/api/cards/reference-profile', { key: players, data: { profile: 'en' } })).status,
    403,
  );
  assert.equal(
    (await request('/api/cards/reference-profile', { key: camera, data: { profile: 'en' } })).status,
    200,
  );
  assert.equal((await request('/api/camera-settings', { key: camera })).status, 200);
  assert.equal(
    (
      await request('/api/camera-settings', {
        key: camera,
        data: { settings: { 'field-layout': 'manual-paired' } },
      })
    ).status,
    200,
  );
  assert.equal(
    (await request('/api/camera-settings', { key: camera, data: { settings: { 'vision-fps': '30' } } }))
      .status,
    200,
  );
  assert.equal((await request('/api/camera-settings', { key: players })).status, 403);
  assert.equal(
    (await request('/api/camera-settings', { key: players, data: { settings: { 'vision-fps': '30' } } }))
      .status,
    403,
  );
  assert.equal((await request('/api/cards/artwork-pack', { key: camera, data: {} })).status, 403);
  assert.equal((await request('/api/cards/save', { key: camera, data: {} })).status, 403);
  gateway.revoke(gateway.devices().find((device) => device.role === 'players').id);
  assert.equal((await request('/api/game', { key: players })).status, 401);
  assert.equal((await request('/api/game', { key: camera })).status, 200);
});

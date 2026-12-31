'use strict';

const http = require('node:http');
const desktopLocale = require('./locale');
const https = require('node:https');
const { randomBytes } = require('node:crypto');
const { networkInterfaces } = require('node:os');
const { isIPv4 } = require('node:net');

const pages = { camera: '/camera.html', players: '/players.html' };
const fieldLayouts = new Set(require('../web/playmats/field-layouts').ids());
const common = new Set([
  '/webapp.css', '/webapp.js', '/locale.js', '/catalog-en.js', '/field-layouts.js', '/field-layout-picker.js',
  '/hint-feed.js', '/locales/ru.js', '/locales/cards-ru.js', '/locales/pl.js', '/locales/cards-pl.js', '/rules.js', '/game-client.js', '/favicon.png', '/companion-icon.svg', '/offline.html', '/sw.js',
  '/settings.html', '/settings.js', '/preferences.js', '/styles.css', '/card-audio.js'
]);
const playerAssets = new Set(['/players.css', '/players.js', '/data/card-sounds.json']);
const cameraAssets = new Set([
  '/camera.css', '/calibration.css', '/catalog-full.js',
  '/game-model.js', '/camera-game.js', '/geometry.js', '/camera-warp.js', '/occupancy.js',
  '/vision-client.js', '/calibration.js', '/recognition.js', '/registry-client.js', '/api/camera-settings', '/api/cards', '/api/cards/reference-profile', '/api/health'
]);
const vision = new Set(['/api/camera-settings', '/api/vision/scan', '/api/vision/track', '/api/vision/calibrate', '/api/vision/artwork', '/api/vision/learn', '/api/cards/reference-profile']);
const playerActions = new Set(['pass', 'ack', 'next-round', 'new-game']);
const sessionAge = 24 * 60 * 60;
const inviteAge = 5 * 60 * 1000;
const token = () => randomBytes(24).toString('base64url');
const playerSound = route => /^\/Sounds\/[^/\\]+\.(mp3|wav)$/i.test(decodeURIComponent(route)) ||
  /^\/media\/[\w-]+\.(mp3|wav)$/i.test(route);

function interfaces() {
  return Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
    addresses.filter(({ address, internal }) => !internal && isIPv4(address)
      && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address))
      .map(({ address }) => ({ name, address })));
}

function cookie(req) {
  return /(?:^|;\s*)__Host-gwent_phone=([A-Za-z0-9_-]{32})(?:;|$)/.exec(req.headers.cookie || '')?.[1];
}

function send(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(value));
}

async function json(req, limit) {
  const length = Number(req.headers['content-length']);
  if (!Number.isInteger(length) || length < 1 || length > limit ||
      req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new Error('Invalid request body');
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
}

function forward(req, res, backend, desktopToken, route, device, body) {
  const headers = { Cookie: 'gwent_desktop=' + desktopToken };
  if (req.method === 'POST') {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = body?.length ?? req.headers['content-length'];
  }
  const upstream = http.request(new URL(route, backend), { method: req.method, headers, timeout: 28000 }, incoming => {
    incoming.on('error', () => res.destroy());
    if (incoming.headers['content-type']) res.setHeader('Content-Type', incoming.headers['content-type']);
    res.writeHead(incoming.statusCode);
    incoming.pipe(res);
  });
  const cancel = () => {
    upstream.destroy();
    res.destroy();
  };
  device.active.add(cancel);
  res.once('close', () => {
    device.active.delete(cancel);
    upstream.destroy();
  });
  upstream.on('timeout', () => upstream.destroy(new Error('Backend timeout')));
  upstream.on('error', () => {
    if (res.headersSent) res.destroy();
    else send(res, 502, { error: 'Game server unavailable' });
  });
  if (body) upstream.end(body);
  else if (req.method === 'POST') req.pipe(upstream);
  else upstream.end();
}

async function startLan({ ip, port = 4179, identity, backend, desktopToken, pairPage, pairScript }) {
  const invites = new Map();
  const devices = new Map();
  let origin;

  function revoke(id) {
    for (const [key, device] of devices) {
      if (id !== device.id) continue;
      devices.delete(key);
      for (const cancel of device.active) cancel();
    }
  }

  function expire() {
    const now = Date.now();
    for (const [key, invite] of invites) if (now >= invite.expires) invites.delete(key);
    for (const device of devices.values()) if (now >= device.expires) revoke(device.id);
  }

  const server = https.createServer({
    key: identity.key, cert: identity.leaf, minVersion: 'TLSv1.2',
    requestTimeout: 30000, headersTimeout: 10000
  }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Frame-Options', 'DENY');
    try {
      if (req.headers.host !== new URL(origin).host || !req.url?.startsWith('/') ||
          req.url.startsWith('//') || req.url.includes('\\') ||
          (req.headers.origin && req.headers.origin !== origin) ||
          (req.method === 'POST' && req.headers.origin !== origin)) {
        send(res, 403, { error: 'Open the pairing address from Gwent' });
        return;
      }
      const url = new URL(req.url, origin);
      const route = url.pathname;
      if (req.method === 'GET' && (route === '/pair' || route === '/pair.js')) {
        res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'");
        res.writeHead(200, { 'Content-Type': route === '/pair' ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8' });
        res.end(route === '/pair' ? pairPage : pairScript);
        return;
      }
      expire();
      const currentKey = cookie(req);
      const device = devices.get(currentKey);
      if (req.method === 'POST' && route === '/pair') {
        const data = await json(req, 512);
        const invite = invites.get(data?.code);
        if (!invite || Date.now() >= invite.expires) {
          send(res, 403, { error: 'Invitation expired' });
          return;
        }
        if (devices.size >= 12 && !devices.has(currentKey)) {
          send(res, 409, { error: 'Device limit reached' });
          return;
        }
        invites.delete(data.code);
        if (device) revoke(device.id);
        const key = token();
        devices.set(key, { id: token(), role: invite.role, joined: Date.now(), expires: Date.now() + sessionAge * 1000, active: new Set() });
        res.setHeader('Set-Cookie', [
          `__Host-gwent_phone=${key}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${sessionAge}`,
          `__Host-gwent_mode=${invite.role}; Path=/; Secure; SameSite=Strict; Max-Age=${sessionAge}`
        ]);
        send(res, 200, { page: pages[invite.role], ...invite.defaults });
        return;
      }
      if (!device) {
        if (req.method === 'GET' && ['/', '/index.html', '/settings.html', ...Object.values(pages)].includes(route)) {
          res.writeHead(303, { Location: '/pair' }).end();
        } else send(res, 401, { error: 'Pair this device again in the Windows app' });
        return;
      }
      res.setHeader('Permissions-Policy', `camera=${device.role === 'camera' ? '(self)' : '()'}, microphone=()`);
      const camera = device.role === 'camera';
      if (req.method === 'GET') {
        if (route === '/' || route === '/index.html') {
          res.writeHead(303, { Location: pages[device.role] }).end();
          return;
        }
        const manifestRoute = /^\/manifest(?:-(ru|pl))?\.webmanifest$/.exec(route);
        if (manifestRoute) {
          const {t} = desktopLocale(manifestRoute[1]);
          const name = 'Gwent Live ' + t(camera ? 'Camera' : 'Players');
          const manifest = { name, short_name: name, id: pages[device.role], start_url: pages[device.role],
            scope: '/', display: 'standalone', background_color: '#190a09', theme_color: '#190a09',
            icons: [{ src: '/favicon.png', sizes: '512x512', type: 'image/png' }] };
          res.writeHead(200, { 'Content-Type': 'application/manifest+json' }).end(JSON.stringify(manifest));
          return;
        }
        if (route === '/api/game') {
          url.searchParams.delete('view');
          if (!camera) url.searchParams.set('view', '1');
        } else if (route !== pages[device.role] && !common.has(route) &&
                   !(camera ? cameraAssets.has(route) : playerAssets.has(route) || playerSound(route))) {
          send(res, 403, { error: 'Unavailable for this pairing role' });
          return;
        }
        forward(req, res, backend, desktopToken, route + url.search, device);
        return;
      }
      if (req.method === 'POST' && route === '/api/game/action') {
        const data = await json(req, camera ? 1_000_000 : 8192);
        if (devices.get(currentKey) !== device ||
            !(camera ? data?.action?.type === 'camera' : playerActions.has(data?.action?.type))) {
          send(res, 403, { error: 'Unavailable for this pairing role' });
          return;
        }
        const body = Buffer.from(JSON.stringify({ id: data.id, action: data.action, viewOnly: !camera }));
        forward(req, res, backend, desktopToken, route, device, body);
        return;
      }
      if (req.method === 'POST' && camera && vision.has(route)) {
        const length = Number(req.headers['content-length']);
        if (!Number.isInteger(length) || length < 1 || length > 3_000_000) {
          send(res, 413, { error: 'Camera frame exceeds upload limit' });
          return;
        }
        forward(req, res, backend, desktopToken, route, device);
        return;
      }
      send(res, 403, { error: 'Unavailable for this pairing role' });
    } catch {
      if (!res.headersSent) send(res, 400, { error: 'Invalid request' });
      else res.destroy();
    }
  });
  server.maxConnections = 40;
  const sockets = new Set();
  server.on('connection', socket => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, ip, () => {
      origin = `https://${ip}:${server.address().port}`;
      server.removeListener('error', reject);
      resolve();
    });
  });
  const timer = setInterval(expire, 30000).unref();
  return {
    origin,
    invite(role, { language, fieldLayout } = {}) {
      if (!Object.hasOwn(pages, role)) throw new Error('Unknown pairing role');
      expire();
      for (const [key, invite] of invites) if (invite.role === role) invites.delete(key);
      const key = token();
      const expires = Date.now() + inviteAge;
      const defaults = {};
      if (language === desktopLocale(language).code) defaults.language = language;
      if (role === 'camera' && fieldLayouts.has(fieldLayout)) defaults.fieldLayout = fieldLayout;
      invites.set(key, { role, expires, defaults });
      return { url: origin + '/pair#' + key, expires };
    },
    devices() {
      expire();
      return Array.from(devices.values(), ({ id, role, joined, expires }) => ({ id, role, joined, expires }));
    },
    revoke,
    close() {
      clearInterval(timer);
      invites.clear();
      for (const device of devices.values()) revoke(device.id);
      server.close();
      for (const socket of sockets) socket.destroy();
    }
  };
}

module.exports = { interfaces, startLan };

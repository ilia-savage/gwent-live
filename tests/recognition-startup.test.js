const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

function setup({ reload = true, serverFails = false, fetchImpl = null } = {}) {
  const nodes = Object.fromEntries(
    [
      'recognition-issue',
      'recognition-issue-title',
      'recognition-issue-text',
      'recognition-feedback',
      'recognition-found',
      'recognition-counted',
      'recognition-latency',
      'recognition-status',
      'recognition-auto',
      'recognition-once',
      'recognition-pause',
      'recognition-results',
    ].map((id) => [id, { id, dataset: {}, checked: false, replaceChildren() {} }]),
  );
  const listeners = {};
  let requests = 0,
    reloads = 0;
  const game = { registry: () => [], applyCamera() {} };
  require('../web/cards/catalog-en');
  require('../web/shared/locale');
  const context = {
    GwentCatalogView: globalThis.GwentCatalogView,
    GwentLocale: globalThis.GwentLocale,
    console,
    performance: { now: () => 10000 },
    AbortSignal,
    AbortController,
    setTimeout,
    clearTimeout,
    Date,
    document: {
      getElementById: (id) => nodes[id],
      createElement: (tag) =>
        tag === 'canvas'
          ? { getContext: () => new Proxy({}, { get: () => () => {} }), toDataURL: () => '' }
          : {},
      head: {
        append(script) {
          reloads++;
          if (reload) context.GwentGame = game;
          script.onload();
        },
      },
    },
    addEventListener: (type, fn) => (listeners[type] = fn),
    fetch: async (path, options) => {
      requests++;
      if (serverFails) throw new Error('offline');
      return fetchImpl
        ? fetchImpl(path, options)
        : { ok: true, json: async () => ({ cards: [], references: 193 }) };
    },
  };
  vm.runInNewContext(fs.readFileSync('web/camera/vision-client.js', 'utf8'), context);
  vm.runInNewContext(fs.readFileSync('web/camera/recognition.js', 'utf8'), context);
  listeners['gwent-camera-frame']({
    detail: {
      canvas: { width: 480, height: 680 },
      shift: { dx: 0, dy: 0 },
      zones: [],
      occupied: [],
      revision: 1,
    },
  });
  return { nodes, context, game, listeners, requests: () => requests, reloads: () => reloads };
}
test('recognizer resolves game bridge loaded after its own script', async () => {
  const env = setup();
  env.context.GwentGame = env.game;
  await env.nodes['recognition-once'].onclick();
  assert.equal(env.requests(), 1);
  assert.equal(env.reloads(), 0);
  assert.match(env.nodes['recognition-status'].textContent, /Found: 0/);
});
test('automatic artwork lookup saves only an explicitly confirmed reference', async () => {
  const zone = { id: 'top-melee', label: 'Close combat', x: 0.1, y: 0.1, w: 0.6, h: 0.2 };
  const card = { id: 'candidate', name: 'Fixture card', type: 'unit', row: 'melee' };
  const found = {
    cardId: card.id,
    inliers: 18,
    polygon: [
      [0.15, 0.12],
      [0.24, 0.12],
      [0.24, 0.29],
      [0.15, 0.29],
    ],
    preview: 'data:image/jpeg;base64,example',
  };
  const called = [],
    writes = [];
  const env = setup({
    fetchImpl: async (path, options) => {
      called.push(path);
      if (path.endsWith('/learn')) writes.push(JSON.parse(options.body));
      return {
        ok: true,
        json: async () =>
          path.endsWith('/artwork')
            ? { suggestions: [found], revision: 7 }
            : { references: 0, cards: [], artworkAvailable: true },
      };
    },
  });
  const element = () => ({
    children: [],
    hidden: false,
    style: {},
    get childElementCount() {
      return this.children.length;
    },
    append(...children) {
      this.children.push(...children);
    },
    replaceChildren(...children) {
      this.children = children;
    },
    setAttribute() {},
    focus() {},
  });
  env.context.Option = function (name, value) {
    this.value = value;
  };
  const create = env.context.document.createElement;
  env.context.document.createElement = (tag) => (tag === 'canvas' ? create(tag) : element());
  Object.assign(env.nodes['recognition-results'], element());
  env.context.GwentGame = env.game;
  env.game.registry = () => registry;
  env.game.applyCamera = () => assert.fail('Artwork confirmation must not alter the score directly');
  env.game.applyCameraBatch = () => assert.fail('Art-only mode must not submit automatic updates');
  const registry = [card];
  env.context.GwentModel = { catalog: () => registry };
  env.listeners['gwent-camera-frame']({
    detail: {
      canvas: { width: 480, height: 680 },
      shift: { dx: 0, dy: 0 },
      zones: [zone],
      occupied: [{ id: zone.id, occupied: true }],
      revision: 1,
    },
  });
  await env.nodes['recognition-once'].onclick();
  const [, , lookup, suggestions, review] = env.nodes['recognition-results'].children[0].children;
  assert.equal(lookup.hidden, false);
  assert.deepEqual(called, ['/api/vision/scan']);
  await env.nodes['recognition-once'].onclick();
  assert.deepEqual(called, ['/api/vision/scan', '/api/vision/scan', '/api/vision/artwork']);
  assert.deepEqual(writes, []);
  suggestions.children[0].onclick();
  assert.deepEqual(writes, []);
  await review.children[0].onsubmit({ preventDefault() {} });
  assert.deepEqual(writes, [{ cardId: card.id, variant: null, image: found.preview, revision: 7 }]);
});
test('missing game module is retried before contacting recognition server', async () => {
  const env = setup();
  await env.nodes['recognition-once'].onclick();
  assert.equal(env.reloads(), 1);
  assert.equal(env.requests(), 1);
});
test('camera page recovers its lightweight bridge, not the full index app', async () => {
  const env = setup();
  env.context.location = { pathname: '/camera.html' };
  let scriptUrl = '';
  env.context.document.head.append = (script) => {
    scriptUrl = script.src;
    env.context.GwentGame = env.game;
    script.onload();
  };
  await env.nodes['recognition-once'].onclick();
  assert.match(scriptUrl, /^\.\/camera-game\.js\?retry=/);
  assert.equal(env.requests(), 1);
});
test('three empty horn observations clear persisted game slots even before any new match', async () => {
  const env = setup(),
    cleared = [];
  env.context.GwentGame = env.game;
  env.game.applyCamera = (zone, entries) => cleared.push([zone, entries]);
  env.listeners['gwent-camera-frame']({
    detail: {
      canvas: { width: 480, height: 680 },
      shift: { dx: 0, dy: 0 },
      zones: [{ id: 'top-melee-horn', label: 'Horn', x: 0.1, y: 0.1, w: 0.1, h: 0.15 }],
      occupied: [{ id: 'top-melee-horn', ratio: 0, occupied: false }],
      revision: 1,
    },
  });
  for (let i = 0; i < 3; i++) await env.nodes['recognition-once'].onclick();
  assert.equal(cleared.length, 1);
  assert.equal(cleared[0][0], 'top-melee-horn');
  assert.equal(cleared[0][1].length, 0);
  await env.nodes['recognition-once'].onclick();
  assert.equal(cleared.length, 1);
});
test('busy vision tracking endpoint does not disable automatic card recognition', async () => {
  const env = setup({
    fetchImpl: async () => ({ ok: false, status: 429, json: async () => ({ error: 'busy' }) }),
  });
  env.context.GwentGame = env.game;
  env.nodes['recognition-auto'].checked = true;
  await env.nodes['recognition-once'].onclick();
  assert.equal(env.nodes['recognition-auto'].checked, true);
  assert.match(env.nodes['recognition-status'].textContent, /Temporary server connection problem/);
});
test('game startup error is not reported as recognition server outage', async () => {
  const env = setup({ reload: false });
  await env.nodes['recognition-once'].onclick();
  assert.equal(env.requests(), 0);
  assert.match(env.nodes['recognition-status'].textContent, /Card processing error/);
});
test('Safari load failure preserves auto mode and records the precise failing stage', async () => {
  const env = setup({ serverFails: true });
  env.context.GwentGame = env.game;
  env.nodes['recognition-auto'].checked = true;
  await env.nodes['recognition-once'].onclick();
  assert.equal(env.nodes['recognition-auto'].checked, true);
  assert.equal(env.context.GwentVision.lastError.stage, 'server');
  assert.match(env.nodes['recognition-status'].textContent, /score is saved/);
});
function tracking(env, state) {
  env.context.GwentTracking = { state, reason: 'Tracking ' + state };
  env.listeners['gwent-tracking-status']({ detail: env.context.GwentTracking });
}

test('new round automatically resumes scans when the mat is ready', async () => {
  const env = setup();
  env.context.GwentGame = env.game;
  tracking(env, 'ready');
  env.listeners['gwent-round-reset']({ detail: { startRound: true } });
  assert.equal(env.nodes['recognition-auto'].checked, true);
  env.listeners['gwent-camera-frame']({
    detail: {
      canvas: { width: 480, height: 680 },
      shift: { dx: 0, dy: 0 },
      zones: [],
      occupied: [],
      revision: 1,
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(env.requests(), 1);
});

test('new round waits for tracking; explicit pause cancels the pending auto start', () => {
  const env = setup();
  tracking(env, 'unstable');
  env.listeners['gwent-round-reset']({ detail: { startRound: true } });
  assert.equal(env.nodes['recognition-auto'].checked, false);
  tracking(env, 'ready');
  assert.equal(env.nodes['recognition-auto'].checked, true);
  tracking(env, 'unstable');
  env.listeners['gwent-round-reset']({ detail: { startRound: true } });
  env.nodes['recognition-pause'].onclick();
  tracking(env, 'ready');
  assert.equal(env.nodes['recognition-auto'].checked, false);
});

test('round end cancels pending resume even after tracking recovers', () => {
  const env = setup();
  env.nodes['recognition-auto'].checked = true;
  tracking(env, 'unstable');
  env.listeners['gwent-round-reset']({ detail: { startRound: false } });
  tracking(env, 'ready');
  assert.equal(env.nodes['recognition-auto'].checked, false);
});
test('tracking loss blocks both manual and automatic requests without clearing game', async () => {
  const env = setup();
  env.context.GwentGame = env.game;
  tracking(env, 'locked');
  await env.nodes['recognition-once'].onclick();
  assert.equal(env.requests(), 0);
  assert.equal(env.nodes['recognition-auto'].disabled, true);
  assert.equal(env.nodes['recognition-once'].disabled, true);
});
test('in-flight response cannot overwrite tracking lock or restore overlays', async () => {
  let resolve;
  const env = setup({ fetchImpl: () => new Promise((r) => (resolve = r)) });
  env.context.GwentGame = env.game;
  const pending = env.nodes['recognition-once'].onclick();
  await new Promise((r) => setImmediate(r));
  assert.equal(env.requests(), 1);
  tracking(env, 'locked');
  resolve({ ok: true, json: async () => ({ cards: [], references: 193 }) });
  await pending;
  assert.equal(env.nodes['recognition-status'].textContent, 'Tracking locked');
  assert.equal(env.context.GwentRecognitionBoxes, null);
});
test('temporary instability resumes auto only if user did not manually pause', () => {
  const env = setup();
  env.nodes['recognition-auto'].checked = true;
  tracking(env, 'unstable');
  assert.equal(env.nodes['recognition-auto'].checked, false);
  tracking(env, 'ready');
  assert.equal(env.nodes['recognition-auto'].checked, true);
  tracking(env, 'unstable');
  env.nodes['recognition-pause'].onclick();
  tracking(env, 'ready');
  assert.equal(env.nodes['recognition-auto'].checked, false);
});

test('crowded-board pose recovery re-enables auto and sends a new scan', async () => {
  const { PoseRecovery, TrackingGuard } = require('../web/camera/occupancy'),
    env = setup();
  env.context.GwentGame = env.game;
  env.nodes['recognition-auto'].checked = true;
  const recovery = new PoseRecovery(),
    guard = new TrackingGuard();
  guard.arm();
  const corners = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ],
    sample = { w: 96, h: 136, data: new Uint8Array(96 * 136 * 3).fill(90) },
    pose = { time: 0, state: 'found', reliable: true, inliers: 70, corners };
  for (let now = 0; now <= 1200; now += 200) {
    const decision = recovery.decide(
      { reliable: false },
      pose,
      corners,
      true,
      recovery.observe(sample, now),
      now,
    );
    tracking(env, guard.update(decision.reliable, now));
  }
  assert.equal(env.nodes['recognition-auto'].checked, true);
  assert.equal(env.nodes['recognition-once'].disabled, false);
  env.listeners['gwent-camera-frame']({
    detail: {
      canvas: { width: 480, height: 680 },
      shift: { dx: 0, dy: 0 },
      zones: [],
      occupied: [],
      revision: 1,
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(env.requests(), 1);
});

test('scan summary separates current counters from details and clears them for a new round', async () => {
  const env = setup({
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({
        cards: [],
        references: 388,
        processingMs: 82,
        profile: { searchReferences: 140, backend: 'cpu', featuresMs: 29, matchingMs: 0 },
      }),
    }),
  });
  env.context.GwentGame = env.game;
  await env.nodes['recognition-once'].onclick();
  assert.equal(env.nodes['recognition-found'].textContent, 0);
  assert.equal(env.nodes['recognition-counted'].textContent, 0);
  assert.equal(env.nodes['recognition-latency'].textContent, 0);
  assert.match(env.nodes['recognition-status'].textContent, /140 of 388/);
  assert.doesNotMatch(env.nodes['recognition-feedback'].textContent, /References|Server:/);
  env.listeners['gwent-round-reset']({ detail: { startRound: true } });
  assert.equal(env.nodes['recognition-latency'].textContent, '—');
});

test('recognition advice follows tracking loss, camera errors and recovery', () => {
  const env = setup();
  tracking(env, 'unstable');
  assert.equal(env.nodes['recognition-issue'].hidden, false);
  assert.match(env.nodes['recognition-issue-text'].textContent, /Bring the whole board/);
  tracking(env, 'locked');
  assert.match(env.nodes['recognition-issue-text'].textContent, /Load the last setup/);
  env.listeners['gwent-camera-error']({ detail: { message: 'Allow camera access' } });
  assert.equal(env.nodes['recognition-issue-text'].textContent, 'Allow camera access');
  tracking(env, 'ready');
  assert.equal(env.nodes['recognition-issue'].hidden, true);
});
test('recognition connection advice clears after a successful retry', async () => {
  let fail = true;
  const env = setup({
    fetchImpl: async () => {
      if (fail) throw new TypeError('Load failed');
      return { ok: true, json: async () => ({ cards: [], references: 193 }) };
    },
  });
  env.context.GwentGame = env.game;
  await env.nodes['recognition-once'].onclick();
  assert.equal(env.nodes['recognition-issue'].hidden, false);
  assert.match(env.nodes['recognition-issue-text'].textContent, /Temporary server connection problem/);
  fail = false;
  await env.nodes['recognition-once'].onclick();
  assert.equal(env.nodes['recognition-issue'].hidden, true);
});

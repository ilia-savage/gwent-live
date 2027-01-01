const test = require('node:test'),
  assert = require('node:assert/strict'),
  vm = require('node:vm'),
  fs = require('node:fs');
const tick = () => new Promise((resolve) => setImmediate(resolve));
const key = 'gwent-match-audio-game';
function page(storage = new Map(), name = 'game', { blocked = false } = {}) {
  const listeners = {},
    domListeners = {},
    button = {
      setAttribute(k, v) {
        this[k] = v;
      },
    };
  let resumes = 0;
  class Context {
    constructor() {
      this.state = 'suspended';
      this.sampleRate = 48000;
    }
    async resume() {
      resumes++;
      if (blocked) throw Error('gesture required');
      this.state = 'running';
    }
    createGain() {
      return { gain: { value: 1 }, connect() {} };
    }
    createBuffer() {
      return {};
    }
    createBufferSource() {
      return { connect() {}, start() {}, stop() {} };
    }
  }
  const context = {
    console,
    Promise,
    Date,
    Math,
    Map,
    Set,
    AbortController,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v) },
    sessionStorage: { getItem: () => null, setItem() {} },
    AudioContext: Context,
    document: {
      body: { dataset: { page: name } },
      documentElement: { lang: 'en' },
      querySelector: () => null,
      querySelectorAll: (s) => (s === '[data-match-audio]' ? [button] : []),
      addEventListener: (n, fn) => (domListeners[n] = fn),
    },
    addEventListener: (n, fn) => (listeners[n] = fn),
    fetch: async () => ({ ok: true, json: async () => ({ cards: {} }) }),
  };
  vm.runInNewContext(fs.readFileSync('web/shared/card-audio.js', 'utf8'), context);
  return {
    button,
    listeners,
    domListeners,
    allow() {
      blocked = false;
    },
    resumes: () => resumes,
  };
}
test('each page defaults on and remembers its own choice across fresh sessions', async () => {
  const storage = new Map(),
    game = page(storage);
  await tick();
  assert.equal(game.button['aria-pressed'], 'true');
  assert.ok(game.resumes() > 0);
  await game.button.onclick();
  assert.equal(storage.get(key), 'false');
  game.listeners.pagehide();
  for (const name of ['players', 'settings', 'cards']) {
    const next = page(storage, name);
    await tick();
    assert.equal(next.button['aria-pressed'], 'true');
    assert.ok(next.resumes() > 0);
  }
  const players = page(storage, 'players');
  await tick();
  await players.button.onclick();
  assert.equal(storage.get('gwent-match-audio-players'), 'false');
  await players.button.onclick();
  players.listeners.pagehide();
  const reopened = page(storage);
  await tick();
  assert.equal(reopened.button['aria-pressed'], 'false');
  assert.equal(reopened.resumes(), 0);
  const reopenedPlayers = page(storage, 'players');
  await tick();
  assert.equal(reopenedPlayers.button['aria-pressed'], 'true');
});
test('shared beta.29 preference seeds pages once; other page changes never override their choices', async () => {
  const storage = new Map([['gwent-match-audio', 'false']]),
    players = page(storage, 'players');
  await tick();
  const playerKey = 'gwent-match-audio-players';
  assert.equal(players.button['aria-pressed'], 'false');
  assert.equal(storage.get(playerKey), 'false');
  storage.set(key, 'true');
  players.listeners.storage({ key });
  await tick();
  assert.equal(players.button['aria-pressed'], 'false');
  storage.set(playerKey, 'true');
  players.listeners.storage({ key: playerKey });
  await tick();
  assert.equal(players.button['aria-pressed'], 'true');
  players.listeners.pagehide();
  const reopened = page(storage, 'players');
  await tick();
  assert.equal(reopened.button['aria-pressed'], 'true');
});
test('browser autoplay suspension does not overwrite the choice and first interaction resumes audio', async () => {
  const storage = new Map([[key, 'true']]),
    env = page(storage, 'game', { blocked: true });
  await tick();
  assert.equal(env.button['aria-pressed'], 'true');
  assert.equal(storage.get(key), 'true');
  env.allow();
  env.domListeners.pointerdown({ target: { closest: () => null } });
  await tick();
  assert.ok(env.resumes() >= 2);
  assert.equal(env.button['aria-pressed'], 'true');
  await env.button.onclick();
  assert.equal(storage.get(key), 'false');
  env.listeners.pageshow();
  await tick();
  assert.equal(env.button['aria-pressed'], 'false');
});

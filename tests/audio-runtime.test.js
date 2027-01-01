const test = require('node:test'),
  assert = require('node:assert/strict'),
  vm = require('node:vm'),
  fs = require('node:fs'),
  path = require('node:path');
const tick = () => new Promise((resolve) => setImmediate(resolve));
test('real browser queue refreshes a saved voice, plays it after scorch, and round end waits for both', async () => {
  const listeners = new Map(),
    nodes = new Map(),
    storage = new Map(),
    starts = [],
    requests = [];
  let data = { cards: {} };
  for (const id of ['#sound-toggle', '#wizard-audio', '#sound-status', '#sound-volume', '#sound-test'])
    nodes.set(id, {
      value: '65',
      textContent: '',
      setAttribute(name, value) {
        this[name] = value;
      },
    });
  class Context {
    constructor() {
      this.state = 'running';
      this.sampleRate = 48000;
    }
    async resume() {}
    createGain() {
      return { gain: { value: 1 }, connect() {} };
    }
    createBuffer(channels, frames, rate) {
      return { duration: frames / rate, getChannelData: () => new Float32Array(frames) };
    }
    async decodeAudioData(bytes) {
      return { tag: new Uint8Array(bytes)[0] };
    }
    createBufferSource() {
      return {
        connect() {},
        start() {
          if (this.buffer.tag) starts.push(this);
        },
        stop() {
          this.stopped = true;
          this.onended?.();
        },
      };
    }
  }
  const sandbox = {
    console,
    Promise,
    Date,
    Math,
    Map,
    Set,
    Uint8Array,
    Float32Array,
    DataView,
    ArrayBuffer,
    AbortController,
    setTimeout,
    clearTimeout,
    localStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
    AudioContext: Context,
    document: {
      hidden: false,
      body: { dataset: { page: 'game' } },
      querySelector: (id) => nodes.get(id),
      querySelectorAll: (selector) =>
        selector === '[data-match-audio]'
          ? [nodes.get('#sound-toggle'), nodes.get('#wizard-audio')]
          : [nodes.get('#sound-status')],
      addEventListener() {},
    },
    addEventListener: (name, fn) => listeners.set(name, fn),
    GwentRules: require('../game/rules'),
    fetch: async (url) => {
      requests.push(url);
      if (url === '/data/card-sounds.json') return { ok: true, json: async () => data };
      const tag = url.includes('media/') ? 2 : url.includes('round%20complete') ? 3 : 1;
      return { ok: true, arrayBuffer: async () => Uint8Array.of(tag).buffer };
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../web/shared/card-audio.js'), 'utf8'), sandbox);
  await tick();
  listeners.get('gwent-game-state')({
    detail: { gameId: 'test', round: 1, cards: [], cameraSlots: {}, soundEvents: [] },
  });
  assert.equal(nodes.get('#sound-toggle')['aria-pressed'], 'true');
  await nodes.get('#wizard-audio').onclick();
  assert.equal(nodes.get('#sound-toggle')['aria-pressed'], 'false');
  await nodes.get('#wizard-audio').onclick();
  assert.equal(nodes.get('#sound-toggle')['aria-pressed'], 'true');
  assert.equal(storage.get('gwent-match-audio-game'), 'true');
  data = { englishCards: { dragon: { custom: true, files: ['media/voice.wav'] } } };
  listeners.get('gwent-registry-updated')();
  await sandbox.GwentAudio.preview({
    id: 'dragon',
    name: 'Villentretenmerth',
    row: 'melee',
    abilities: ['scorch'],
  });
  await tick();
  assert.deepEqual(
    starts.map((s) => s.buffer.tag),
    [1],
  );
  assert.ok(
    requests.some((url) => url.includes('media/voice.wav')),
    'Voice must prefetch during effect',
  );
  listeners.get('gwent-game-state')({
    detail: {
      gameId: 'test',
      round: 1,
      cards: [],
      cameraSlots: {},
      soundEvents: [{ id: 'round1', at: Date.now(), kind: 'round' }],
    },
  });
  assert.ok(!starts[0].stopped, 'Round must not interrupt ability');
  starts[0].onended();
  await tick();
  assert.deepEqual(
    starts.map((s) => s.buffer.tag),
    [1, 2],
  );
  starts[1].onended();
  await tick();
  assert.deepEqual(
    starts.map((s) => s.buffer.tag),
    [1, 2, 3],
  );
  starts[2].onended();
  await tick();
  await nodes.get('#sound-toggle').onclick();
  assert.equal(nodes.get('#wizard-audio')['aria-pressed'], 'false');
  assert.equal(storage.get('gwent-match-audio-game'), 'false');
});

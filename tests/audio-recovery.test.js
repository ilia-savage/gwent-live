const test = require('node:test'),
  assert = require('node:assert/strict'),
  vm = require('node:vm'),
  fs = require('node:fs');
const M = require('../game/game-model'),
  tick = () => new Promise((resolve) => setImmediate(resolve));
test('missing onended and a test preview cannot permanently block real camera sounds', async () => {
  const nodes = new Map(),
    listeners = new Map(),
    starts = [],
    timers = new Map();
  let serial = 0;
  for (const id of ['#sound-toggle', '#sound-status', '#sound-volume', '#sound-test'])
    nodes.set(id, { value: '65', textContent: '', setAttribute() {} });
  class Context {
    constructor() {
      this.state = 'running';
      this.sampleRate = 48000;
    }
    async resume() {
      this.state = 'running';
    }
    createGain() {
      return { gain: { value: 1 }, connect() {} };
    }
    createBuffer() {
      return {};
    }
    async decodeAudioData() {
      return { tag: true, duration: 1 };
    }
    createBufferSource() {
      return {
        connect() {},
        start() {
          if (this.buffer.tag) starts.push(this);
        },
        stop() {
          /* Deliberately lose onended, as an interrupted device can. */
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
    setTimeout: (fn, ms) => {
      const id = ++serial;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    localStorage: {
      getItem() {
        return null;
      },
      setItem() {},
    },
    AudioContext: Context,
    document: {
      hidden: false,
      querySelector: (id) => nodes.get(id),
      querySelectorAll: (selector) => [
        nodes.get(selector === '[data-match-audio]' ? '#sound-toggle' : '#sound-status'),
      ],
      addEventListener() {},
    },
    addEventListener: (name, fn) => listeners.set(name, fn),
    GwentRules: require('../game/rules'),
    fetch: async (url) =>
      url === '/data/card-sounds.json'
        ? { ok: true, json: async () => ({ cards: {} }) }
        : { ok: true, arrayBuffer: async () => Uint8Array.of(1).buffer },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('web/shared/card-audio.js', 'utf8'), sandbox);
  await tick();
  let state = M.blank();
  sandbox.GwentAudio.observeState(state);
  await sandbox.GwentAudio.preview({ name: 'Test', row: 'melee' });
  await tick();
  assert.equal(starts.length, 1);
  await sandbox.GwentAudio.preview({ name: 'Test again', row: 'ranged' });
  await tick();
  assert.equal(starts.length, 2, 'Preview must release the interrupted playback wait itself');
  const unit = M.catalog().find((c) => c.type === 'unit' && c.row === 'siege');
  state = M.reduce(state, {
    type: 'camera',
    updates: [],
    audioObserved: [{ zoneId: 'top-siege', entries: [{ cardId: unit.id }] }],
  });
  listeners.get('gwent-game-state')({ detail: state });
  await tick();
  assert.equal(starts.length, 2, 'New card waits for the active preview');
  const watchdog = [...timers.values()].find((t) => t.ms === 3000);
  assert.ok(watchdog);
  watchdog.fn();
  await tick();
  assert.equal(starts.length, 3, 'Camera event resumes when the lost ended event is recovered');
  starts.at(-1).onended();
  await tick();
  listeners.get('gwent-game-state')({ detail: state });
  await tick();
  assert.equal(starts.length, 3, 'Recovery must not replay the same card');
  await nodes.get('#sound-toggle').onclick();
  await sandbox.GwentAudio.preview({ name: 'Test with muted game', row: 'melee' });
  await tick();
  assert.equal(starts.length, 4, 'Preview remains available when match audio is off');
  starts.at(-1).onended();
  await tick();
  state = M.reduce(state, { type: 'finish-round' });
  sandbox.GwentAudio.observeState(state);
  await tick();
  assert.equal(starts.length, 4, 'Preview must not unmute subsequent match events');
});

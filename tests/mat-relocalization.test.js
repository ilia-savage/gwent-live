const test = require('node:test'),
  assert = require('node:assert/strict'),
  vm = require('node:vm'),
  fs = require('node:fs');
const G = require('../web/camera/geometry'),
  V = require('../web/camera/occupancy');
function setup(fetchImpl, layout = 'classic') {
  const nodes = new Map(),
    listeners = {},
    encodings = [];
  function element(tag = 'div') {
    return {
      value: '',
      dataset: {},
      children: [],
      style: {},
      width: 960,
      height: 1707,
      append(...items) {
        this.children.push(...items);
      },
      replaceChildren(...items) {
        this.children = items;
        if (tag === 'select') this.value = items[0]?.value || '';
      },
      setAttribute() {},
      removeAttribute() {},
      scrollIntoView() {},
      getContext() {
        return { drawImage() {} };
      },
      toBlob(callback) {
        encodings.push([this.width, this.height]);
        callback({});
      },
    };
  }
  const panels = Array.from({ length: 3 }, () => ({
    open: false,
    listeners: {},
    addEventListener(type, fn) {
      this.listeners[type] = fn;
    },
    summary: {
      focus() {
        this.focused = true;
      },
    },
    querySelector(selector) {
      return selector === 'summary' ? this.summary : {};
    },
  }));
  const closeButtons = panels.map((panel) => ({ closest: () => panel }));
  const document = {
    getElementById(id) {
      if (!nodes.has(id)) nodes.set(id, element(id === 'zone-select' ? 'select' : 'div'));
      return nodes.get(id);
    },
    createElement: element,
    querySelector: () => element(),
    querySelectorAll: (selector) =>
      selector === '[data-close-details]'
        ? closeButtons
        : selector === '[data-setup-panel],.zone-precision,.setup-focus-instructions'
          ? panels
          : selector.startsWith('details[open]')
            ? panels.filter((panel) => panel.open)
            : [],
  };
  let context = {
    document,
    Blob,
    ArrayBuffer,
    GwentGeometry: G,
    GwentOccupancy: V,
    performance: { now: () => 10000 },
    AbortSignal,
    AbortController,
    clearTimeout,
    console,
    fetch: fetchImpl,
    FileReader: class {
      readAsDataURL() {
        this.result = 'data:image/jpeg;base64,AA==';
        this.onload();
      }
    },
    CustomEvent: class {
      constructor(type, options) {
        this.type = type;
        this.detail = options.detail;
      }
    },
    addEventListener: (type, fn) => (listeners[type] = fn),
    dispatchEvent() {},
    URL: { revokeObjectURL() {} },
    setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
  };
  context.window = context;
  const source = fs
    .readFileSync('web/camera/calibration.js', 'utf8')
    .replace(
      /\}\)\(\);\s*$/,
      `globalThis.testMat={requestTracking,orientSetup,save,load,flushDraft:()=>zoneDraftSave,clearSource(){photo=null;stream=null;},completeBaseline(){baseline={arrayBuffer:async()=>new ArrayBuffer(8)};needsCalibration=false;setupInProgress=false;},draft(){baseline=null;needsCalibration=true;setupInProgress=true;},lock(){guard.lock();needsCalibration=true;},configure(){$('vision-align').checked=true;setupInProgress=false;needsCalibration=false;trackingReference='baseline';referenceGeneration=9;baseline='saved PNG';photo={naturalWidth:960,naturalHeight:1707};guard.arm();},configureSetup(){setupInProgress=true;baseline=null;photo={naturalWidth:960,naturalHeight:600};raw.width=960;raw.height=600;setStep('corners');orientationConfirmed=false;},moveCorner(){corners[0].x+=.01;},snapshot(){return {zones:zones.map(z=>({...z})),corners:activeCorners(),orientationValid:orientationValid(),revision:referenceGeneration,baseline,pose:visionPose,state:window.GwentTracking?.state,step:setupStep,locked:guard.locked,guardState:guard.state};},setStep,invalidate(){calibrationEpoch++;}};function draw(){};function refineZones(){};function showBaseline(){return Promise.resolve(true);};})();`,
    );
  for (const file of ['field-layouts.js', 'preferences.js', 'vision-client.js'])
    vm.runInNewContext(fs.readFileSync(require('../web/assets.json')[file], 'utf8'), context);
  context.GwentLayoutPicker = {
    attach(select, id) {
      const selectLayout = (value) => {
        select.value = value;
      };
      selectLayout(id);
      return { selectLayout };
    },
  };
  context.GwentPreferences.set('field-layout', layout);
  vm.runInNewContext(source, context);
  context.testMat.configure();
  return { api: context.testMat, encodings, nodes, context, listeners, panels, closeButtons };
}
const pose = [
  { x: 0.18, y: 0.08 },
  { x: 0.87, y: 0.1 },
  { x: 0.85, y: 0.92 },
  { x: 0.16, y: 0.9 },
];
test('four-corner editing remains reachable from a restored ready profile', () => {
  const env = setup(async () => {});
  env.api.setStep('ready');
  env.nodes.get('setup-corners').onclick();
  const state = env.api.snapshot();
  assert.equal(state.step, 'corners');
  assert.equal(state.baseline, null);
  assert.equal(state.state, 'setup');
});
test('wizard next does not wait for Safari audio permission to resolve', async () => {
  const env = setup(async () => {});
  env.context.AudioContext = class {
    resume() {
      return new Promise(() => {});
    }
  };
  env.api.setStep('camera');
  await env.nodes.get('setup-next').onclick();
  assert.equal(env.api.snapshot().step, 'corners');
});
test('projective relocalization updates camera pose without changing baseline or card coordinate revision', async () => {
  const env = setup(async () => ({
    ok: true,
    json: async () => ({ reliable: true, state: 'found', visible: 1, corners: pose }),
  }));
  await env.api.requestTracking(10000);
  const value = env.api.snapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(value.corners)), pose);
  assert.equal(value.revision, 9);
  assert.equal(value.baseline, 'saved PNG');
  assert.equal(value.state, 'checking');
  assert.deepEqual(env.encodings, [[540, 960]]);
});
test('network failure and uncertain vision preserve saved calibration', async () => {
  for (const response of [
    async () => {
      throw new Error('offline');
    },
    async () => ({ ok: true, json: async () => ({ reliable: false, state: 'uncertain' }) }),
  ]) {
    const env = setup(response);
    await env.api.requestTracking(10000);
    assert.equal(env.api.snapshot().baseline, 'saved PNG');
    assert.equal(env.api.snapshot().revision, 9);
  }
});
test('late tracking response cannot apply to a restarted calibration', async () => {
  let resolve;
  const env = setup(() => new Promise((r) => (resolve = r)));
  const pending = env.api.requestTracking(10000);
  await new Promise((r) => setImmediate(r));
  env.api.invalidate();
  resolve({ ok: true, json: async () => ({ reliable: true, state: 'found', visible: 1, corners: pose }) });
  await pending;
  assert.equal(env.api.snapshot().pose, null);
  assert.notDeepEqual(JSON.parse(JSON.stringify(env.api.snapshot().corners)), pose);
});

test('initial wizard automatically adopts canonical corners before showing zones', async () => {
  const env = setup(async () => ({
    ok: true,
    json: async () => ({ reliable: true, markers: 6, corners: pose }),
  }));
  env.api.configureSetup();
  await env.nodes.get('setup-next').onclick();
  const state = env.api.snapshot();
  assert.equal(state.step, 'zones');
  assert.equal(state.orientationValid, true);
  assert.deepEqual(JSON.parse(JSON.stringify(state.corners)), pose);
  assert.deepEqual(env.encodings, [[960, 600]]);
});
test('English retail setup requests the correct layout and confirms reliable orientation', async () => {
  const env = setup(async (url, options) => {
    assert.equal(url, '/api/vision/calibrate');
    assert.equal(JSON.parse(options.body).layout, 'retail-2025');
    return { ok: true, json: async () => ({ reliable: true, corners: pose }) };
  }, 'retail-2025');
  env.api.configureSetup();
  await env.nodes.get('setup-next').onclick();
  const state = env.api.snapshot();
  assert.equal(state.step, 'zones');
  assert.equal(state.orientationValid, true);
  assert.equal(env.nodes.get('orientation-auto').hidden, false);
  assert.match(env.nodes.get('orientation-status').textContent, /Shared weather on the left/);
});
test('uncertain initial orientation requires manual confirmation, never changes ready game', async () => {
  let requests = 0;
  const env = setup(async () => {
    requests++;
    return { ok: true, json: async () => ({ reliable: false }) };
  });
  assert.equal(await env.api.orientSetup(), false);
  assert.equal(requests, 0);
  env.api.configureSetup();
  await env.nodes.get('setup-next').onclick();
  assert.equal(env.api.snapshot().step, 'zones');
  assert.equal(env.api.snapshot().orientationValid, false);
  await env.nodes.get('setup-next').onclick();
  assert.equal(env.api.snapshot().step, 'zones');
  env.nodes.get('orientation-right').onclick();
  env.nodes.get('orientation-confirm').onclick();
  assert.equal(env.api.snapshot().orientationValid, true);
  env.api.moveCorner();
  assert.equal(env.api.snapshot().orientationValid, false);
});
test('initial orientation response is discarded if corners changed during upload', async () => {
  let resolve;
  const env = setup(() => new Promise((r) => (resolve = r)));
  env.api.configureSetup();
  const pending = env.api.orientSetup();
  await new Promise((r) => setImmediate(r));
  env.api.moveCorner();
  resolve({ ok: true, json: async () => ({ reliable: true, corners: pose, markers: 6 }) });
  assert.equal(await pending, false);
  assert.equal(env.api.snapshot().orientationValid, false);
});

test('auto orientation stays discoverable on paired and manual layouts with honest fallback advice', async () => {
  for (const layout of ['nlg-paired', 'manual']) {
    let requests = 0;
    const env = setup(async () => {
      requests++;
    }, layout);
    env.api.configureSetup();
    env.api.setStep('zones');
    assert.equal(env.nodes.get('orientation-auto').hidden, false);
    await env.nodes.get('orientation-auto').onclick();
    assert.equal(requests, 0);
    assert.equal(env.nodes.get('orientation-notice').hidden, false);
    assert.match(env.nodes.get('orientation-status').textContent, /Auto orientation is not available/);
    assert.equal(env.api.snapshot().orientationValid, false);
  }
});

test('missing camera and missing empty-board confirmation produce visible actionable notifications', async () => {
  const env = setup(async () => {});
  env.api.clearSource();
  env.api.setStep('camera');
  await env.nodes.get('setup-next').onclick();
  assert.equal(env.nodes.get('orientation-notice').hidden, false);
  assert.equal(env.nodes.get('orientation-notice').dataset.tone, 'error');
  assert.match(env.nodes.get('orientation-status').textContent, /Connect the camera/);
  env.api.configureSetup();
  env.api.setStep('baseline');
  env.context.document.getElementById('empty-confirm').checked = false;
  await env.nodes.get('setup-next').onclick();
  assert.equal(env.nodes.get('orientation-notice').hidden, false);
  assert.match(env.nodes.get('orientation-status').textContent, /confirm that you removed the cards/);
  assert.equal(env.api.snapshot().step, 'baseline');
});

test('camera notifications follow the current working surface without altering calibration', () => {
  const env = setup(async () => {});
  env.api.configureSetup();
  const before = env.api.snapshot();
  env.api.setStep('zones');
  assert.equal(env.nodes.get('setup-notice-host').children.at(-1), env.nodes.get('orientation-notice'));
  env.api.setStep('ready');
  assert.equal(env.nodes.get('recognition-notice-host').children.at(-1), env.nodes.get('orientation-notice'));
  env.api.setStep('zones');
  assert.deepEqual(env.api.snapshot().corners, before.corners);
});

test('opening help or precise controls clears the transient notice and closes other panels', async () => {
  const env = setup(async () => {});
  env.api.clearSource();
  env.api.setStep('camera');
  await env.nodes.get('setup-next').onclick();
  assert.equal(env.nodes.get('orientation-notice').hidden, false);
  env.panels[0].open = true;
  env.panels[0].listeners.toggle();
  assert.equal(env.nodes.get('orientation-notice').hidden, true);
  env.panels[1].open = true;
  env.panels[1].listeners.toggle();
  assert.equal(env.panels[0].open, false);
  assert.equal(env.panels[1].open, true);
});

test('long notices allow reading in focus and errors never expire on a timer', async () => {
  const env = setup(async () => {}, 'nlg-paired'),
    timers = new Map();
  let serial = 0;
  env.context.setTimeout = (fn, delay) => {
    timers.set(++serial, { fn, delay });
    return serial;
  };
  env.context.clearTimeout = (id) => timers.delete(id);
  env.api.configureSetup();
  env.api.setStep('zones');
  await env.nodes.get('orientation-auto').onclick();
  assert.equal(timers.size, 1);
  assert.ok([...timers.values()][0].delay > 7000);
  env.nodes.get('orientation-notice').onfocusin();
  assert.equal(timers.size, 0);
  env.nodes.get('orientation-notice').onfocusout();
  assert.equal(timers.size, 1);
  env.api.clearSource();
  await env.nodes.get('setup-next').onclick();
  assert.equal(timers.size, 0);
  assert.equal(env.nodes.get('orientation-notice').dataset.tone, 'error');
  env.nodes.get('orientation-dismiss').onclick();
  assert.equal(env.nodes.get('orientation-notice').hidden, true);
});

test('orientation confirmation belongs to Zones and feedback resets after rotation', () => {
  const env = setup(async () => {});
  let expire;
  env.context.setTimeout = (callback) => {
    expire = callback;
    return 1;
  };
  env.context.clearTimeout = () => {};
  env.api.configureSetup();
  const button = env.nodes.get('orientation-confirm'),
    notice = env.nodes.get('orientation-notice');
  assert.equal(button.hidden, true);
  button.onclick();
  assert.equal(env.api.snapshot().orientationValid, false);
  env.api.setStep('zones');
  assert.equal(button.hidden, false);
  button.onclick();
  assert.equal(env.api.snapshot().orientationValid, true);
  assert.equal(button.dataset.confirmed, 'true');
  assert.match(button.textContent, /Orientation confirmed/);
  assert.equal(notice.hidden, false);
  assert.equal(notice.dataset.tone, 'success');
  env.nodes.get('orientation-dismiss').onclick();
  assert.equal(notice.hidden, true);
  env.nodes.get('orientation-right').onclick();
  assert.equal(env.api.snapshot().orientationValid, false);
  assert.equal(button.dataset.confirmed, 'false');
  assert.equal(notice.hidden, false);
  expire();
  assert.equal(notice.hidden, true);
  env.api.setStep('baseline');
  assert.equal(button.hidden, true);
  assert.equal(notice.hidden, true);
});

function calibrationStorage(env, records = new Map()) {
  const database = {
    close() {},
    transaction() {
      const tx = {
        objectStore() {
          return {
            get(key) {
              const req = { readyState: 'pending' };
              queueMicrotask(() => {
                req.result = structuredClone(records.get(key));
                req.readyState = 'done';
                req.onsuccess?.();
              });
              return req;
            },
            put(value, key) {
              records.set(key, structuredClone(value));
              setImmediate(() => tx.oncomplete?.());
              return {};
            },
          };
        },
      };
      return tx;
    },
  };
  env.context.indexedDB = {
    open() {
      const req = { result: database };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };
  // Popup timing is tested separately; do not leave timers alive in storage tests.
  env.context.setTimeout = () => 1;
  env.context.clearTimeout = () => {};
  return records;
}

test('last completed board survives a draft and explicit restore rechecks a locked board', async () => {
  const env = setup(async () => {}),
    records = calibrationStorage(env),
    key = 'mat';
  env.api.completeBaseline();
  await env.api.save();
  const original = structuredClone(records.get(key + ':last-good'));
  assert.ok(original.baseline instanceof ArrayBuffer);
  env.api.draft();
  env.api.moveCorner();
  await env.api.save();
  assert.equal(records.get(key).baseline, null);
  assert.deepEqual(records.get(key + ':last-good'), original);
  env.api.lock();
  await env.api.load(true);
  assert.equal(env.api.snapshot().locked, true);
  await env.api.load();
  const state = env.api.snapshot();
  assert.deepEqual(JSON.parse(JSON.stringify(state.corners)), original.corners);
  assert.equal(state.step, 'ready');
  assert.equal(state.locked, false);
  assert.equal(state.guardState, 'checking');
  assert.equal(records.get(key).needsCalibration, false);
  assert.equal(records.get(key).baseline.byteLength, 8);
});

test('legacy completed setup can be loaded and seeds the separate last-good snapshot', async () => {
  const env = setup(async () => {}),
    records = calibrationStorage(env),
    key = 'mat';
  env.api.completeBaseline();
  await env.api.save();
  records.delete(key + ':last-good');
  await env.api.load();
  assert.equal(env.api.snapshot().step, 'ready');
  assert.equal(env.nodes.get('calibration-status').textContent, '');
  assert.equal(env.nodes.get('vision-status').textContent, '');
  assert.notEqual(env.nodes.get('orientation-notice').dataset.tone, 'success');
  assert.ok(records.get(key + ':last-good').baseline);
});

test('restore does not use another layout or replace a draft when no completed setup exists', async () => {
  const env = setup(async () => {}),
    records = calibrationStorage(env);
  env.api.completeBaseline();
  await env.api.save();
  records.set('mat:other:last-good', records.get('mat:last-good'));
  records.delete('mat:last-good');
  records.delete('mat');
  env.api.configureSetup();
  await env.api.load();
  assert.equal(env.api.snapshot().step, 'corners');
  assert.equal(env.nodes.get('orientation-notice').dataset.tone, 'error');
});

test('camera connection waits for Next during setup and retains a restored ready setup', async () => {
  for (const restored of [false, true]) {
    const env = setup(async () => {}),
      video = env.nodes.get('calibration-video');
    env.context.navigator = {
      mediaDevices: { getUserMedia: async () => ({ getTracks: () => [] }), enumerateDevices: async () => [] },
    };
    env.context.Option = class {
      constructor(text, value) {
        this.text = text;
        this.value = value;
      }
    };
    env.context.cancelAnimationFrame = () => {};
    env.context.requestAnimationFrame = () => 1;
    video.play = async () => {};
    video.readyState = 4;
    video.videoWidth = 1920;
    video.videoHeight = 1080;
    if (restored) {
      env.api.completeBaseline();
      env.api.setStep('ready');
    } else {
      env.api.draft();
      env.api.setStep('camera');
    }
    await env.nodes.get('camera-start').onclick();
    assert.equal(video.srcObject !== null, true);
    assert.equal(env.api.snapshot().step, restored ? 'ready' : 'camera');
    if (restored) assert.ok(env.api.snapshot().baseline);
    else {
      await env.nodes.get('setup-next').onclick();
      assert.equal(env.api.snapshot().step, 'corners');
    }
  }
});

function cameraSwitchEnv(getUserMedia) {
  const env = setup(async () => {}),
    video = env.nodes.get('calibration-video');
  env.context.navigator = {
    mediaDevices: {
      getUserMedia,
      enumerateDevices: async () => [
        { kind: 'videoinput', deviceId: 'camera-a', label: 'A' },
        { kind: 'videoinput', deviceId: 'camera-b', label: 'B' },
      ],
    },
  };
  env.context.Option = class {
    constructor(text, value) {
      this.text = text;
      this.value = value;
    }
  };
  env.context.cancelAnimationFrame = () => {};
  env.context.requestAnimationFrame = () => 1;
  video.play = async () => {};
  video.readyState = 4;
  video.videoWidth = 1920;
  video.videoHeight = 1080;
  env.api.completeBaseline();
  env.api.setStep('ready');
  return { ...env, video, selector: env.nodes.get('camera-device') };
}
function fakeCamera() {
  return {
    stopped: 0,
    getTracks() {
      return [{ stop: () => this.stopped++ }];
    },
  };
}

test('changing an active camera switches devices, releases old tracks and retains the saved board', async () => {
  const streams = [],
    constraints = [];
  const env = cameraSwitchEnv(async (options) => {
    constraints.push(options);
    const stream = fakeCamera();
    streams.push(stream);
    return stream;
  });
  env.selector.value = 'camera-a';
  await env.selector.onchange();
  assert.equal(streams.length, 0, 'Selection while disconnected must not start the camera');
  await env.nodes.get('camera-start').onclick();
  env.selector.value = 'camera-b';
  await env.selector.onchange();
  assert.equal(streams[0].stopped, 1);
  assert.equal(env.video.srcObject, streams[1]);
  assert.equal(constraints[1].video.deviceId.exact, 'camera-b');
  assert.equal(env.api.snapshot().step, 'ready');
  assert.ok(env.api.snapshot().baseline);
  assert.equal(env.api.snapshot().pose, null);
  assert.notEqual(env.api.snapshot().state, 'ready');
  await env.nodes.get('camera-stop').onclick();
  assert.equal(streams[1].stopped, 1);
});

test('rapid camera selection keeps only the latest stream and disconnect cancels pending access', async () => {
  const pending = [];
  const env = cameraSwitchEnv(() => new Promise((resolve) => pending.push(resolve)));
  const first = env.nodes.get('camera-start').onclick();
  env.selector.value = 'camera-b';
  const second = env.selector.onchange();
  const newer = fakeCamera();
  pending[1](newer);
  await second;
  const older = fakeCamera();
  pending[0](older);
  await first;
  assert.equal(env.video.srcObject, newer);
  assert.equal(older.stopped, 1);
  assert.equal(newer.stopped, 0);
  env.selector.value = 'camera-a';
  const third = env.selector.onchange();
  env.nodes.get('camera-stop').onclick();
  const cancelled = fakeCamera();
  pending[2](cancelled);
  await third;
  assert.equal(cancelled.stopped, 1);
  assert.equal(newer.stopped, 1);
  assert.equal(env.video.srcObject, null);
});

test('failed camera switch preserves setup and reports permission failure without leaving the old stream running', async () => {
  let requests = 0;
  const first = fakeCamera();
  const env = cameraSwitchEnv(async () => {
    if (!requests++) return first;
    throw Object.assign(new Error('blocked'), { name: 'NotAllowedError' });
  });
  await env.nodes.get('camera-start').onclick();
  env.selector.value = 'camera-b';
  await env.selector.onchange();
  assert.equal(first.stopped, 1);
  assert.equal(env.video.srcObject, null);
  assert.ok(env.api.snapshot().baseline);
  assert.match(env.nodes.get('calibration-status').textContent, /allow camera access/);
});

test('saving zones needs explicit review even after automatic orientation and shows a popup when missing', async () => {
  const env = setup(async () => ({
    ok: true,
    json: async () => ({ reliable: true, markers: 6, corners: pose }),
  }));
  calibrationStorage(env);
  env.api.configureSetup();
  await env.nodes.get('setup-next').onclick();
  assert.equal(env.api.snapshot().step, 'zones');
  assert.equal(env.api.snapshot().orientationValid, true);
  assert.equal(env.nodes.get('orientation-confirm').dataset.confirmed, 'false');
  await env.nodes.get('setup-next').onclick();
  assert.equal(env.api.snapshot().step, 'zones');
  assert.equal(env.nodes.get('orientation-notice').hidden, false);
  assert.equal(env.nodes.get('orientation-notice').dataset.tone, 'error');
  assert.match(env.nodes.get('orientation-status').textContent, /press Orientation is correct/);
  env.nodes.get('orientation-confirm').onclick();
  await env.nodes.get('setup-next').onclick();
  assert.equal(env.api.snapshot().step, 'baseline');
});

test('fullscreen setup can be minimized and resumed without resetting its current step or corners', () => {
  const env = setup(async () => {});
  env.api.configureSetup();
  const before = JSON.stringify(env.api.snapshot().corners);
  env.nodes.get('setup-focus-toggle').onclick();
  assert.match(env.nodes.get('setup-focus-label').textContent, /Full-screen setup/);
  assert.equal(env.api.snapshot().step, 'corners');
  assert.equal(JSON.stringify(env.api.snapshot().corners), before);
  env.nodes.get('setup-focus-toggle').onclick();
  assert.equal(env.api.snapshot().step, 'corners');
});

test('setup panel close and Escape restore focus without changing corners or step', () => {
  const env = setup(async () => {});
  env.api.configureSetup();
  const before = env.api.snapshot();
  env.panels[0].open = true;
  env.closeButtons[0].onclick();
  assert.equal(env.panels[0].open, false);
  assert.equal(env.panels[0].summary.focused, true);
  env.panels[1].open = true;
  let prevented = false;
  env.listeners.keydown({
    key: 'Escape',
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(env.panels[1].open, false);
  assert.equal(prevented, true);
  assert.deepEqual(env.api.snapshot(), before);
  env.panels[2].open = true;
  env.api.setStep('zones');
  assert.equal(env.panels[2].open, false);
});

test('empty-board countdown renders each number and clears when capture is cancelled', async () => {
  const env = setup(async () => {}),
    ticks = [];
  env.api.configureSetup();
  env.api.setStep('baseline');
  env.context.document.getElementById('empty-confirm').checked = true;
  env.context.setTimeout = (fn, delay) => {
    if (delay === 1000) ticks.push(fn);
    return 1;
  };
  const capture = env.nodes.get('setup-next').onclick();
  assert.equal(env.nodes.get('setup-focus-progress').hidden, false);
  assert.equal(env.nodes.get('setup-countdown-value').textContent, '3');
  ticks.shift()();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(env.nodes.get('setup-countdown-value').textContent, '2');
  ticks.shift()();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(env.nodes.get('setup-countdown-value').textContent, '1');
  env.api.clearSource();
  ticks.shift()();
  await capture;
  assert.equal(env.nodes.get('setup-focus-progress').hidden, true);
  assert.equal(env.nodes.get('setup-next').disabled, false);
  assert.equal(env.api.snapshot().step, 'baseline');
  assert.equal(env.nodes.get('orientation-notice').dataset.tone, 'error');
});

test('manual zone edits autosave independently and survive fresh editor runtimes', async () => {
  const records = new Map(),
    ids = ['manual', 'manual-retail', 'manual-paired'];
  for (const [i, id] of ids.entries()) {
    const env = setup(async () => {}, id);
    calibrationStorage(env, records);
    env.api.configureSetup();
    env.api.setStep('zones');
    const field = env.nodes.get('zone-fields').children[0].children[0];
    field.value = String(31 + i);
    field.onchange();
    await env.api.flushDraft();
    assert.equal(records.get(G.fieldLayout(id).storageKey).zones[0].x, (31 + i) / 100);
    assert.match(env.nodes.get('zone-save-status').textContent, /Saved/);
  }
  for (const [i, id] of ids.entries()) {
    const fresh = setup(async () => {}, id);
    calibrationStorage(fresh, records);
    await fresh.api.load(true);
    assert.equal(fresh.api.snapshot().zones[0].x, (31 + i) / 100);
    assert.equal(fresh.api.snapshot().step, 'camera');
  }
});
test('autosaved zone drafts preserve the last completed template setup', async () => {
  const env = setup(async () => {}, 'manual-retail'),
    records = calibrationStorage(env),
    key = 'mat:manual-retail';
  env.api.completeBaseline();
  await env.api.save();
  const completed = structuredClone(records.get(key + ':last-good'));
  env.api.configureSetup();
  env.api.setStep('zones');
  const field = env.nodes.get('zone-fields').children[0].children[0];
  field.value = '40';
  field.onchange();
  await env.api.flushDraft();
  assert.equal(records.get(key).zones[0].x, 0.4);
  assert.deepEqual(records.get(key + ':last-good'), completed);
  await env.api.load();
  assert.equal(env.api.snapshot().zones[0].x, completed.zones[0].x);
  assert.equal(env.api.snapshot().step, 'ready');
});

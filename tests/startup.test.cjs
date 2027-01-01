const { test } = require('node:test');
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm'),
  path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough, Writable } = require('node:stream');
const { startupProgress } = require('../desktop/startup-progress.cjs');
const flush = () => new Promise((resolve) => setImmediate(resolve));
function setup() {
  const windows = [],
    handlers = new Map(),
    errors = [],
    trace = [],
    external = [],
    requests = [];
  let menu;
  const backend = new EventEmitter();
  backend.stdout = new PassThrough();
  backend.stderr = new PassThrough();
  backend.stdin = new PassThrough();
  backend.exitCode = null;
  backend.kill = () => {
    backend.killed = true;
    backend.exitCode = 1;
    backend.emit('exit', 1);
    backend.emit('close', 1);
  };
  const app = Object.assign(new EventEmitter(), {
    isPackaged: false,
    setName() {},
    setPath() {},
    getPath: () => '.tools/test-startup',
    getLocale: () => 'en',
    commandLine: { getSwitchValue: () => '' },
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve(),
    quit() {
      this.emit('before-quit');
      this.quitCalled = true;
    },
  });
  class BrowserWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.messages = [];
      this.webContents = new EventEmitter();
      this.webContents.mainFrame = {};
      this.webContents.send = (channel, status) => this.messages.push({ channel, status });
      this.webContents.setWindowOpenHandler = (fn) => (this.openHandler = fn);
      windows.push(this);
      trace.push('window');
    }
    setMenu() {}
    setProgressBar(value) {
      this.progress = value;
    }
    isDestroyed() {
      return !!this.destroyed;
    }
    focus() {
      this.focused = true;
    }
    isMinimized() {
      return false;
    }
    async loadFile(file) {
      this.file = file;
    }
    async loadURL(url) {
      this.url = url;
    }
    show() {
      this.visible = true;
      trace.push('show');
    }
    hide() {
      this.visible = false;
    }
    destroy() {
      this.destroyed = true;
      this.emit('closed');
    }
  }
  const electron = {
    app,
    BrowserWindow,
    shell: { openExternal: async (url) => external.push(url) },
    dialog: { showErrorBox: (...args) => errors.push(args) },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn) },
    Menu: {
      setApplicationMenu() {},
      buildFromTemplate: (value) => {
        menu = value;
        return value;
      },
    },
    session: {
      defaultSession: {
        cookies: { set: async () => {} },
        webRequest: { onBeforeRequest() {} },
        setPermissionCheckHandler() {},
        setPermissionRequestHandler() {},
      },
    },
  };
  const context = {
    desktopLocale: require('../desktop/locale.js'),
    __dirname: path.resolve('desktop'),
    process: { env: {}, resourcesPath: '' },
    URL,
    AbortSignal,
    console,
    fetch: async (url, options) => {
      requests.push({ url, options });
      return { ok: true, json: async () => ({ ticket: 't'.repeat(43) }) };
    },
    setTimeout: () => 1,
    clearTimeout() {},
    require(name) {
      if (name === 'electron') return electron;
      if (name === 'node:child_process')
        return {
          spawn() {
            trace.push('spawn');
            return backend;
          },
        };
      if (name === 'node:fs')
        return {
          existsSync: () => true,
          mkdirSync() {},
          createWriteStream: () =>
            new Writable({
              write(_chunk, _encoding, done) {
                done();
              },
            }),
        };
      if (name === 'qrcode') return {};
      if (name === './lan.cjs') return {};
      if (name === './lan-cert.cjs') return {};
      if (name === './startup-progress.cjs') return { startupProgress };
      return require(name.startsWith('./') ? '../desktop/' + name.slice(2) : name);
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../desktop/main.cjs'), 'utf8'), context);
  return { app, backend, windows, handlers, errors, trace, external, requests, menu: () => menu };
}
test('loading window appears before backend work and yields to the ready game', async () => {
  const e = setup();
  await flush();
  const splash = e.windows[0];
  assert.equal(splash.visible, true);
  assert.ok(e.trace.indexOf('show') < e.trace.indexOf('spawn'));
  assert.equal(splash.options.webPreferences.sandbox, true);
  assert.equal(splash.options.webPreferences.contextIsolation, true);
  const event = { sender: splash.webContents, senderFrame: splash.webContents.mainFrame };
  assert.equal(e.handlers.get('gwent:startup-status')(event).value, 8);
  assert.throws(() => e.handlers.get('gwent:startup-status')({ sender: {}, senderFrame: {} }));
  e.backend.stdout.write('GWENT_STARTUP media\nGWENT_STARTUP references\nGWENT_STARTUP storage\n');
  await flush();
  assert.equal(splash.progress, 0.7);
  assert.equal(e.windows.length, 1);
  e.backend.stdout.write('GWENT_READY http://127.0.0.1:4178\n');
  await flush();
  assert.equal(e.windows[1].options.webPreferences.autoplayPolicy, 'no-user-gesture-required');
  assert.equal(
    e.windows[1].options.webPreferences.partition,
    undefined,
    'Game pages retain the persistent default session',
  );
  const game = e.windows[1];
  assert.equal(game.url, 'http://127.0.0.1:4178/index.html');
  assert.ok(!splash.destroyed);
  game.emit('ready-to-show');
  assert.equal(game.visible, true);
  assert.equal(splash.destroyed, true);
  assert.equal(splash.progress, 1);
  assert.equal(e.errors.length, 0);
});
test('closing startup cancels backend initialization without displaying a startup error', async () => {
  const e = setup();
  await flush();
  e.windows[0].emit('close');
  await flush();
  assert.equal(e.app.quitCalled, true);
  assert.equal(e.backend.killed, true);
  assert.equal(e.errors.length, 0);
  assert.equal(e.windows.length, 1);
});

test('Open in browser obtains a one-use handoff from this instance and opens only its loopback URL', async () => {
  const e = setup();
  await flush();
  e.backend.stdout.write('GWENT_READY http://127.0.0.1:4178\n');
  await flush();
  const item = e.menu()[0].submenu.find((item) => item.label === 'Open in browser');
  assert.ok(item);
  await item.click();
  assert.equal(e.requests[0].url, 'http://127.0.0.1:4178/api/desktop/browser');
  assert.equal(e.requests[0].options.method, 'POST');
  assert.match(e.requests[0].options.headers.Cookie, /^gwent_desktop=/);
  assert.equal(e.external[0], 'http://127.0.0.1:4178/desktop-browser?ticket=' + 't'.repeat(43));
  assert.ok(!e.external[0].includes(e.requests[0].options.headers.Cookie.slice(14)));
});
test('backend startup failure hides loading window and shows the existing error dialog', async () => {
  const e = setup();
  await flush();
  e.backend.emit('error', new Error('missing runtime'));
  await flush();
  assert.equal(e.windows[0].visible, false);
  assert.match(e.errors[0][1], /missing runtime/);
  assert.equal(e.app.quitCalled, true);
});
test('startup renderer ignores stale snapshots and renders localized milestones', () => {
  const nodes = Object.fromEntries(['stage', 'progress', 'subtitle', 'note'].map((id) => [id, {}]));
  let receive;
  const context = {
    desktopLocale: require('../desktop/locale.js'),
    URLSearchParams,
    location: { search: '?lang=ru' },
    document: { documentElement: {}, getElementById: (id) => nodes[id] },
    window: {
      addEventListener() {},
      GwentStartup: {
        subscribe(fn) {
          receive = fn;
          return () => {};
        },
        status: async () => ({ stage: 'launch', value: 8 }),
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../desktop/startup.js'), 'utf8'), context);
  receive({ stage: 'references', value: 70 });
  receive({ stage: 'launch', value: 8 });
  assert.equal(nodes.progress.value, 70);
  assert.equal(nodes.stage.textContent, require('../desktop/locales/ru')['Loading card recognition…']);
  receive({ stage: 'unknown', value: 99 });
  assert.equal(nodes.progress.value, 70);
});

test('second launch restores a minimized startup window', async () => {
  const e = setup();
  await flush();
  const splash = e.windows[0];
  splash.isMinimized = () => true;
  splash.restore = () => (splash.restored = true);
  e.app.emit('second-instance');
  assert.equal(splash.restored, true);
  assert.equal(splash.focused, true);
});

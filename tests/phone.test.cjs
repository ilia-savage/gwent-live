const { test } = require('node:test');
const assert = require('node:assert/strict'),
  vm = require('node:vm'),
  fs = require('node:fs');
function setup() {
  const nodes = new Map();
  const element = () => ({
    dataset: {},
    hidden: false,
    value: '',
    options: [],
    children: [],
    setAttribute(k, v) {
      this[k] = v;
    },
    append(v) {
      this.children.push(v);
    },
    replaceChildren(...v) {
      this.children = v;
      this.options = v;
      if (v.length) this.value = v[0].value;
    },
  });
  const get = (id) => {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  };
  const roles = ['camera', 'players'].map((role) => Object.assign(element(), { dataset: { role } }));
  let state = { origin: null, interfaces: [{ name: 'Wi-Fi', address: '192.168.0.2' }], devices: [] },
    now = 10000;
  const calls = [];
  const context = {
    desktopLocale: require('../desktop/locale.js'),
    URLSearchParams,
    location: { search: '?lang=en' },
    navigator: { language: 'en' },
    Date: class extends Date {
      static now() {
        return now;
      }
    },
    Option: class {
      constructor(name, value) {
        this.name = name;
        this.value = value;
      }
    },
    setInterval() {},
    document: {
      documentElement: {},
      getElementById: get,
      createElement: element,
      querySelectorAll: (s) => (s === '[data-role]' ? roles : []),
    },
    window: {
      gwentPhone: {
        run: async (name, value) => {
          calls.push([name, value]);
          if (name === 'invite') return { url: 'preview', qr: 'data:preview', expires: now + 300000 };
          if (name === 'certificate') return true;
          if (name === 'disable') state.origin = null;
          return state;
        },
      },
    },
  };
  vm.runInNewContext(
    fs.readFileSync(require.resolve('../desktop/phone.js'), 'utf8') + ';globalThis.preview={render,action};',
    context,
  );
  return { get, roles, calls, state, context, api: context.preview, advance: (ms) => (now += ms) };
}
test('phone dialog shows connection and empty devices, selects the invited role and clears it on expiry', async () => {
  const env = setup();
  await Promise.resolve();
  env.state.origin = 'https://192.168.0.2';
  env.api.render(env.state);
  assert.equal(env.get('connection-state').dataset.active, 'true');
  assert.equal(env.get('devices-empty').hidden, false);
  await env.api.action('invite', 'camera');
  assert.equal(env.roles[0]['aria-pressed'], 'true');
  assert.equal(env.roles[1]['aria-pressed'], 'false');
  assert.equal(env.get('invite').hidden, false);
  await env.api.action('invite', 'players');
  assert.equal(env.roles[0]['aria-pressed'], 'false');
  assert.equal(env.roles[1]['aria-pressed'], 'true');
  env.advance(300001);
  env.api.render(env.state);
  assert.equal(env.get('invite').hidden, true);
  assert.equal(env.roles[1]['aria-pressed'], 'false');
});
test('paired device hides the empty state and offers the existing revoke action', async () => {
  const env = setup();
  await Promise.resolve();
  env.state.origin = 'https://192.168.0.2';
  env.state.devices = [{ id: 'device-a', role: 'camera', joined: 10000 }];
  env.api.render(env.state);
  assert.equal(env.get('devices-empty').hidden, true);
  const item = env.get('devices').children[0];
  await item.children[0].onclick();
  assert.deepEqual(env.calls.at(-1), ['revoke', 'device-a']);
  env.state.origin = null;
  env.api.render(env.state);
  assert.equal(env.get('on').hidden, true);
  assert.equal(env.get('connection-state').dataset.active, 'false');
});

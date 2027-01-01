const test = require('node:test'),
  assert = require('node:assert/strict');
const fs = require('node:fs'),
  vm = require('node:vm');
function preferences(language = 'en', saved = {}, extra = {}) {
  const storage = new Map(Object.entries(saved));
  require('../web/cards/catalog-en');
  const context = {
    GwentCatalogView: globalThis.GwentCatalogView,
    GwentFieldLayouts: require('../web/playmats/field-layouts'),
    document: { documentElement: { lang: language } },
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
    },
    ...extra,
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../web/settings/preferences.js'), 'utf8'), context);
  return { prefs: context.GwentPreferences, storage, context };
}
test('fresh English installation selects the English retail layout', () => {
  const { prefs, storage } = preferences('en');
  assert.equal(prefs.get('field-layout'), 'retail-2025');
  assert.equal(storage.has('gwent-field-layout'), false);
});
test('fresh Russian installation selects the Russian unofficial layout', () => {
  assert.equal(preferences('ru').prefs.get('field-layout'), 'classic');
});
test('automatic layout follows language until the player explicitly chooses a layout', () => {
  const { prefs, context } = preferences('en');
  assert.equal(prefs.get('field-layout'), 'retail-2025');
  context.document.documentElement.lang = 'ru';
  assert.equal(prefs.get('field-layout'), 'classic');
  prefs.set('field-layout', 'manual');
  context.document.documentElement.lang = 'en';
  assert.equal(prefs.get('field-layout'), 'manual');
});
for (const language of ['en', 'ru'])
  for (const layout of require('../web/playmats/field-layouts').ids()) {
    test(`${language} preserves saved ${layout} layout`, () => {
      assert.equal(preferences(language, { 'gwent-field-layout': layout }).prefs.get('field-layout'), layout);
    });
  }
test('invalid saved layout uses the language default', () => {
  assert.equal(
    preferences('en', { 'gwent-field-layout': 'removed-layout' }).prefs.get('field-layout'),
    'retail-2025',
  );
});

test('legacy both-deck setting migrates to the current interface language', async () => {
  for (const language of ['en', 'ru']) {
    const { prefs, context } = preferences(language),
      calls = [];
    context.fetch = async (path, options) => {
      calls.push(options);
      return {
        ok: true,
        json: async () => ({ profile: options.method === 'POST' ? JSON.parse(options.body).profile : 'all' }),
      };
    };
    assert.equal(await prefs.referenceProfile(), language);
    assert.equal(calls.length, 2);
    assert.equal(JSON.parse(calls[1].body).profile, language);
  }
});

test('camera settings sync across independent devices and merge patches without sharing local sound volume', async () => {
  const server = {};
  const events = [];
  const fetch = async (path, options = {}) => {
    assert.equal(path, '/api/camera-settings');
    if (options.method === 'POST') {
      const data = JSON.parse(options.body);
      for (const [key, value] of Object.entries(data.settings))
        if (!data.seed || !(key in server)) server[key] = value;
    }
    return { ok: true, json: async () => ({ settings: { ...server }, referenceProfile: 'en' }) };
  };
  const extra = {
    fetch,
    setInterval() {},
    dispatchEvent: (e) => events.push(e.detail),
    CustomEvent: class {
      constructor(type, options) {
        this.detail = options.detail;
      }
    },
  };
  const desktop = preferences('en', { 'gwent-field-layout': 'nlg-paired' }, extra);
  await desktop.prefs.ready;
  const phone = preferences('ru', {}, extra);
  await phone.prefs.ready;
  assert.equal(phone.prefs.get('field-layout'), 'nlg-paired');
  desktop.prefs.set('vision-fps', '30');
  phone.prefs.set('vision-threshold', 42);
  await Promise.all([desktop.prefs.flush(), phone.prefs.flush()]);
  await desktop.prefs.sync();
  await phone.prefs.sync();
  assert.equal(phone.prefs.get('vision-fps'), '30');
  assert.equal(desktop.prefs.get('vision-threshold'), 42);
  phone.prefs.set('tracking-sound', false);
  phone.prefs.set('sound-volume', 10);
  await phone.prefs.flush();
  await desktop.prefs.sync();
  assert.equal(desktop.prefs.get('tracking-sound'), false);
  assert.equal(desktop.prefs.get('sound-volume'), 65);
  assert.equal('sound-volume' in server, false);
  assert.ok(events.some((e) => e.referenceProfile === 'en'));
});
test('failed settings writes retry without overwriting local pending edits with stale server values', async () => {
  let offline = false;
  const server = {};
  const env = preferences(
    'en',
    {},
    {
      setInterval() {},
      fetch: async (path, options = {}) => {
        if (offline) throw new Error('offline');
        if (options.method === 'POST') {
          const data = JSON.parse(options.body);
          Object.assign(server, data.settings);
        }
        return { ok: true, json: async () => ({ settings: { ...server }, referenceProfile: 'en' }) };
      },
    },
  );
  await env.prefs.ready;
  offline = true;
  env.prefs.set('vision-fps', '30');
  await env.prefs.flush();
  assert.equal(env.prefs.get('vision-fps'), '30');
  offline = false;
  await env.prefs.sync();
  await env.prefs.flush();
  assert.equal(server['vision-fps'], '30');
  assert.equal(env.prefs.get('vision-fps'), '30');
});

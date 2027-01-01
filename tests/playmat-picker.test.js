const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const layouts = require('../web/playmats/field-layouts');

// Model the browser's empty selection when an ID has no matching option.
function element() {
  return {
    dataset: {},
    children: [],
    setAttribute() {},
    focus() {},
    remove() {},
    append(...nodes) {
      this.children.push(...nodes);
    },
    prepend(node) {
      this.children.unshift(node);
    },
    replaceChildren(...nodes) {
      this.children = nodes;
    },
    closest() {
      return this;
    },
    after(node) {
      this.preview = node;
    },
    querySelector(selector) {
      return selector === 'svg' ? null : element();
    },
    addEventListener(type, fn) {
      this[type] = fn;
    },
  };
}

function page() {
  const nodes = new Map();
  function get(id) {
    if (!nodes.has(id)) nodes.set(id, element());
    return nodes.get(id);
  }
  const select = get('setup-field-layout');
  Object.defineProperties(select, {
    value: {
      get() {
        return this.selectedOptions[0]?.value ?? '';
      },
      set(id) {
        this.selectedOptions = this.children.filter((option) => option.value === id);
      },
    },
  });
  const mode = { value: 'camera' };
  get('first-setup').querySelectorAll = (selector) =>
    selector.includes('panel') ? [element(), element(), element()] : [mode];
  const values = { 'field-layout': 'nlg-wood', 'play-mode': 'camera', 'camera-device': 'current' };
  const writes = [],
    profiles = [],
    events = {};
  const { promise, resolve } = Promise.withResolvers();
  const context = vm.createContext({
    document: { getElementById: get, createElement: element, createElementNS: element },
    GwentFieldLayouts: layouts,
    GwentLocale: { text: (_, en) => en },
    GwentPreferences: {
      ready: promise,
      get: (key) => values[key],
      set(key, value) {
        if (key === 'field-layout') writes.push(value);
        values[key] = value;
      },
      suggestReferenceProfile: async (profile) => profiles.push(profile),
    },
    addEventListener(type, fn) {
      events[type] = fn;
    },
    fetch: async () => ({ ok: true, json: async () => ({ references: 1, referenceProfile: 'en' }) }),
    location: { href: 'http://localhost/', search: '', assign() {} },
    URL,
    URLSearchParams,
    history: { replaceState() {} },
  });
  for (const file of ['web/playmats/field-layout-picker.js', 'web/settings/setup.js']) {
    vm.runInContext(fs.readFileSync(file, 'utf8'), context);
  }
  context.GwentSetup.attach({ hasMatch: () => true, onComplete() {} });
  const next = get('first-setup-next');
  next.onclick();
  next.onclick();
  return {
    select,
    writes,
    profiles,
    finish: next.onclick,
    sync(id) {
      values['field-layout'] = id;
      events['gwent-preferences']();
      resolve();
    },
  };
}

test('a mounted picker follows legacy mat IDs without losing the shared label', () => {
  const { select, sync } = page();
  for (const id of ['nlg-wood', 'nlg-ciri', 'manual-paired', 'nlg-paired']) {
    sync(id);
    assert.equal(select.value, id);
    assert.equal(select.preview.dataset.layout, id);
    assert.equal(select.children.length, 6);
    const display = id === 'manual-paired' ? id : 'nlg-paired';
    assert.equal(select.selectedOptions[0].textContent, layouts.get(display).name.en);
    assert.equal(layouts.get(select.value).storageKey, 'mat:' + id);
  }
});

test('untouched Finish waits for the shared board before suggesting references', async () => {
  const wizard = page();
  await new Promise(setImmediate);
  const finishing = wizard.finish();
  await new Promise(setImmediate);
  assert.deepEqual(wizard.profiles, []);
  wizard.sync('classic');
  await finishing;
  assert.deepEqual(wizard.profiles, ['ru']);
  assert.deepEqual(wizard.writes, []);
});

test('an explicit manual template survives a competing sync without changing references', async () => {
  const wizard = page();
  wizard.select.value = 'manual-paired';
  wizard.select.change();
  wizard.select.onchange();
  assert.deepEqual(wizard.writes, ['manual-paired']);
  wizard.sync('classic');
  await wizard.finish();
  assert.equal(wizard.select.value, 'manual-paired');
  assert.equal(wizard.writes.at(-1), 'manual-paired');
  assert.deepEqual(wizard.profiles, []);
});

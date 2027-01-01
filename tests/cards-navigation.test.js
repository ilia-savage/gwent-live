const test = require('node:test'),
  assert = require('node:assert/strict'),
  fs = require('node:fs'),
  vm = require('node:vm');
function editor() {
  const nodes = new Map(),
    listeners = {},
    destinations = [],
    requests = [];
  const make = () => ({
    value: '',
    textContent: '',
    hidden: false,
    disabled: false,
    dataset: {},
    children: [],
    classList: { toggle() {} },
    append(...items) {
      this.children.push(...items);
    },
    replaceChildren(...items) {
      this.children = items;
    },
    addEventListener(type, fn) {
      (this.listeners ??= {})[type] = fn;
    },
    focus() {},
    setAttribute() {},
    removeAttribute() {},
    querySelector() {
      return null;
    },
    hasAttribute() {
      return false;
    },
    click() {
      this.clicks = (this.clicks || 0) + 1;
    },
    remove() {},
  });
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, make());
    return nodes.get(id);
  };
  const fields = new Map();
  node('editor').elements = {
    namedItem: (name) => {
      if (!fields.has(name)) fields.set(name, make());
      return fields.get(name);
    },
  };
  let valid = true,
    fail = false,
    uploadCount = 0,
    uploadFailAt = 0,
    interval;
  node('editor').checkValidity = node('editor').reportValidity = () => valid;
  const dialog = node('unsaved-dialog');
  dialog.showModal = () => (dialog.open = true);
  dialog.close = () => {
    dialog.open = false;
  };
  node('factions').options = [];
  const card = {
    id: 'test-card',
    name: 'Test card',
    faction: 'Neutral',
    type: 'unit',
    power: 5,
    row: 'melee',
    description: '',
    images: [],
    references: [],
    voices: [],
    englishVoices: [],
  };
  let doc = { revision: 1, cards: [card], referenceProfile: 'en', index: { state: 'ready', revision: 1 } };
  const urls = class extends URL {
    static createObjectURL() {
      return 'blob:test';
    }
    static revokeObjectURL() {}
  };
  const context = {
    GwentRules: require('../game/rules'),
    FileReader: class {
      readAsDataURL() {
        this.result = 'data:image/png;base64,AA==';
        this.onload();
      }
    },
    document: {
      documentElement: { lang: 'en' },
      body: make(),
      getElementById: node,
      createElement: make,
      createTextNode: (text) => ({ textContent: text }),
      querySelectorAll: () => [],
      addEventListener: (name, fn) => (listeners['doc-' + name] = fn),
    },
    location: {
      href: 'http://test/cards.html',
      origin: 'http://test',
      pathname: '/cards.html',
      search: '',
      assign: (url) => destinations.push(url),
    },
    URL: urls,
    structuredClone,
    setInterval(fn) {
      interval = fn;
    },
    setTimeout() {
      return 1;
    },
    clearTimeout() {},
    crypto: { randomUUID: () => 'test' },
    GwentLocale: {
      text: (s, values = {}) => s.replace(/\{(\w+)\}/g, (_, key) => values[key]),
      language: 'en',
      cardName: (c) => c.name,
      cardDescription: (c) => c.description,
      faction: (v) => v,
      canonicalFaction: (v) => v,
      searchKey: (v) => v.toLowerCase(),
    },
    GwentCatalogView: { filter: (c) => c },
    GwentPacks: {},
    addEventListener: (name, fn) => (listeners[name] = fn),
    fetch: async (path, options) => {
      requests.push(path);
      if (path.includes('/export?')) return { ok: true, blob: async () => new Blob(['zip']) };
      if (path.endsWith('/upload')) {
        uploadCount++;
        return {
          ok: uploadCount !== uploadFailAt,
          json: async () =>
            uploadCount === uploadFailAt
              ? { error: 'Invalid media' }
              : { path: 'media/' + uploadCount + '.png' },
        };
      }
      if (path.endsWith('/reindex')) return { ok: true, json: async () => ({ index: doc.index }) };
      if (path.endsWith('/save')) {
        if (fail) return { ok: false, json: async () => ({ error: 'Revision conflict' }) };
        doc = { ...doc, revision: doc.revision + 1, cards: [JSON.parse(options.body).card] };
      }
      return { ok: true, json: async () => structuredClone(doc) };
    },
  };
  vm.runInNewContext(fs.readFileSync('web/cards/cards.js', 'utf8'), context);
  const ready = () => new Promise((resolve) => setImmediate(resolve));
  function edit() {
    node('editor').elements.namedItem('name').value = 'Edited card';
    node('editor').oninput({ target: node('editor').elements.namedItem('name') });
  }
  function leave(options = {}) {
    let prevented = false;
    const link = {
      href: 'http://test/settings.html',
      target: '',
      hasAttribute: () => false,
      getAttribute: () => null,
      ...options.link,
    };
    const event = {
      button: 0,
      target: { closest: () => link },
      preventDefault() {
        prevented = true;
      },
      ...options.event,
    };
    const pending = listeners['doc-click'](event);
    return { pending, prevented: () => prevented };
  }
  return {
    node,
    ready,
    edit,
    leave,
    listeners,
    destinations,
    requests,
    setValid: (v) => (valid = v),
    setFail: (v) => (fail = v),
    setUploadFailAt: (v) => (uploadFailAt = v),
    poll: () => interval(),
    setRevision: (v) => (doc.revision = v),
    setIndex: (v) => (doc.index = v),
    stored: () => doc.cards[0],
  };
}
test('unsaved navigation can stay or discard; saved navigation does not prompt', async () => {
  const e = editor();
  await e.ready();
  e.edit();
  let move = e.leave();
  assert.equal(move.prevented(), true);
  assert.equal(e.node('unsaved-dialog').open, true);
  e.node('unsaved-stay').onclick();
  await move.pending;
  assert.deepEqual(e.destinations, []);
  move = e.leave();
  e.node('unsaved-discard').onclick();
  await move.pending;
  assert.deepEqual(e.destinations, ['http://test/settings.html']);
  let prevented = false;
  e.listeners.beforeunload({
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, false);
});
test('save and continue waits for persistence before navigating', async () => {
  const e = editor();
  await e.ready();
  e.edit();
  const move = e.leave();
  await e.node('unsaved-save').onclick();
  await move.pending;
  assert.ok(e.requests.includes('/api/cards/save'));
  assert.deepEqual(e.destinations, ['http://test/settings.html']);
  assert.equal(e.node('unsaved-dialog').open, false);
});
test('failed save retains draft and dialog; retry can succeed', async () => {
  const e = editor();
  await e.ready();
  e.edit();
  e.setFail(true);
  const move = e.leave();
  await e.node('unsaved-save').onclick();
  assert.deepEqual(e.destinations, []);
  assert.equal(e.node('unsaved-dialog').open, true);
  assert.equal(e.node('unsaved-error').textContent, 'Revision conflict');
  assert.equal(e.node('unsaved-error').hidden, false);
  e.setFail(false);
  await e.node('unsaved-save').onclick();
  await move.pending;
  assert.equal(e.destinations.length, 1);
});
test('invalid card stays in editor without saving or navigating', async () => {
  const e = editor();
  await e.ready();
  e.edit();
  e.setValid(false);
  const move = e.leave();
  await e.node('unsaved-save').onclick();
  await move.pending;
  assert.deepEqual(e.destinations, []);
  assert.ok(!e.requests.includes('/api/cards/save'));
});
test('new card and switching cards use the same guard; Escape retains edits', async () => {
  const e = editor();
  await e.ready();
  e.edit();
  let pending = e.node('new').onclick();
  e.node('unsaved-dialog').listeners.cancel({ preventDefault() {} });
  await pending;
  assert.equal(e.node('title').textContent, 'Test card');
  pending = e.node('card-list').children[0].onclick();
  e.node('unsaved-stay').onclick();
  await pending;
  let prevented = false;
  e.listeners.beforeunload({
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
});
test('new tabs and current section do not interrupt editing', async () => {
  const e = editor();
  await e.ready();
  e.edit();
  for (const options of [
    { event: { ctrlKey: true } },
    { link: { target: '_blank' } },
    { link: { getAttribute: () => 'page' } },
  ]) {
    const move = e.leave(options);
    await move.pending;
    assert.equal(move.prevented(), false);
    assert.notEqual(e.node('unsaved-dialog').open, true);
  }
});

test('export saved data keeps draft; save and export persists first; cancel exports nothing', async () => {
  const e = editor();
  await e.ready();
  e.node('export-kind').value = 'catalog';
  e.edit();
  let pending = e.node('export-pack').onclick();
  assert.match(e.node('unsaved-description').textContent, /only saved server data/);
  e.node('unsaved-stay').onclick();
  await pending;
  assert.ok(!e.requests.some((p) => p.includes('/export?')));
  pending = e.node('export-pack').onclick();
  e.node('unsaved-discard').onclick();
  await pending;
  assert.equal(e.stored().name, 'Test card');
  let prevented = false;
  e.listeners.beforeunload({
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, true);
  pending = e.node('export-pack').onclick();
  await e.node('unsaved-save').onclick();
  await pending;
  assert.equal(e.stored().nameEn, 'Edited card');
  assert.ok(e.requests.indexOf('/api/cards/save') < e.requests.lastIndexOf('/api/cards/export?kind=catalog'));
});
test('upload errors identify size/format and offer file replacement', async () => {
  const e = editor();
  await e.ready();
  for (const file of [
    { name: 'large.png', size: 12000001 },
    { name: 'wrong.gif', size: 10 },
  ]) {
    await e.node('cover-upload').onchange({ target: { files: [file], value: 'x' } });
    assert.equal(e.node('cards-notice').dataset.tone, 'error');
    assert.match(e.node('cards-notice-message').textContent, new RegExp(file.name));
    await e.node('cards-notice-action').onclick();
    assert.ok(e.node('cover-upload').clicks);
  }
  assert.ok(!e.requests.includes('/api/cards/upload'));
});
test('file count limit is explained without starting an upload', async () => {
  const e = editor();
  await e.ready();
  await e
    .node('reference-upload')
    .onchange({
      target: { files: Array.from({ length: 33 }, () => ({ name: 'a.png', size: 1 })), value: '' },
    });
  assert.match(e.node('cards-notice-message').textContent, /Limit: 32/);
  assert.ok(!e.requests.includes('/api/cards/upload'));
});
test('partially uploaded attachments survive failure and can be saved through the notice', async () => {
  const e = editor();
  await e.ready();
  e.setUploadFailAt(2);
  await e.node('reference-upload').onchange({
    target: {
      files: [
        { name: 'a.png', size: 100 },
        { name: 'b.png', size: 100 },
      ],
      value: '',
    },
  });
  assert.match(e.node('cards-notice-message').textContent, /Uploaded before the error: 1/);
  assert.equal(e.node('cards-notice-action').textContent, 'Save card');
  await e.node('cards-notice-action').onclick();
  assert.deepEqual(e.stored().references, ['media/1.png']);
  assert.equal(e.node('cards-notice').hidden, true);
});
test('conflict is shown once per revision and reload still guards local edits', async () => {
  const e = editor();
  await e.ready();
  e.edit();
  e.setRevision(2);
  await e.poll();
  assert.match(e.node('cards-notice-title').textContent, /Catalog updated/);
  e.node('cards-notice-close').onclick();
  await e.poll();
  assert.equal(e.node('cards-notice').hidden, true);
  e.setRevision(3);
  await e.poll();
  const pending = e.node('cards-notice-action').onclick();
  assert.equal(e.node('unsaved-dialog').open, true);
  e.node('unsaved-stay').onclick();
  await pending;
  assert.equal(e.stored().name, 'Test card');
});
test('index failure can be retried and resolving it clears the notice', async () => {
  const e = editor();
  await e.ready();
  e.setIndex({ state: 'error', revision: 1, error: 'Broken index' });
  await e.poll();
  assert.equal(e.node('cards-notice-action').textContent, 'Rebuild index');
  e.setIndex({ state: 'building', revision: 1 });
  await e.node('cards-notice-action').onclick();
  assert.ok(e.requests.includes('/api/cards/reindex'));
  assert.equal(e.node('cards-notice').hidden, true);
});

test('failed file selection alone does not mark a clean card as edited', async () => {
  const e = editor();
  await e.ready();
  e.node('editor').oninput({ target: { type: 'file' } });
  await e.node('cover-upload').onchange({ target: { files: [{ name: 'wrong.gif', size: 10 }], value: '' } });
  let prevented = false;
  e.listeners.beforeunload({
    preventDefault() {
      prevented = true;
    },
  });
  assert.equal(prevented, false);
});

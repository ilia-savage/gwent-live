const test = require('node:test');
const assert = require('node:assert/strict');

require('../web/cards/catalog.js');
const catalog = globalThis.GwentCatalog;

test('starter English catalog has valid unique unit entries', () => {
  assert.ok(catalog.length >= 30);
  assert.equal(new Set(catalog.map((card) => card.id)).size, catalog.length);
  for (const card of catalog) {
    assert.ok(card.name.length > 0);
    assert.ok(Number.isInteger(card.power) && card.power >= 0);
    assert.ok(['melee', 'ranged', 'siege'].includes(card.row));
    assert.ok(['none', 'hero', 'bond', 'morale', 'spy', 'medic'].includes(card.ability));
  }
});

test('English display data covers every base card and preserves custom names and descriptions', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const cards = require('../data/recognition-registry.json');
  const context = { localStorage: { getItem: () => 'en' } };
  for (const file of ['../web/cards/catalog-en', '../web/shared/locale']) {
    vm.runInNewContext(fs.readFileSync(require.resolve(file), 'utf8'), context);
  }
  assert.equal(context.GwentLocale.language, 'en');
  for (const card of cards) {
    assert.match(context.GwentLocale.cardName(card), /^[^\u0400-\u04ff]+$/);
    if (card.description) assert.match(context.GwentLocale.cardDescription(card), /^[^\u0400-\u04ff]+$/);
  }
  const geralt = cards.find((card) => card.id === 'geralt-of-rivia-neutral');
  assert.equal(context.GwentLocale.cardName(geralt), 'Geralt of Rivia');
  const edited = { ...geralt, _edited: true, name: 'Custom Geralt', description: 'House rule' };
  assert.equal(context.GwentLocale.cardName(edited), edited.name);
  assert.equal(context.GwentLocale.cardDescription(edited), edited.description);
  const coverOnly = { ...geralt, _edited: true, _editedName: false, _editedDescription: false };
  assert.equal(context.GwentLocale.cardName(coverOnly), 'Geralt of Rivia');
  assert.equal(geralt.name, 'Geralt of Rivia');
});

test('deck selection hides edition counterparts without changing registry identities', () => {
  require('../web/cards/catalog-en.js');
  const view = globalThis.GwentCatalogView,
    cards = require('../data/recognition-registry.json');
  const english = view.filter(cards, 'en', 'ru'),
    russian = view.filter(cards, 'ru', 'en');
  assert.equal(english.length, 188);
  assert.ok(english.some((c) => c.id === 'retail-2025-francesca-daisy'));
  assert.ok(!english.some((c) => c.id === 'francesca-findabair-daisy-of-the-valley-scoiatael'));
  assert.ok(russian.some((c) => c.id === 'francesca-findabair-daisy-of-the-valley-scoiatael'));
  assert.ok(russian.every((c) => !c.id.startsWith('retail-2025-')));
  assert.equal(view.visible({ id: 'custom-test' }, 'ru'), true);
  assert.equal(view.visible({ id: 'custom-test' }, 'en'), true);
  assert.equal(view.deck('all', 'ru'), 'ru');
  assert.equal(view.deck('personal', 'en'), 'en');
  assert.equal(cards.length, 203);
  assert.strictEqual(
    english[0],
    cards.find((c) => c.id === english[0].id),
  );
});

test('renaming keeps the card identity and explicit weather effect', () => {
  const model = require('../game/game-model');
  const rules = require('../game/rules');
  const audio = require('../web/shared/card-audio');
  const original = model.catalog().map((card) => ({ ...card }));
  try {
    model.setCatalog([{ ...original[0], name: 'Edited card', _edited: true }]);
    assert.equal(model.catalog()[0].id, original[0].id);
    assert.equal(model.catalog()[0].name, 'Edited card');
  } finally {
    model.setCatalog(original);
  }
  const renamed = { type: 'weather', name: 'Custom rain', weather: ['rain'] };
  assert.deepEqual(rules.weatherFor(renamed), ['rain']);
  assert.deepEqual(audio.filesFor(renamed, {}), ['Sounds/rain-effect.mp3']);
});

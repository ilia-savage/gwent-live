// No npm install is needed. Exercise the same catalogs used by the app.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const rules = require('../game/rules');
const model = require('../game/game-model');
const cards = require('../data/recognition-registry.json');
const layouts = require('../web/playmats/field-layouts');
const assets = require('../web/assets.json');

for (const file of execFileSync('git', ['ls-files', '-z'], {encoding:'utf8'}).split('\0')) {
  if (file.includes('/locales/') || !/\.(?:c?js|py|html|css|webmanifest|json|nsh|ps1)$/.test(file)) continue;
  assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /\p{Script=Cyrillic}/u, 'Move translated content to locales/ in ' + file);
}

for (const file of Object.values(assets)) assert.ok(fs.existsSync(file), file);
require('../web/locales/ru');
require('../web/locales/cards-ru');
const pack = globalThis.GwentTranslations.ru;
const fields = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
for (const [key, translation] of Object.entries(pack.messages)) {
  assert.deepEqual(fields(translation), fields(key), 'Translation placeholders for ' + key);
}
assert.equal(new Set(cards.map(c => c.id)).size, cards.length);
assert.equal(model.catalog().length, cards.length);
for (const card of cards) {
  assert.ok(pack.cards[card.id]?.name, card.id);
  assert.ok(pack.factions[card.faction], card.faction);
  if (card.type === 'weather') {
    assert.ok(card.weather?.length, card.id);
    assert.deepEqual(rules.weatherFor(card), card.weather);
  }
  if (card.scorchRow) assert.equal(rules.scorchRow(card), card.scorchRow);
}
assert.ok(rules.isDecoy({registryId:'decoy-neutral', name:'Custom title'}));
assert.ok(rules.isYoung({registryId:'young-berserker-skellige', name:'Custom title'}));

globalThis.localStorage = {getItem: () => 'ru'};
require('../web/shared/locale');
const ui = globalThis.GwentLocale;
assert.equal(ui.text('Unknown message'), 'Unknown message');
assert.equal(ui.text('Step {step} of 3', {step:2}), pack.messages['Step {step} of 3'].replace('{step}', '2'));
assert.equal(ui.cardName(cards[0]), pack.cards[cards[0].id].name);
assert.equal(ui.cardName({...cards[0], name:'My card', _editedName:true}), 'My card');
for (const faction of Object.keys(pack.factions)) assert.equal(ui.canonicalFaction(ui.faction(faction)), faction);
for (const id of layouts.ids()) {
  const name = layouts.get(id).name;
  assert.ok(name && ui.text(name), id);
}
const desktop = require('../desktop/locale');
assert.equal(desktop('en').t('Connect a phone'), 'Connect a phone');
assert.notEqual(desktop('ru-RU').t('Connect a phone'), 'Connect a phone');
console.log('Checked', cards.length, 'cards and', Object.keys(pack.messages).length, 'interface messages.');

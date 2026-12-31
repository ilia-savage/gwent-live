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
const fields = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
assert.equal(new Set(cards.map(c => c.id)).size, cards.length);
assert.equal(model.catalog().length, cards.length);
for (const card of cards) {
  if (card.type === 'weather') {
    assert.ok(card.weather?.length, card.id);
    assert.deepEqual(rules.weatherFor(card), card.weather);
  }
  if (card.scorchRow) assert.equal(rules.scorchRow(card), card.scorchRow);
}
assert.ok(rules.isDecoy({registryId:'decoy-neutral', name:'Custom title'}));
assert.ok(rules.isYoung({registryId:'young-berserker-skellige', name:'Custom title'}));

const desktop = require('../desktop/locale');
assert.equal(desktop('en').t('Connect a phone'), 'Connect a phone');
require('../web/cards/catalog');
require('../web/cards/catalog-en');
const {deck,artworkCandidate} = globalThis.GwentCatalogView;
const keys = table => Object.keys(table).sort();
const languages = ['ru', 'pl'];
for (const code of languages) {
  require('../web/locales/' + code);
  require('../web/locales/cards-' + code);
  const pack = globalThis.GwentTranslations[code];
  for (const table of ['messages','errors','factions']) {
    assert.deepEqual(keys(pack[table]), keys(globalThis.GwentTranslations.ru[table]));
  }
  for (const card of globalThis.GwentCatalog) assert.ok(pack.cards[card.id]?.name, card.id);
  assert.deepEqual(keys(pack.cards), [...cards,...globalThis.GwentCatalog].map(card => card.id).sort());
  assert.deepEqual(keys(require('../desktop/locales/' + code)), keys(require('../desktop/locales/ru')));
  assert.notEqual(desktop(code + '-' + code.toUpperCase()).t('Connect a phone'), 'Connect a phone');
  for (const card of cards) {
    assert.ok(pack.cards[card.id]?.name, card.id);
    assert.ok(pack.factions[card.faction], card.faction);
    if (code === 'pl' && card.description) assert.ok(pack.cards[card.id].description, card.id);
  }
  delete require.cache[require.resolve('../web/shared/locale')];
  for (const [key, translation] of Object.entries(pack.messages)) {
    assert.deepEqual(fields(translation), fields(key), 'Translation placeholders for ' + key);
  }
  globalThis.localStorage = {getItem: () => code};
  require('../web/shared/locale');
  const ui = globalThis.GwentLocale;
  if (code === 'pl') assert.equal(ui.searchKey(ui.cardName({id:'retail-2025-roach'})), 'plotka');
  assert.equal(ui.text('Unknown message'), 'Unknown message');
  assert.equal(ui.text('Step {step} of 3', {step:2}), pack.messages['Step {step} of 3'].replace('{step}', '2'));
  assert.equal(ui.cardName(cards[0]), pack.cards[cards[0].id].name);
  assert.equal(ui.cardName({...cards[0], name:'My card', _editedName:true}), 'My card');
  for (const faction of Object.keys(pack.factions)) assert.equal(ui.canonicalFaction(ui.faction(faction)), faction);
  for (const id of layouts.ids()) {
    const name = layouts.get(id).name;
    assert.ok(name && ui.text(name), id);
  }
  assert.equal(ui.cardDescription({...cards[0], description:'Custom', _editedDescription:true}), 'Custom');
  console.log('Checked', code, cards.length, 'cards and', keys(pack.messages).length, 'interface messages.');
}
for (const page of ['match/index','match/players','camera/camera','cards/cards','settings/settings']) {
  const html = fs.readFileSync('web/' + page + '.html', 'utf8');
  for (const code of languages) {
    const messages = html.indexOf('./locales/' + code + '.js');
    const labels = html.indexOf('./locales/cards-' + code + '.js');
    assert.ok(messages >= 0 && messages < labels && labels < html.indexOf('./locale.js'), page + ' ' + code);
  }
}
assert.equal(deck('all','pl'), 'en');
assert.equal(deck('ru','pl'), 'ru');
assert.equal(deck('all','ru'), 'ru');
const hit = {cardId:'geralt-of-rivia-neutral'};
assert.equal(artworkCandidate(hit, cards, 'en', 'pl').id, 'retail-2025-geralt');
assert.equal(artworkCandidate(hit, cards, 'ru', 'pl').id, hit.cardId);

// An illustration alone must not take the full-card fast path.
const {CardMemory} = require('../web/camera/recognition');
const memory = new CardMemory();
const observation = {cardId:'retail-2025-geralt', method:'retail-art', confidence:.99,
  inliers:40, polygon:[[0,0],[1,0],[1,1],[0,1]]};
for (let frame=1; frame<=4; frame++) {
  const [track] = memory.update('bottom-melee', [observation]);
  assert.equal(track.confirmed, frame===4);
}
memory.clear();
const normal = {...observation, method:undefined};
assert.equal(memory.update('bottom-melee', [normal])[0].confirmed, false);
assert.equal(memory.update('bottom-melee', [normal])[0].confirmed, true);

// Run against the same catalog and rules as the packaged Node worker.
const assert = require('node:assert/strict');
const model = require('../game/game-model');
const rules = require('../game/rules');
const ids = require('../game/card-ids');
const cards = require('../data/recognition-registry.json');
const { aliases, factions } = require('../data/legacy-ru.json');

assert.doesNotMatch(JSON.stringify(cards), /\p{Script=Cyrillic}/u);
assert.equal(new Set(cards.map(c => c.id)).size, cards.length);
for (const [oldId, id] of Object.entries(aliases)) {
  assert.ok(Object.hasOwn(ids.en, id), id);
  assert.deepEqual(ids.migrate({ [oldId]: { cardId: oldId } }), { [id]: { cardId: id } });
}
for (const [oldFaction, faction] of Object.entries(factions)) {
  assert.equal(ids.faction(oldFaction), faction);
}

for (const card of cards) {
  const translation = ids.ru[card.id];
  assert.ok(translation?.name, card.id);
  const oldCard = { ...card, name: translation.name, description: translation.description };
  if (card.type === 'leader') {
    const state = model.blank();
    state.players.top.leader = oldCard.name;
    state.matchCatalog = [oldCard];
    const migrated = model.normalize(state);
    assert.equal(migrated.players.top.leader, card.name);
    assert.deepEqual(rules.leaderEffect(migrated.matchCatalog[0]), rules.leaderEffect(card));
  }
  if (card.type === 'weather') {
    delete oldCard.weather;
    assert.deepEqual(rules.weatherFor(oldCard), card.weather);
  }
  if (card.scorchRow) {
    delete oldCard.scorchRow;
    assert.equal(rules.scorchRow(oldCard), card.scorchRow);
  }
}

assert.equal(rules.isDecoy({ registryId: 'decoy-neutral', name: 'Custom title' }), true);
assert.equal(rules.isYoung({ registryId: 'young-berserker-skellige', name: 'Custom title' }), true);
assert.equal(ids.migrate({ id: cards[0].id, name: 'Custom title' }).name, 'Custom title');
console.log('Catalog checks passed for', cards.length, 'cards and', Object.keys(aliases).length, 'aliases.');

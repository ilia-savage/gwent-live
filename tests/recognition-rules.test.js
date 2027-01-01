const test = require('node:test'),
  assert = require('node:assert/strict'),
  R = require('../game/rules'),
  V = require('../web/camera/recognition');
const c = (id, power, abilities = [], extra = {}) => ({
  id,
  name: id,
  power,
  abilities,
  player: 'top',
  row: 'melee',
  type: 'unit',
  ...extra,
});
test('two morale sources stack, heroes emit their ability but remain immune', () => {
  const a = c('a', 5),
    b = c('b', 2, ['morale']),
    h = c('h', 10, ['morale'], { hero: true });
  assert.equal(R.scoreCard(a, [a, b, h], {}), 7);
  assert.equal(R.scoreCard(b, [a, b, h], {}), 3);
  assert.equal(R.scoreCard(h, [a, b, h], { weathered: true, horn: true }), 10);
});
test('unit horn excludes itself, special horn doubles both and does not stack', () => {
  const a = c('a', 5),
    h = c('h', 2, ['horn']);
  assert.equal(R.scoreRow([a, h], {}).total, 12);
  assert.equal(R.scoreRow([a, h], { horn: true }).total, 14);
});
test('three bond copies multiply by three before morale and horn', () => {
  const cards = [1, 2, 3].map((i) => c(String(i), 4, ['bond'], { name: 'Fighters' }));
  assert.equal(R.scoreRow(cards, { weathered: true, horn: true }).total, 18);
});
test('mardroeme transforms ordinary and young berserkers with resulting abilities', () => {
  const a = c('a', 4, ['berserker'], { name: 'Berserker' }),
    b = c('young-berserker-skellige', 2, ['berserker'], { name: 'Young Berserker' });
  assert.equal(R.scoreCard(a, [a, b], { mardroeme: true }), 14);
  assert.equal(R.scoreCard(b, [a, b], { mardroeme: true }), 9);
});
test('scorch targets all strongest ordinary cards and protects heroes', () => {
  const cards = [c('a', 8), c('b', 8, [], { player: 'bottom' }), c('hero', 15, [], { hero: true })];
  assert.deepEqual(
    R.scorchTargets(cards, () => ({})),
    ['a', 'b'],
  );
});
test('a physical spy scores on the side where it is placed; weather and storm map correctly', () => {
  const spy = c('s', 4, ['spy'], { player: 'bottom' });
  assert.equal(R.scoreCard(spy, [spy], { doubleSpies: true }), 8);
  assert.deepEqual(R.weatherFor({ type: 'weather', weather: ['fog', 'rain'], name: 'Skellige Storm' }), [
    'fog',
    'rain',
  ]);
});
test('card crossing a zone boundary belongs only to majority-overlap zone', () => {
  const polygon = [
      [0.2, 0.2],
      [0.3, 0.2],
      [0.3, 0.42],
      [0.2, 0.42],
    ],
    zones = [
      { id: 'top', x: 0.1, y: 0.1, w: 0.5, h: 0.3 },
      { id: 'next', x: 0.1, y: 0.4, w: 0.5, h: 0.3 },
    ];
  assert.equal(V.assignZone(polygon, zones).id, 'top');
});

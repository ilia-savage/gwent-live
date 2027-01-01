const { test } = require('node:test');
const assert = require('node:assert/strict');
const { remember } = require('../web/camera/recognition');
test('matching confirmations survive intermittent missed scans', () => {
  let state;
  for (const signature of ['elf', null, 'elf', null, 'elf']) state = remember(state, signature);
  assert.equal(state.count, 3);
  assert.equal(state.history.length, 5);
});
test('different cards are never pooled into a single confirmation', () => {
  let state;
  for (const signature of ['elf', 'ciri', 'elf', 'ciri', 'ciri']) state = remember(state, signature);
  assert.equal(state.count, 3);
  assert.equal(state.signature, 'ciri');
});
test('old confirmations expire and previous applied state is retained', () => {
  let state = { history: ['elf'], applied: 'elf' };
  for (let i = 0; i < 5; i++) state = remember(state, null);
  state = remember(state, 'elf');
  assert.equal(state.count, 1);
  assert.equal(state.applied, 'elf');
});

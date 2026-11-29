const test = require('node:test');
const assert = require('node:assert/strict');
const InputFocus = require('./input-focus-model.js');

test('remote arrows move a collapsed caret inside a pasted magnet', () => {
  const value = 'magnet:?xt=urn:btih:0123456789ABCDEF0123456789ABCDEF01234567';
  assert.equal(InputFocus.nextCaret(value, 20, 20, 'left'), 19);
  assert.equal(InputFocus.nextCaret(value, 20, 20, 'right'), 21);
});

test('an arrow collapses a selected range before moving focus at the edges', () => {
  assert.equal(InputFocus.nextCaret('magnet-link', 0, 6, 'left'), 0);
  assert.equal(InputFocus.nextCaret('magnet-link', 0, 6, 'right'), 6);
  assert.equal(InputFocus.nextCaret('magnet-link', 0, 0, 'left'), null);
  assert.equal(InputFocus.nextCaret('magnet-link', 11, 11, 'right'), null);
});

test('caret movement does not split a Unicode surrogate pair', () => {
  const value = 'a😀b';
  assert.equal(InputFocus.nextCaret(value, 3, 3, 'left'), 1);
  assert.equal(InputFocus.nextCaret(value, 1, 1, 'right'), 3);
});

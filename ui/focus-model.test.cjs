const test = require('node:test');
const assert = require('node:assert/strict');
const Focus = require('./focus-model.js');

test('ordered rows move one item and stop at their boundaries', () => {
  assert.equal(Focus.adjacent(0, 4, 'up'), -1);
  assert.equal(Focus.adjacent(1, 4, 'left'), 0);
  assert.equal(Focus.adjacent(2, 4, 'down'), 3);
  assert.equal(Focus.adjacent(3, 4, 'right'), -1);
});

test('sidebar wraps Up from the first item and bounds Down at the last', () => {
  assert.equal(Focus.sidebar(0, 4, 'up'), 3);
  assert.equal(Focus.sidebar(0, 4, 'down'), 1);
  assert.equal(Focus.sidebar(3, 4, 'down'), 3);
  assert.equal(Focus.sidebar(0, 0, 'up'), -1);
});

test('media grids preserve columns and never wrap at row edges', () => {
  assert.equal(Focus.grid(0, 10, 4, 'up'), -1);
  assert.equal(Focus.grid(0, 10, 4, 'left'), -1);
  assert.equal(Focus.grid(2, 10, 4, 'right'), 3);
  assert.equal(Focus.grid(3, 10, 4, 'right'), -1);
  assert.equal(Focus.grid(5, 10, 4, 'up'), 1);
  assert.equal(Focus.grid(5, 10, 4, 'down'), 9);
  assert.equal(Focus.grid(7, 10, 4, 'down'), 9);
  assert.equal(Focus.grid(9, 10, 4, 'up'), 5);
  assert.equal(Focus.grid(9, 10, 4, 'down'), -1);
});

test('geometric routing selects the closest candidate in the requested half-plane', () => {
  const current = { left: 0, top: 0, width: 20, height: 20 };
  const candidates = [
    { value: 'near', rect: { left: 30, top: 0, width: 20, height: 20 } },
    { value: 'far', rect: { left: 80, top: 5, width: 20, height: 20 } },
    { value: 'behind', rect: { left: -30, top: 0, width: 20, height: 20 } }
  ];
  assert.equal(Focus.nearest(current, candidates, 'right'), 'near');
  assert.equal(Focus.nearest(current, candidates, 'left'), 'behind');
});

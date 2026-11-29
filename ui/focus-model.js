(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlickFocusModel = factory();
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  function adjacent(index, count, direction) {
    if (index < 0 || index >= count) return -1;
    if (direction === 'up' || direction === 'left') return index > 0 ? index - 1 : -1;
    if (direction === 'down' || direction === 'right') return index + 1 < count ? index + 1 : -1;
    return -1;
  }

  function sidebar(index, count, direction) {
    if (index < 0 || index >= count || count < 1) return -1;
    if (direction === 'up') return index === 0 ? count - 1 : index - 1;
    if (direction === 'down') return Math.min(index + 1, count - 1);
    return -1;
  }

  function grid(index, count, columns, direction) {
    if (index < 0 || index >= count || columns < 1) return -1;
    var row = Math.floor(index / columns), column = index % columns;
    if (direction === 'left') return column > 0 ? index - 1 : -1;
    if (direction === 'right') return column + 1 < columns && index + 1 < count ? index + 1 : -1;
    var rowCount = Math.ceil(count / columns);
    if (direction === 'up' && row > 0) return Math.min(index - columns, row * columns - 1);
    if (direction === 'down' && row + 1 < rowCount) return Math.min(index + columns, count - 1);
    return -1;
  }

  function nearest(current, candidates, direction) {
    var best = null, bestScore = Infinity;
    candidates.forEach(function (candidate) {
      var rect = candidate.rect;
      var dx = rect.left + rect.width / 2 - current.left - current.width / 2;
      var dy = rect.top + rect.height / 2 - current.top - current.height / 2;
      var horizontal = direction === 'left' || direction === 'right';
      var primary = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy;
      var secondary = horizontal ? Math.abs(dy) : Math.abs(dx);
      var score = primary + secondary * 2;
      if (primary > 4 && score < bestScore) {
        best = candidate.value;
        bestScore = score;
      }
    });
    return best;
  }

  return { adjacent: adjacent, sidebar: sidebar, grid: grid, nearest: nearest };
}));

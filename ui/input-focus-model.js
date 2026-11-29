(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.FlickTextInputFocus = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function nextCaret(value, start, end, direction) {
    value = String(value == null ? '' : value);
    start = Math.max(0, Math.min(value.length, Number(start) || 0));
    end = Math.max(start, Math.min(value.length, Number(end) || 0));
    if (direction !== 'left' && direction !== 'right') return null;
    if (start !== end) return direction === 'left' ? start : end;
    if (direction === 'left') {
      if (start === 0) return null;
      var previous = start - 1;
      if (previous > 0 && value.charCodeAt(previous) >= 0xDC00 && value.charCodeAt(previous) <= 0xDFFF
          && value.charCodeAt(previous - 1) >= 0xD800 && value.charCodeAt(previous - 1) <= 0xDBFF) previous--;
      return previous;
    }
    if (end >= value.length) return null;
    var next = end + 1;
    if (end + 1 < value.length && value.charCodeAt(end) >= 0xD800 && value.charCodeAt(end) <= 0xDBFF
        && value.charCodeAt(end + 1) >= 0xDC00 && value.charCodeAt(end + 1) <= 0xDFFF) next++;
    return next;
  }

  return { nextCaret: nextCaret };
}));

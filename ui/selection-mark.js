/* Shared selection artwork; shape and alignment never depend on system fonts. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickSelection = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function icon() {
    return '<svg class="selection-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m4 12 5 5L20 6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }
  function mark(selected) { return selected ? icon() : ''; }
  // labelHTML is already escaped by the caller and may include a subtitle preview.
  function label(labelHTML, selected) {
    return '<span class="selection-label"><span class="selection-copy">' + labelHTML + '</span><span class="selection-check" aria-hidden="true">' + mark(selected) + '</span></span>';
  }
  return {icon:icon,mark:mark,label:label};
}));

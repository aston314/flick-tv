/* Small operation feedback shares the same ring as page and player loading. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickLoading = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function escape(text) { return String(text == null ? '' : text).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
  function inline(text) {
    return '<span class="loading-inline">'+ring()+'<span class="loading-inline-label">' + escape(text) + '</span></span>';
  }
  function ring() { return '<i class="loading-spinner loading-spinner-small" aria-hidden="true"></i>'; }
  function set(node, text, busy) {
    if (!node) return;
    if (busy) { node.innerHTML=inline(text); node.setAttribute('aria-busy','true'); }
    else { node.textContent=text; node.removeAttribute('aria-busy'); }
  }
  return {inline:inline,ring:ring,set:set};
}));

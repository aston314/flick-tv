/* One writer for settings-page and player preference changes. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickPreferences = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function copy(value) {
    var result = {};
    Object.keys(value).forEach(function (key) { result[key] = value[key]; });
    return result;
  }
  function equal(a, b) {
    return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(function (key) { return a[key] === b[key]; });
  }
  function Store(options) {
    this.options = options;
    this.confirmed = {}; this.observed = {}; this.touched = {};
    this.saving = null; this.error = null; this.failed = {};
  }
  Store.prototype.load = function (value) {
    this.confirmed = copy(value); this.observed = copy(value);
  };
  Store.prototype.publish = function () { if (this.options.update) this.options.update(this); };
  Store.prototype.status = function (field) {
    var current = this.options.get();
    if (this.saving && (this.saving[field] !== this.confirmed[field] || current[field] !== this.confirmed[field])) return 'saving';
    if (this.error && (this.failed[field] || current[field] !== this.confirmed[field])) return 'error';
    return this.touched[field] ? 'saved' : 'idle';
  };
  Store.prototype.save = function () {
    var self = this, current = copy(this.options.get());
    Object.keys(current).forEach(function (field) { if (current[field] !== self.observed[field]) self.touched[field] = true; });
    this.observed = current;
    if (this.saving) this.publish(); else this.flush();
  };
  Store.prototype.retry = function () { if (!this.saving) this.flush(); };
  Store.prototype.flush = function () {
    var self = this, current = copy(this.options.get()), fields = copy(this.failed);
    if (!this.error && equal(current, this.confirmed)) { this.publish(); return; }
    Object.keys(current).forEach(function (field) { if (current[field] !== self.confirmed[field]) fields[field] = true; });
    this.saving = current; this.error = null; this.failed = {}; this.publish();
    this.options.request('/api/settings', 'PUT', current, function (error, response) {
      if (!error && (!response || !response.preferences || !equal(response.preferences, current))) error = new Error('设置未能确认，请重试');
      self.saving = null;
      if (error) {
        self.error = error; self.failed = fields; self.publish();
        // A newer user change still gets its own save; identical failures wait for Retry.
        if (!equal(self.options.get(), current)) self.flush();
        return;
      }
      self.confirmed = copy(current); self.error = null; self.failed = {};
      if (self.options.confirm) self.options.confirm(response);
      if (!equal(self.options.get(), current)) self.flush(); else self.publish();
    });
  };
  return { Store: Store };
}));

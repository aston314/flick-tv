var flickText = function(text){return typeof window==="object"&&window.FlickI18n?window.FlickI18n.t(text):text;};
/* Short-lived phone input sessions; all values return through the TV dialog. */
(function (root) {
  'use strict';
  function Controller(options) {
    this.options = options; this.generation = 0; this.session = null; this.timer = null; this.pollRequest = null;
    this.creating = false; this.pendingKind = ''; this.initial = null; this.pendingInitial = null;
    this.setTimer = options.setTimeout || root.setTimeout.bind(root);
    this.clearTimer = options.clearTimeout || root.clearTimeout.bind(root);
    this.now = options.now || function () { return Date.now(); };
  }
  Controller.prototype.close = function () {
    this.generation += 1;
    this.pendingKind = '';
    this.initial = null; this.pendingInitial = null;
    if (this.timer != null) this.clearTimer(this.timer);
    this.timer = null;
    if (this.pollRequest && this.pollRequest.abort) this.pollRequest.abort();
    this.pollRequest = null;
    if (this.session) this.options.request('/api/phone-input/' + this.session.id, 'DELETE', null, function () {});
    this.session = null;
  };
  Controller.prototype.open = function (kind, initial) {
    this.close();
    this.pendingKind = kind;
    this.initial = initial || null; this.pendingInitial = this.initial;
    this.options.update({ phase: 'creating' });
    this.createNext();
  };
  Controller.prototype.createNext = function () {
    if (this.creating || !this.pendingKind) return;
    var self = this, generation = this.generation, kind = this.pendingKind, initial = this.pendingInitial;
    this.pendingKind = ''; this.pendingInitial = null; this.creating = true;
    var payload = { kind: kind }, address = this.options.lanAddress && this.options.lanAddress();
    if (initial) payload.initial = initial;
    if (address) payload.lanAddress = address;
    this.options.request('/api/phone-input', 'POST', payload, function (error, session) {
      self.creating = false;
      if (generation !== self.generation) {
        if (session && session.id) self.options.request('/api/phone-input/' + session.id, 'DELETE', null, function () {});
        self.createNext();
        return;
      }
      if (error) { self.options.update({ phase: 'error', error: flickText(error.message) }); return; }
      self.session = session; self.publish(); self.schedule(generation);
    });
  };
  Controller.prototype.publish = function () {
    var session = this.session, seconds = Math.max(0, Math.ceil((Date.parse(session.expiresAt) - this.now()) / 1000));
    this.options.update({ phase: seconds ? session.value ? 'received' : 'waiting' : 'expired', session: session, seconds: seconds });
    return seconds > 0;
  };
  Controller.prototype.schedule = function (generation) {
    var self = this;
    this.timer = this.setTimer(function () {
      self.timer = null;
      if (generation !== self.generation || !self.session) return;
      if (!self.publish()) { self.close(); return; }
      self.pollRequest = self.options.request('/api/phone-input/' + self.session.id, 'GET', null, function (error, session) {
        if (generation !== self.generation) return;
        self.pollRequest = null;
        if (error) {
          self.options.update({ phase: error.status === 410 ? 'expired' : 'error', error: flickText(error.message) });
          self.close(); return;
        }
        self.session = session;
        if (self.publish()) self.schedule(generation); else self.close();
      });
    }, 1000);
  };
  Controller.prototype.take = function () {
    if (!this.session || !this.session.value || Date.parse(this.session.expiresAt) <= this.now()) return null;
    var result = { kind: this.session.kind, value: this.session.value };
    this.close(); return result;
  };
  root.FlickPhoneInput = { Controller: Controller };
  if (typeof module === 'object' && module.exports) module.exports = root.FlickPhoneInput;
}(typeof window !== 'undefined' ? window : globalThis));

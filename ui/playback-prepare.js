/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
(function (root) {
  'use strict';
  var serial = 0;
  function Controller(options) { this.options = options; this.active = null; this.timer = null; }
  Controller.prototype.cancel = function () {
    var task = this.active;
    this.active = null;
    if (this.timer != null) { clearTimeout(this.timer); this.timer = null; }
    if (task) { task.cancelled = true; this.remove(task); }
  };
  Controller.prototype.remove = function (task) {
    this.options.request(task.url + '?request_id=' + encodeURIComponent(task.id), 'DELETE', null, function () {});
  };
  Controller.prototype.start = function (item, update, ready, position) {
    this.cancel();
    var self = this, task = { id: 'prepare-' + Date.now().toString(36) + '-' + (++serial), index: item.index, epoch: 0, url: '/api/torrent/' + encodeURIComponent(item.torrentId) + '/prepare' };
    this.active = task;
    update({ phase: 'preparing', progress: 0, bufferedBytes: 0, targetBytes: 0, peers: 0, downloadBytesPerSecond: 0 });
    function response(error, status, epoch) {
      if (self.active !== task) { if (task.cancelled) self.remove(task); return; }
      if (epoch !== task.epoch) return;
      if (error || !status || status.requestId !== task.id) {
        self.active = null; self.remove(task);
        update({ phase: 'failed', error: error ? error.message : flickText('准备状态已失效，请重试') }); return;
      }
      task.acknowledged = true;
      // Match TorrServe's state-driven handoff. A final progress repaint is
      // unnecessary: task completion opens the player even if the displayed
      // byte/percentage sample has not caught up yet.
      if (status.phase === 'ready') { self.active = null; ready(); return; }
      update(status);
      if (task.playRequested && status.phase === 'preparing' && !status.direct) { self.playNow(); return; }
      if (status.phase === 'failed' || status.phase === 'cancelled') { self.active = null; self.remove(task); return; }
      self.timer = setTimeout(function () {
        self.timer = null;
        var epoch = task.epoch;
        if (self.active === task) self.options.request(task.url + '?request_id=' + encodeURIComponent(task.id), 'GET', null, function (error, status) { response(error, status, epoch); });
      }, 500);
    }
    // Keep the POST response alive on cancellation. If cancellation reached
    // the server first, its eventual acknowledgement triggers another DELETE.
    task.response = response;
    this.options.request(task.url, 'POST', { index: item.index, requestId: task.id, position:Math.max(0,Number(position)||0) }, function (error, status) { response(error, status, 0); });
  };
  Controller.prototype.playNow = function () {
    var task = this.active;
    if (!task) return;
    task.playRequested = true;
    if (!task.acknowledged) return;
    if (this.timer != null) { clearTimeout(this.timer); this.timer = null; }
    var epoch = ++task.epoch;
    this.options.request(task.url, 'POST', { index: task.index, requestId: task.id, action: 'play' }, function (error, status) { task.response(error, status, epoch); });
  };
  if (typeof module === 'object' && module.exports) module.exports = { Controller: Controller };
  else root.FlickPlaybackPrepare = { Controller: Controller };
}(typeof window === 'object' ? window : this));

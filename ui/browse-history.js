/* Serialize visits, reads and removals so late reads cannot restore deleted cards. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickBrowseHistory = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function Controller(options) {
    this.options = options; this.items = []; this.queue = []; this.busy = false;
    this.loaded = false; this.loading = false; this.error = null;
  }
  Controller.prototype.publish = function () { if (this.options.update) this.options.update(this); };
  Controller.prototype.push = function (task) { this.queue.push(task); this.pump(); };
  Controller.prototype.pump = function () {
    if (this.busy || !this.queue.length) return;
    var self = this, task = this.queue.shift(); this.busy = true;
    this.options.request(task.path,task.method,task.body,function (error,result) {
      self.busy = false; task.done(error,result); self.publish(); self.pump();
    });
  };
  Controller.prototype.load = function (force) {
    if (this.loading || (this.loaded && !force)) return;
    var self = this; this.loading = true; this.error = null; this.publish();
    this.push({path:'/api/library/browsed',method:'GET',body:null,done:function (error,result) {
      self.loading = false;
      if (!error && (!result || !Array.isArray(result.items))) error = new Error('浏览记录暂时无法读取');
      self.error = error;
      if (!error) { self.items = result.items; self.loaded = true; }
    }});
  };
  Controller.prototype.visit = function (title) {
    var self = this;
    var entry = {kind:title.kind,tmdbId:title.tmdbId,title:title.title,originalTitle:title.originalTitle || '',posterUrl:title.posterUrl || '',year:title.year || '',score:Number(title.score) || 0};
    this.push({path:'/api/library/browsed',method:'PUT',body:entry,done:function (error,result) {
      if (!error && (!result || !result.id)) error = new Error('浏览记录未能确认');
      if (error) { if (self.options.error) self.options.error('浏览记录未能保存，重新进入影片可再记录'); return; }
      self.items = [result].concat(self.items.filter(function (item) { return item.id !== result.id; })).slice(0,500);
    }});
  };
  Controller.prototype.remove = function (ids,done) {
    var self = this;
    this.push({path:'/api/library/remove',method:'POST',body:{collection:'browsing',ids:ids},done:function (error,result) {
      if (!error && (!result || result.collection !== 'browsing')) error = new Error('删除结果未能确认');
      if (!error) self.items = self.items.filter(function (item) { return ids.indexOf(item.id) < 0; });
      done(error,result);
    }});
  };
  return { Controller:Controller };
}));

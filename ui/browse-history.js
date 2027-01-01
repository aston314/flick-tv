/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* Serialize watched-title reads and removals; playback history owns recording. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickBrowseHistory = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function Controller(options) {
    this.options = options; this.items = []; this.queue = []; this.busy = false;
    this.loaded = false; this.loading = false; this.error = null;
    this.metadataTried = {}; this.metadataActive = 0; this.metadataLimit = 20;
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
    if (this.loading) { if (force) this.reload = true; return; }
    if (this.loaded && !force) { this.enrich(); return; }
    var self = this; this.loading = true; this.error = null; this.publish();
    this.push({path:'/api/library/watched',method:'GET',body:null,done:function (error,result) {
      self.loading = false;
      if (!error && (!result || !Array.isArray(result.items))) error = new Error(flickText('最近观看记录暂时无法读取'));
      self.error = error;
      if (!error) { self.items = result.items; self.loaded = true; self.enrich(); }
      if (self.reload) { self.reload = false; self.load(true); }
    }});
  };
  Controller.prototype.enrich = function () {
    if (!this.options.enrich || typeof this.options.enrich==='function'&&!this.options.enrich()) return;
    var self=this;
    while (this.metadataActive<2) {
      var item=null;
      this.items.slice(0,this.metadataLimit).some(function (candidate) { if ((!(candidate.score>0) || !candidate.backdropThumbnailUrl) && !self.metadataTried[candidate.id]) {item=candidate;return true;}return false; });
      if (!item) return;
      this.metadataTried[item.id]=true;this.metadataActive+=1;
      (function (id,kind,tmdbId) {
        self.options.request('/api/catalog/'+kind+'/'+tmdbId,'GET',null,function(error,title) {
          self.metadataActive-=1;
          if (!error && title && title.kind===kind && Number(title.tmdbId)===Number(tmdbId)) {
            self.items.forEach(function (entry) {if (entry.id!==id)return;entry.title=title.title;entry.originalTitle=title.originalTitle;entry.posterUrl=title.posterUrl;entry.backdropThumbnailUrl=title.backdropThumbnailUrl;entry.year=title.year;entry.score=title.score;});
            self.publish();
          }
          self.enrich();
        });
      }(item.id,item.kind,item.tmdbId));
    }
  };
  Controller.prototype.reveal = function (id) {
    var index=-1;this.items.some(function(item,i){if(item.id===id){index=i;return true;}return false;});
    if (index<0 || index+5<=this.metadataLimit) return;
    this.metadataLimit=index+5;this.enrich();
  };
  Controller.prototype.remove = function (ids,done) {
    var self = this;
    this.push({path:'/api/library/remove',method:'POST',body:{collection:'watched',ids:ids},done:function (error,result) {
      if (!error && (!result || result.collection !== 'watched')) error = new Error(flickText('删除结果未能确认'));
      if (!error) self.items = self.items.filter(function (item) { return ids.indexOf(item.id) < 0; });
      done(error,result);
    }});
  };
  return { Controller:Controller };
}));

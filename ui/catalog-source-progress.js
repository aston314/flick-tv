(function () {
  'use strict';
  var Catalog = window.FlickCatalog, Model = window.FlickSourceModel;
  Catalog.prototype.paintSourceProgress = function () {
    if (!this.sourceLayer || !this.detail) return;
    var self = this, filters = this.sourceFilters || {};
    var selected = {season:filters.season != null && filters.season !== 'all' ? filters.season : null,episode:filters.episode != null && filters.episode !== 'all' ? filters.episode : 0};
    Array.prototype.forEach.call(this.sourceLayer.querySelectorAll('[data-source]'),function (node) {
      var item = (self.visibleSources || [])[Number(node.getAttribute('data-source'))];
      var progress = item && Model.playback(item,self.sourceProgress || {},self.detail.kind,selected);
      var region = node.querySelector('[data-source-progress]');
      if (!region) return;
      if (!node.getAttribute('data-source-base-label')) node.setAttribute('data-source-base-label',node.getAttribute('aria-label') || node.textContent.trim());
      node.setAttribute('aria-label',node.getAttribute('data-source-base-label') + (progress ? '，' + progress.label : ''));
      region.hidden = !progress;
      if (!progress) return;
      region.querySelector('[data-source-progress-label]').textContent = progress.label;
      region.querySelector('[data-source-progress-fill]').style.width = progress.percent + '%';
    });
    var status = this.sourceLayer.querySelector('[data-source-progress-status]');
    if (status) status.textContent = this.sourceProgressError ? '观看进度暂时无法读取' : '';
  };
  Catalog.prototype.refreshSourceProgress = function () {
    if (!this.active || !this.sourceOpen || this.sourceMode === 'online' || !this.sourceData || !this.detail) return;
    var self = this, detail = this.detail, data = this.sourceData, generation = this.sourceGeneration;
    var revision = (this.sourceProgressRevision || 0) + 1; this.sourceProgressRevision = revision;
    if (this.sourceProgressRequest && this.sourceProgressRequest.abort) this.sourceProgressRequest.abort();
    var hashes = [];
    (data.items || []).forEach(function (item) { var hash = Model.hash(item); if (hash && hashes.indexOf(hash) < 0) hashes.push(hash); });
    if (!hashes.length) return;
    var merged = {};
    function next(offset) {
      var request = self.options.request('/api/catalog/source-progress','POST',{kind:detail.kind,tmdbId:detail.tmdbId,hashes:hashes.slice(offset,offset + 1000)},function (error,result) {
        if (!self.active || !self.sourceOpen || self.sourceMode === 'online' || self.detail !== detail || self.sourceData !== data || self.sourceGeneration !== generation || self.sourceProgressRevision !== revision) return;
        self.sourceProgressRequest = null;
        if (error || !result || !result.items) { self.sourceProgressError = true; self.paintSourceProgress(); return; }
        Object.keys(result.items).forEach(function (hash) { merged[hash] = result.items[hash]; });
        if (offset + 1000 < hashes.length) next(offset + 1000);
        else {
          self.sourceProgress = merged; self.sourceProgressError = false; self.paintSourceProgress();
          var current = typeof document !== 'undefined' && document.activeElement;
          if (!self.sourceSuspended && current && /^catalog-source-(?:\d+|[a-f0-9]{40})$/.test(current.getAttribute('data-focus') || '')) self.options.focus(current.getAttribute('data-focus'));
        }
      });
      self.sourceProgressRequest = request; self.pending.push(request);
    }
    next(0);
  };
}());

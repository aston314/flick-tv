/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
(function () {
  'use strict';
  var Catalog = window.FlickCatalog, Model = window.FlickSourceModel;
  function sourceAccent(quality) {
    var rank=Model.rank(quality);
    return rank>=2000?'0':rank>=1000?'1':rank>=700?'2':rank>0?'3':'neutral';
  }
  function resumeEpisodeLabel(entry) {
    var season=Number(entry.season),episode=Number(entry.episode);
    if(season>0&&episode>0)return flickText('第')+season+flickText('季 · 第')+episode+flickText('集');
    if(season>0)return flickText('第')+season+flickText('季 · 集数未知');
    if(episode>0)return flickText('第')+episode+flickText('集 · 季未知');
    return flickText('季集未记录');
  }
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
    if (status) status.textContent = this.sourceProgressError ? flickText('观看进度暂时无法读取') : '';
    this.paintResumeSources();
  };
  Catalog.prototype.paintResumeSources = function () {
    if (!this.sourceLayer || !this.sourceData || !this.detail || !this.sourceIdentity) return;
    var section=this.sourceLayer.querySelector('[data-source-resume-section]'),row=this.sourceLayer.querySelector('[data-source-resume-row]');
    if(!section||!row)return;
    var self=this,model=window.FlickSourceModel;
    var items=model.resumeCandidates(this.sourceData.items||[],this.sourceProgress||{},this.detail.kind,this.sourceIdentity);
    this.sourceResumeItems=items;
    var active=typeof document!=='undefined'?document.activeElement:null,focused=active&&active.getAttribute&&active.getAttribute('data-focus'),hadFocus=!!(active&&row.contains&&row.contains(active));
    section.hidden=!items.length;
    row.innerHTML=items.map(function(entry,index){
      var item=entry.item,quality=item.quality||flickText('其他'),size=String(item.size||flickText('大小未知'));
      var tv=self.detail.kind==='tv', episodeLabel=tv?resumeEpisodeLabel(entry):'', qualityLabel=quality+(tv&&(item.pack||item.seriesPack)?flickText(' · 合集'):'');
      var label=(episodeLabel?episodeLabel+' · ':'')+qualityLabel+' · '+size+' · '+(entry.completed?flickText('已看完'):flickText('已观看 ')+Math.round(entry.progress)+'%');
      return '<button type="button" class="source-resume-item'+(tv?' source-resume-item-tv':'')+' focusable source-accent-'+sourceAccent(quality)+'" data-focus="catalog-source-resume-'+entry.hash+'" data-source-resume-index="'+index+'" aria-label="'+self.e(flickText('继续播放 ')+label)+'">'+(tv?'<span class="source-resume-episode">'+self.e(episodeLabel)+'</span>':'')+'<strong class="source-resume-quality">'+self.e(qualityLabel)+'</strong><span class="source-resume-disc" aria-hidden="true"><svg viewBox="0 0 100 100"><circle class="source-resume-track" cx="50" cy="50" r="44" pathLength="100"></circle><circle class="source-resume-progress" cx="50" cy="50" r="44" pathLength="100" stroke-dasharray="100 100" stroke-dashoffset="'+(100-entry.progress)+'"></circle></svg><span>'+self.e(size)+'</span></span><small>'+self.e(entry.completed?flickText('已看完'):flickText('已观看 ')+Math.round(entry.progress)+'%')+'</small></button>';
    }).join('');
    Array.prototype.forEach.call(row.querySelectorAll('[data-source-resume-index]'),function(button){button.onclick=function(){var entry=self.sourceResumeItems[Number(this.getAttribute('data-source-resume-index'))];if(entry)self.playSourceItem(entry.item,this.getAttribute('data-focus'),entry);};});
    if(hadFocus&&focused){var replacement=this.sourceLayer.querySelector('[data-focus="'+focused+'"]');if(replacement)this.options.focus(focused);else this.options.focus('source-refresh');}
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
        if (error || !result || !result.items) { var errorAnchor=self.captureSourceScrollAnchor();self.sourceProgressError = true; self.paintSourceProgress();self.restoreSourceScrollAnchor(errorAnchor); return; }
        Object.keys(result.items).forEach(function (hash) { merged[hash] = result.items[hash]; });
        if (offset + 1000 < hashes.length) next(offset + 1000);
        else {
          var anchor=self.captureSourceScrollAnchor();
          self.sourceProgress = merged; self.sourceProgressError = false; self.paintSourceProgress();
          self.restoreSourceScrollAnchor(anchor);
          var current = typeof document !== 'undefined' && document.activeElement;
          if (!anchor.focus&&!self.sourceSuspended && current && /^catalog-source-(?:\d+|[a-f0-9]{40})$/.test(current.getAttribute('data-focus') || '')) self.options.focus(current.getAttribute('data-focus'));
        }
      });
      self.sourceProgressRequest = request; self.pending.push(request);
    }
    next(0);
  };
}());

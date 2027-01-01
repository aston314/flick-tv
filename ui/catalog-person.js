/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* Person profiles and filmographies share the catalog's request/focus owner. */
(function () {
  'use strict';
  var Catalog = window.FlickCatalog;
  Catalog.prototype.cancelPersonRequests = function () {
    this.personRevision = (this.personRevision || 0) + 1;
    ['personRequest','creditsRequest'].forEach(function (key) { if (this[key] && this[key].abort) this[key].abort(); this[key] = null; },this);
    if (this.person) { this.person.loading = false; this.person.pendingDown = null; }
  };
  Catalog.prototype.saveFrame = function () {
    if (this.frames.length >= 10) { if (this.options.toast) this.options.toast(flickText('请先返回上一页，再继续浏览')); return false; }
    var season = this.root.querySelector('.catalog-seasons [aria-pressed="true"]');
    var frame = {kind:this.kind,view:this.view,detail:this.detail,person:this.person,scroll:this.root.scrollTop,focus:this.options.currentFocus(),castFocus:this.castFocus,lastEpisodeFocus:this.lastEpisodeFocus,detailActionFocus:this.detailActionFocus,episodeResume:this.episodeResume,selectedEpisode:this.selectedEpisode,reloadSeason:this.seasonLoading,season:season && Number(season.getAttribute('data-season')),recommendations:this.recommendations,recommendationFocus:this.recommendationFocus,collection:this.collection,collectionFocus:this.collectionFocus,platformBrowser:this.platformBrowser,platformFocus:this.platformFocus};
    frame.scrolls = Array.prototype.map.call(this.root.querySelectorAll('.catalog-cast-row, .catalog-seasons, .recommendation-row, .collection-row, .catalog-platform-row, .catalog-platform-tabs'),function (node) { return {node:node,left:node.scrollLeft}; });
    frame.nodes = document.createDocumentFragment();
    while (this.root.firstChild) frame.nodes.appendChild(this.root.firstChild);
    this.frames.push(frame); return true;
  };
  Catalog.prototype.restoreFrame = function () {
    if (!this.frames.length) return false;
    this.cancel();
    var frame = this.frames.pop();
    this.kind = frame.kind; this.view = frame.view; this.detail = frame.detail; this.person = frame.person;
    this.castFocus = frame.castFocus; this.lastEpisodeFocus = frame.lastEpisodeFocus; this.detailActionFocus = frame.detailActionFocus; this.episodeResume = frame.episodeResume || null; this.selectedEpisode = frame.selectedEpisode;
    this.recommendations = frame.recommendations; this.recommendationFocus = frame.recommendationFocus;
    this.collection = frame.collection; this.collectionFocus = frame.collectionFocus;
    this.platformBrowser = frame.platformBrowser; this.platformFocus = frame.platformFocus;
    this.root.innerHTML = ''; this.root.appendChild(frame.nodes); this.detailMode(true);
    if(this.options.syncDesktopGrids)this.options.syncDesktopGrids();
    if (this.platformBrowser && this.platformFooter) { this.platformFooter(); if (!this.platformBrowser.loaded && !this.platformBrowser.error) this.loadPlatformTitles(false); }
    else if (this.person) { this.personFooter(); if (!this.person.loaded) this.loadPersonCredits(false); }
    else if (frame.reloadSeason && frame.season != null) this.loadSeason(frame.season);
    if (this.detail && this.detail.kind === 'tv' && this.loadDetailPlatforms) this.loadDetailPlatforms();
    if (this.detail && !frame.reloadSeason && this.refreshEpisodeProgress) this.refreshEpisodeProgress();
    if (this.detail && this.refreshDetailResume) this.refreshDetailResume();
    if (this.detail && this.recommendations && this.paintRecommendations) { this.paintRecommendations(); if (!this.recommendations.loaded && !this.recommendations.error) this.loadRecommendations(false); }
    if (this.detail && this.collection && this.paintCollection) { this.paintCollection(); if (!this.collection.loaded && !this.collection.error) this.loadCollection(false); }
    frame.scrolls.forEach(function (value) { value.node.scrollLeft = value.left; });
    this.root.scrollTop = frame.scroll;
    if(this.detail&&this.bindDetailBackdrop)this.bindDetailBackdrop();
    if(this.syncDetailOverview)this.syncDetailOverview();
    if (!this.options.focus(frame.focus)) this.options.focus(this.platformBrowser ? 'platform-category-' + this.platformBrowser.category : this.person ? 'person-kind-' + this.person.kind : this.detailActionFocus || 'catalog-find');
    return true;
  };
  Catalog.prototype.openPerson = function (id) {
    if (!this.detail || !isFinite(id) || id <= 0 || !this.saveFrame()) return;
    this.cancel(); this.detail = null; this.platformBrowser = null; this.person = {id:id,kind:'movie',items:[],page:0,hasMore:false,loaded:false};
    this.detailMode(true); this.loadPerson();
  };
  Catalog.prototype.openPersonWork = function (kind,id) {
    if (!this.person || (kind !== 'movie' && kind !== 'tv') || !isFinite(id) || id <= 0 || !this.saveFrame()) return;
    this.kind = kind; this.open(id);
  };
  Catalog.prototype.loadPerson = function () {
    if (!this.person) return;
    this.cancelPersonRequests();
    var self=this,p=this.person,generation=this.generation,revision=this.personRevision;
    this.root.scrollTop=0;
    this.root.innerHTML='<section class="person-page detail-loading-page'+(this.androidHost()?' android-detail':'')+'"><div class="catalog-detail-toolbar"'+(this.androidHost()?' hidden':'')+'>' + this.button('person-back',sourceFilterMarkup('back',flickText('返回影片'),this.e.bind(this))) + '</div><div class="person-body">'+this.detailLoadingMarkup(flickText('正在加载演员资料…'))+'</div></section>';
    this.root.querySelector('[data-focus="person-back"]').onclick=function(){self.back();};this.focusDetailLoading('person-back');
    this.personRequest=this.options.request('/api/catalog/person/'+p.id,'GET',null,function(error,data){
      if(!self.active || self.person!==p || self.generation!==generation || revision!==self.personRevision)return;
      self.finishDetailLoading();
      self.personRequest=null;
      if(error){
        self.root.querySelector('.person-body').innerHTML=flickText('<div class="catalog-detail-state"><div class="catalog-message" role="status"><strong>演员资料暂时无法加载</strong><p>')+self.e(flickText(error.message))+'</p>'+self.button('person-retry',flickText('重试'))+'</div></div>';
        self.root.querySelector('[data-focus="person-retry"]').onclick=function(){self.loadPerson();};self.options.focus('person-retry');return;
      }
      p.data=data;p.kind=data.movieCount>0 || !data.tvCount ? 'movie':'tv';self.renderPerson();self.loadPersonCredits(false);
    });
  };
  // Use the same icon/label treatment as the title's back button.
  function sourceFilterMarkup(name,label,escape) {
    return '<span class="source-filter-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19 12H5m6-6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="source-filter-label">'+escape(label)+'</span>';
  }
  Catalog.prototype.renderPerson = function () {
    var self=this,p=this.person,t=p.data,e=this.e.bind(this),b=this.button.bind(this);
    var department={Acting:flickText('演员'),Directing:flickText('导演'),Writing:flickText('编剧'),Production:flickText('制片人')}[t.department] || flickText('影视人物');
    var facts=[department,t.birthday ? flickText('出生：')+t.birthday:'',t.deathday ? flickText('逝世：')+t.deathday:'',t.placeOfBirth].filter(function(v){return !!v;});
    var bio=t.biography || flickText('暂无人物介绍。');
    this.root.querySelector('.person-body').innerHTML='<header class="person-hero"><div class="person-portrait"><span class="person-portrait-placeholder" aria-hidden="true">✦</span>'+(t.profileUrl?'<img alt="" src="'+e(this.imageURL(t.profileUrl))+'">':'')+'</div><div class="person-copy"><h2>'+e(t.name)+'</h2><p class="person-facts">'+e(facts.join(' · '))+'</p><p id="person-biography" class="person-biography'+(bio.length>150?' is-collapsed':'')+'">'+e(bio)+'</p>'+(bio.length>150?b('person-bio-toggle',flickText('展开介绍'),'aria-controls="person-biography" aria-expanded="false"'):'')+flickText('</div></header><section class="person-works" aria-labelledby="person-works-title"><div class="person-works-heading"><h3 id="person-works-title">参演作品</h3><div class="person-tabs" role="tablist" aria-label="作品分类">')+b('person-kind-movie',flickText('电影 · ')+(Number(t.movieCount)||0),'data-person-kind="movie" role="tab" aria-controls="person-work-panel"')+b('person-kind-tv',flickText('电视剧 · ')+(Number(t.tvCount)||0),'data-person-kind="tv" role="tab" aria-controls="person-work-panel"')+'</div></div><div id="person-work-panel" role="tabpanel"><div class="person-work-notice" role="status"></div><div class="card-grid catalog-grid person-work-grid" data-focus-columns="'+(this.options.personColumns?this.options.personColumns():6)+'"></div><div class="person-work-footer" role="status"></div></div></section>';
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-person-kind]'),function(node){node.onclick=function(){self.setPersonKind(this.getAttribute('data-person-kind'));};});
    var toggle=this.root.querySelector('[data-focus="person-bio-toggle"]');if(toggle)toggle.onclick=function(){var expanded=this.getAttribute('aria-expanded')!=='true';this.setAttribute('aria-expanded',String(expanded));this.textContent=expanded?flickText('收起介绍'):flickText('展开介绍');self.root.querySelector('.person-biography').classList.toggle('is-collapsed',!expanded);self.options.focus('person-bio-toggle');};
    this.imageFallbacks(this.root);this.personTabs();this.options.focus('person-kind-'+p.kind);
  };
  Catalog.prototype.personTabs = function () {
    var p=this.person;if(!p)return;
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-person-kind]'),function(n){n.setAttribute('aria-selected',String(n.getAttribute('data-person-kind')===p.kind));});
    var panel=this.root.querySelector('#person-work-panel');if(panel)panel.setAttribute('aria-labelledby','person-kind-'+p.kind);
    var selected=this.root.querySelector('[data-focus="person-kind-'+p.kind+'"]');if(selected)selected.id='person-kind-'+p.kind;
  };
  Catalog.prototype.setPersonKind = function (kind) {
    var p=this.person;if(!p || (kind!=='movie' && kind!=='tv') || p.kind===kind)return;
    if(this.creditsRequest&&this.creditsRequest.abort)this.creditsRequest.abort();this.creditsRequest=null;
    p.revision=(p.revision||0)+1;p.kind=kind;p.items=[];p.page=0;p.hasMore=false;p.loaded=false;p.loading=false;p.error=null;p.pendingDown=null;
    this.root.querySelector('.person-work-grid').innerHTML='';this.personTabs();this.options.focus('person-kind-'+kind);this.loadPersonCredits(false);
  };
  Catalog.prototype.loadPersonCredits = function (append,retry) {
    var p=this.person;if(!p || !p.data || p.loading || (append && (!p.hasMore || (p.error&&!retry))))return;
    if(Number(p.data[p.kind==='movie'?'movieCount':'tvCount'])===0){p.loaded=true;p.hasMore=false;this.personFooter();return;}
    var self=this,generation=this.generation,revision=p.revision||0,kind=p.kind,page=append?p.page+1:1;
    var from=this.options.currentFocus(),actionFocus=from==='person-credits-retry'||from==='person-load-more',nextIndex=append?p.items.length:0;
    p.loading=true;p.error=null;this.personFooter();
    // Footer actions are replaced by the spinner. Keep a real focus target
    // during that transition, then enter results only if the user stayed put.
    if(actionFocus)this.options.focus('person-kind-'+kind);
    this.creditsRequest=this.options.request('/api/catalog/person/'+p.id+'/credits?kind='+kind+'&page='+page,'GET',null,function(error,result){
      if(!self.active || self.person!==p || generation!==self.generation || revision!==(p.revision||0) || kind!==p.kind)return;
      self.creditsRequest=null;p.loading=false;
      if(error){
        p.error=error;self.personFooter();var waiting=p.pendingDown;p.pendingDown=null;
        if((waiting&&self.options.currentFocus()===waiting.from)||(actionFocus&&self.options.currentFocus()==='person-kind-'+kind))self.options.focus('person-credits-retry');
        return;
      }
      var seen={};if(append)p.items.forEach(function(item){seen[item.tmdbId]=true;});
      var items=(result.items||[]).filter(function(item){if(item.kind!==kind || seen[item.tmdbId])return false;seen[item.tmdbId]=true;return true;});
      p.items=append?p.items.concat(items):items;p.page=result.page;p.hasMore=!!result.hasMore;p.total=result.total;p.loaded=true;
      self.appendPersonWorks(items,append);self.personFooter();
      var pending=p.pendingDown;p.pendingDown=null;
      if(pending && self.options.currentFocus()===pending.from){var nodes=self.root.querySelector('.person-work-grid').children,node=nodes[Math.min(pending.index,nodes.length-1)];if(node)self.options.focus(node.getAttribute('data-focus'));}
      else if(actionFocus&&self.options.currentFocus()==='person-kind-'+kind){var rows=self.root.querySelector('.person-work-grid').children,first=rows[Math.min(nextIndex,rows.length-1)];if(first)self.options.focus(first.getAttribute('data-focus'));}
      self.scheduleMore();
    });
  };
  Catalog.prototype.appendPersonWorks = function (items,append) {
    var self=this,grid=this.root.querySelector('.person-work-grid');if(!grid)return;
    var markup=items.map(function(item){return self.cardMarkup(item,'person-work-'+item.kind+'-'+item.tmdbId,'data-work-kind="'+item.kind+'"');}).join('');
    if(append)grid.insertAdjacentHTML('beforeend',markup);else grid.innerHTML=markup;
    Array.prototype.forEach.call(grid.querySelectorAll('[data-tmdb-id]'),function(node){node.onclick=function(){self.openPersonWork(this.getAttribute('data-work-kind'),Number(this.getAttribute('data-tmdb-id')));};});
    this.imageFallbacks(grid);
  };
  Catalog.prototype.personFooter = function () {
    var p=this.person;if(!p || !p.data)return;
    var notice=this.root.querySelector('.person-work-notice'),footer=this.root.querySelector('.person-work-footer');if(!notice||!footer)return;
    notice.innerHTML='';footer.innerHTML='';
    if(p.error){(p.items.length?footer:notice).innerHTML='<div class="catalog-message"><strong>'+(p.items.length?flickText('更多作品加载失败'):flickText('作品暂时无法加载'))+'</strong><p>'+this.e(p.flickText(error.message))+'</p>'+this.button('person-credits-retry',flickText('重试'))+'</div>';}
    else if(p.loading){(p.items.length?footer:notice).innerHTML=flickText('<p class="menu-note"><span class="catalog-inline-spinner"></span>正在加载')+(p.kind==='movie'?flickText('电影'):flickText('电视剧'))+flickText('作品…</p>');}
    else if(p.loaded&&!p.items.length)notice.innerHTML=flickText('<p class="person-empty">暂无收录的')+(p.kind==='movie'?flickText('电影'):flickText('电视剧'))+flickText('作品。</p>');
    else if(p.hasMore)footer.innerHTML=this.button('person-load-more',flickText('加载更多作品'));
    else if(p.items.length)footer.innerHTML=flickText('<span>已显示全部 ')+p.items.length+flickText(' 部作品</span>');
    var self=this,retry=this.root.querySelector('[data-focus="person-credits-retry"]');if(retry)retry.onclick=function(){self.loadPersonCredits(p.items.length>0,true);};
    var more=this.root.querySelector('[data-focus="person-load-more"]');if(more)more.onclick=function(){self.loadPersonCredits(true,true);};
  };
  Catalog.prototype.schedulePersonMore = function () {
    var p=this.person;if(p && !p.error && this.root.scrollHeight-this.root.scrollTop-this.root.clientHeight<260)this.loadPersonCredits(true);
  };
  Catalog.prototype.personOnFocus = function (node) {
    if (['person-kind-movie','person-kind-tv','person-bio-toggle'].indexOf(node.getAttribute('data-focus'))>=0) { this.revealPageHeader(node); return; }
    var grid=this.root.querySelector('.person-work-grid'),p=this.person;
    if(!grid || node.parentNode!==grid || !p || p.error)return;
    var columns=Number(grid.getAttribute('data-focus-columns'))||6;
    if(Array.prototype.indexOf.call(grid.children,node)>=Math.floor((grid.children.length-1)/columns)*columns)this.loadPersonCredits(true);
  };
  Catalog.prototype.movePerson = function (current,direction) {
    var self=this,p=this.person,id=current.getAttribute('data-focus');
    function focus(node){if(node)self.options.focus(node.getAttribute('data-focus'));}
    var tab=this.root.querySelector('[data-focus="person-kind-'+p.kind+'"]'),bio=this.root.querySelector('[data-focus="person-bio-toggle"]');
    var retry=this.root.querySelector('[data-focus="person-retry"]');
    if(id==='person-back'){if(direction==='down')focus(retry||bio||tab);return true;}
    if(id==='person-retry'){if(direction==='up'&&!this.androidHost())this.options.focus('person-back');return true;}
    if(id==='person-bio-toggle'){if(direction==='up'&&!this.androidHost())this.options.focus('person-back');else if(direction==='down')focus(tab);return true;}
    if(id==='person-kind-movie'||id==='person-kind-tv'){
      if(direction==='left'&&id==='person-kind-tv')this.options.focus('person-kind-movie');
      else if(direction==='right'&&id==='person-kind-movie')this.options.focus('person-kind-tv');
      else if(direction==='up'){if(bio)focus(bio);else if(!this.androidHost())this.options.focus('person-back');}
      else if(direction==='down')focus(this.root.querySelector('.person-work-grid .focusable')||this.root.querySelector('[data-focus="person-credits-retry"]'));
      return true;
    }
    var grid=this.root.querySelector('.person-work-grid');
    if(grid&&current.parentNode===grid){
      var columns=Number(grid.getAttribute('data-focus-columns'))||6,at=Array.prototype.indexOf.call(grid.children,current),to=window.FlickFocusModel.grid(at,grid.children.length,columns,direction);
      if(to>=0)focus(grid.children[to]);
      else if(direction==='up')focus(tab);
      else if(direction==='down'){
        if(p.error)this.options.focus('person-credits-retry');
        else if(p.hasMore){this.loadPersonCredits(true);p.pendingDown={from:id,index:at+columns};}
      }
      return true;
    }
    if(id==='person-load-more'||id==='person-credits-retry'){
      if(direction==='up')focus(grid&&grid.children.length?grid.children[grid.children.length-1]:tab);
      return true;
    }
    return true;
  };
}());

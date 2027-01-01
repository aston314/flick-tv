/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* Each movie or TV source owns its request, retry and successful results. ES5. */
(function(){
  'use strict';
  var Catalog=window.FlickCatalog,Model=window.FlickSourceModel;
  Catalog.prototype.cancelTorrentSources=function(){
    var state=this.torrentSources;this.torrentSources=null;
    if(state){if(state.listRequest&&state.listRequest.abort)state.listRequest.abort();state.sites.forEach(function(s){if(s.request&&s.request.abort)s.request.abort();});}
  };
  Catalog.prototype.torrentSourcesCurrent=function(state){
    return this.torrentSources===state&&this.active&&this.sourceOpen&&this.sourceMode==='torrent'&&this.generation===state.generation&&this.sourceGeneration===state.sourceGeneration;
  };
  Catalog.prototype.startTorrentSources=function(identity,refresh){
    var self=this,state={identity:identity,forceRefresh:!!refresh,generation:this.generation,sourceGeneration:this.sourceGeneration,listRequest:null,sites:[],rendered:false,order:{},nextOrder:0};
    this.torrentSources=state;this.sourceFilters={quality:'all',provider:'all',codec:'all',release:'all',season:identity.season!=null?String(identity.season):'all',episode:identity.episode!=null?String(identity.episode):'all',order:'asc'};
    this.sourceProgress={};this.sourceProgressError=false;
    function load(){
      var request=self.options.request('/api/catalog/source-providers'+(identity.kind==='tv'?'?kind=tv':''),'GET',null,function(error,result){
        if(!self.torrentSourcesCurrent(state))return;
        state.listRequest=null;
        if(error||!result||!Array.isArray(result.providers)||!result.providers.length||result.providers.length>4||!result.providers.every(function(p){return p&&(identity.kind==='tv'?/^(eztv|apibay|knaben|custom)$/:/^(yts|torrentio|apibay|knaben|custom)$/).test(p.id);})){self.torrentSourceListFailed(state,error);return;}
        // A stale provider descriptor can still arrive from an older cached response.
        // Never schedule the retired source; use the remaining built-in providers.
        var providers=result.providers.filter(function(p){return p.id!=='knaben';});
        if(!providers.length)providers=identity.kind==='tv'?[{id:'eztv',name:'EZTV'},{id:'apibay',name:'API Bay'}]:[{id:'yts',name:'YTS'},{id:'torrentio',name:'Torrentio'},{id:'apibay',name:'API Bay'}];
        state.sites=providers.map(function(p){return{id:p.id,name:p.name,loading:true,items:[],error:null,partial:false,message:'',code:'',revision:0};});
        self.refreshTorrentSources(state);
        state.sites.forEach(function(site){self.loadTorrentSource(state,site);});
      });state.listRequest=request;
    }
    load();
  };
  Catalog.prototype.torrentSourceListFailed=function(state,error){
    var self=this,sources=this.sourceLayer.querySelector('.catalog-sources');
    sources.setAttribute('aria-busy','false');
    sources.innerHTML=this.torrentEmptyCard({tone:'error',title:flickText('种子来源暂时无法加载'),detail:error?error.message:flickText('请重试')},this.button('catalog-source-retry',flickText('重试')));
    sources.querySelector('button').onclick=function(){self.findSources(self.sourceBrowseAll,true);};
    if(!this.sourceSuspended)this.options.focus('catalog-source-retry');
  };
  Catalog.prototype.loadTorrentSource=function(state,site){
    if(!this.torrentSourcesCurrent(state)||site.request)return;
    var self=this,revision=++site.revision;site.loading=true;site.error=null;site.code='';
    this.paintTorrentProviders(state);
    if(this.sourceData&&this.sourceData.providers){
      this.sourceData.providers.forEach(function(p){if(p.name===site.name)p.status='loading';});
    }
    var request=this.options.request('/api/catalog/sources?provider='+encodeURIComponent(site.id)+((state.forceRefresh||revision>1)?'&refresh=1':''),'POST',state.identity,function(error,result){
      if(!self.torrentSourcesCurrent(state)||revision!==site.revision)return;
      site.request=null;site.loading=false;
      var provider=result&&result.providers&&result.providers[0];
      if(!error&&(!result||!Array.isArray(result.items)))error=new Error(flickText('来源结果不完整，请重试'));
      if(!error&&provider&&provider.status==='error')error=new Error(provider.message||flickText('暂时无法连接'));
      site.searchedAt=result&&result.searchedAt;site.cached=!!(result&&result.cached);
      site.partial=!!(!error&&provider&&provider.status==='partial');site.message=provider&&provider.message||'';site.code=provider&&provider.code||'';
      if(error)site.error=error.message;else{site.items=result.items;site.imdb=result.imdbId;site.fixture=result.fixture;}
      self.refreshTorrentSources(state);
    });site.request=request;
  };
  function providerIcon(tone) {
    if(tone==='loading')return '<span class="source-provider-spinner"></span>';
    var path=tone==='error'?'<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 4h.01"/>':tone==='partial'?'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>':tone==='empty'?'<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/>':'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>';
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+path+'</svg>';
  }
  var retryIcon='<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 7v5h-5m5 0a8 8 0 1 1-2.35-5.65L20 9"/></svg>';
  Catalog.prototype.paintTorrentProviders=function(state){
    if(!this.torrentSourcesCurrent(state))return;
    var self=this,sources=this.sourceLayer.querySelector('.catalog-sources'),region=sources.querySelector('.source-providers');if(!region)return;
    if(!region.querySelector('[data-torrent-provider]')){
      region.innerHTML=state.sites.map(function(site){return '<span class="source-provider source-provider-card" data-torrent-provider="'+site.id+'"><span class="source-provider-indicator" data-provider-indicator aria-hidden="true"></span><span class="source-provider-copy"><strong class="source-provider-name">'+self.e(site.name)+'</strong><span class="source-provider-label" data-provider-label></span></span><button type="button" class="source-provider-retry focusable" data-focus="source-provider-retry-'+site.id+'" aria-label="'+self.e(flickText('重试 ')+site.name)+'" hidden>'+retryIcon+flickText('<span data-provider-retry-label>重试</span></button></span>');}).join('');
      state.sites.forEach(function(site){region.querySelector('[data-torrent-provider="'+site.id+'"] button').onclick=function(){if(!site.loading)self.loadTorrentSource(state,site);};});
    }
    var notices=[];
    state.sites.forEach(function(site){
      var node=region.querySelector('[data-torrent-provider="'+site.id+'"]'),button=node.querySelector('button'),presentation=Model.providerPresentation(site);
      if(node.getAttribute('data-provider-state')!==presentation.tone){
        node.setAttribute('data-provider-state',presentation.tone);
        node.querySelector('[data-provider-indicator]').innerHTML=providerIcon(presentation.tone);
      }
      node.querySelector('[data-provider-label]').textContent=presentation.label;
      node.setAttribute('aria-label',site.name+'：'+presentation.label+(presentation.detail?'，'+presentation.detail:''));
      var retryLabel=button.querySelector('[data-provider-retry-label]');
      if(site.loading&&button.hidden===false){retryLabel.textContent=flickText('重试中');button.setAttribute('aria-busy','true');}
      else {button.hidden=!(site.error||site.partial);retryLabel.textContent=flickText('重试');button.removeAttribute('aria-busy');}
      if(presentation.detail)notices.push(site.name+'：'+presentation.detail);
    });
    if(this.sourceData&&this.sourceData.conflicts)notices.push(flickText('已隐藏 ')+this.sourceData.conflicts+flickText(' 条跨来源季集冲突记录'));
    var warnings=sources.querySelector('.source-warnings');if(warnings)warnings.innerHTML=notices.length?'<div class="source-notice" role="status"><span class="source-notice-icon" aria-hidden="true">'+providerIcon('partial')+'</span><span>'+notices.map(function(text){return self.e(text);}).join(' · ')+'</span></div>':'';
  };
  Catalog.prototype.refreshTorrentSources=function(state){
    if(!this.torrentSourcesCurrent(state))return;
    var sources=this.sourceLayer.querySelector('.catalog-sources'),active=typeof document!=='undefined'?document.activeElement:null;
    var focus=active&&active.getAttribute('data-focus')||'',anchor=this.captureSourceScrollAnchor();
    var hadItems=!!(this.visibleSources&&this.visibleSources.length),self=this;
    var merged=Model.merge(state.sites.map(function(s){return s.items;}),state.identity.kind),conflicts=merged.filter(function(item){return item.episodeConflict;}).length;
    this.sourceData={items:merged.filter(function(item){return !item.episodeConflict;}),conflicts:conflicts,providers:state.sites.map(function(s){return{name:s.name,status:s.loading?'loading':s.error?'error':s.partial?'partial':'ok',count:s.items.length,searchedAt:s.searchedAt,cached:s.cached};}),loading:state.sites.some(function(s){return s.loading;}),imdbId:'',fixture:state.sites.some(function(s){return s.fixture;})};
    state.sites.forEach(function(s){if(s.imdb)self.sourceData.imdbId=s.imdb;});
    if(!state.rendered){this.renderSources();state.rendered=true;}
    else this.updateSources();
    this.paintTorrentProviders(state);sources.setAttribute('aria-busy',String(this.sourceData.loading));
    // A previous generation's callback cannot move focus. New items retain the
    // selected hash even if higher quality groups have arrived above it.
    if(!this.sourceSuspended){
      if(this.restoreSourceScrollAnchor(anchor)){
        // Preserve the selected hash at the same offset within the results pane.
      }else if(anchor.focus){
        this.options.focus('source-refresh');
      }else if((!hadItems&&this.visibleSources&&this.visibleSources.length&&focus==='catalog-source-close')||(/^source-provider-retry-/.test(focus)&&active.hidden)){
        var first=sources.querySelector('.source-card');if(first)this.options.focus(first.getAttribute('data-focus'));else this.options.focus('source-refresh');
      }
    }
    if(this.refreshSourceProgress&&this.sourceData.items.length)this.refreshSourceProgress();
  };
}());

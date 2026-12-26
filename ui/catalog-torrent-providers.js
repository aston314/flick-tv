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
        if(error||!result||!Array.isArray(result.providers)||!result.providers.length||result.providers.length>4||!result.providers.every(function(p){return (identity.kind==='tv'?/^(eztv|apibay|custom)$/:/^(yts|torrentio|apibay|custom)$/).test(p.id);})){self.torrentSourceListFailed(state,error);return;}
        state.sites=result.providers.map(function(p){return{id:p.id,name:p.name,loading:true,items:[],error:null,partial:false,message:'',revision:0};});
        self.refreshTorrentSources(state);
        state.sites.forEach(function(site){self.loadTorrentSource(state,site);});
      });state.listRequest=request;
    }
    load();
  };
  Catalog.prototype.torrentSourceListFailed=function(state,error){
    var self=this,sources=this.sourceLayer.querySelector('.catalog-sources');
    sources.setAttribute('aria-busy','false');
    sources.innerHTML='<div class="catalog-message"><strong>种子来源暂时无法加载</strong><p class="menu-error">'+this.e(error?error.message:'请重试')+'</p>'+this.button('catalog-source-retry','重试')+'</div>';
    sources.querySelector('button').onclick=function(){self.findSources(self.sourceBrowseAll,true);};
    if(!this.sourceSuspended)this.options.focus('catalog-source-retry');
  };
  Catalog.prototype.loadTorrentSource=function(state,site){
    if(!this.torrentSourcesCurrent(state)||site.request)return;
    var self=this,revision=++site.revision;site.loading=true;site.error=null;
    this.paintTorrentProviders(state);
    if(this.sourceData&&this.sourceData.providers){
      this.sourceData.providers.forEach(function(p){if(p.name===site.name)p.status='loading';});
      if(this.sourceLayer)this.paintSourceSearchStatus();
    }
    var request=this.options.request('/api/catalog/sources?provider='+encodeURIComponent(site.id)+((state.forceRefresh||revision>1)?'&refresh=1':''),'POST',state.identity,function(error,result){
      if(!self.torrentSourcesCurrent(state)||revision!==site.revision)return;
      site.request=null;site.loading=false;
      var provider=result&&result.providers&&result.providers[0];
      if(!error&&(!result||!Array.isArray(result.items)))error=new Error('来源结果不完整，请重试');
      if(!error&&provider&&provider.status==='error')error=new Error(provider.message||'暂时无法连接');
      site.searchedAt=result&&result.searchedAt;site.cached=!!(result&&result.cached);
      site.partial=!!(!error&&provider&&provider.status==='partial');site.message=provider&&provider.message||'';
      if(error)site.error=error.message;else{site.items=result.items;site.imdb=result.imdbId;site.fixture=result.fixture;}
      self.refreshTorrentSources(state);
    });site.request=request;
  };
  Catalog.prototype.paintTorrentProviders=function(state){
    if(!this.torrentSourcesCurrent(state))return;
    var self=this,sources=this.sourceLayer.querySelector('.catalog-sources'),region=sources.querySelector('.source-providers');if(!region)return;
    if(!region.querySelector('[data-torrent-provider]')){
      region.innerHTML=state.sites.map(function(site){return '<span class="source-provider" data-torrent-provider="'+site.id+'"><span class="source-provider-spinner" aria-hidden="true"></span><span data-provider-label></span><button type="button" class="source-provider-retry focusable" data-focus="source-provider-retry-'+site.id+'" hidden>重试</button></span>';}).join('');
      state.sites.forEach(function(site){region.querySelector('[data-torrent-provider="'+site.id+'"] button').onclick=function(){if(!site.loading)self.loadTorrentSource(state,site);};});
    }
    state.sites.forEach(function(site){
      var node=region.querySelector('[data-torrent-provider="'+site.id+'"]'),button=node.querySelector('button');
      node.classList.toggle('is-error',!!site.error||site.partial);node.querySelector('.source-provider-spinner').hidden=!site.loading;
      node.querySelector('[data-provider-label]').textContent=site.name+' · '+(site.loading?'正在搜索':site.error?'暂不可用':site.items.length+' 个'+(site.partial?' · 部分结果':''));
      if(site.loading&&button.hidden===false){button.textContent='重试中';button.setAttribute('aria-busy','true');}
      else {button.hidden=!(site.error||site.partial);button.textContent='重试';button.removeAttribute('aria-busy');}
    });
    var warnings=sources.querySelector('.source-warnings');if(warnings)warnings.innerHTML=state.sites.filter(function(s){return s.error||s.message;}).map(function(s){return '<p class="source-warning">'+self.e(s.name+'：'+(s.error||s.message))+'</p>';}).join('')+(this.sourceData&&this.sourceData.conflicts?'<p class="source-warning">已隐藏 '+this.sourceData.conflicts+' 条跨来源季集冲突记录</p>':'');
  };
  Catalog.prototype.refreshTorrentSources=function(state){
    if(!this.torrentSourcesCurrent(state))return;
    var sources=this.sourceLayer.querySelector('.catalog-sources'),active=typeof document!=='undefined'?document.activeElement:null;
    var focus=active&&active.getAttribute('data-focus')||'',oldTop=active&&active.getBoundingClientRect?active.getBoundingClientRect().top:0,scroll=sources.scrollTop;
    var hadItems=!!(this.visibleSources&&this.visibleSources.length),self=this;
    var merged=Model.merge(state.sites.map(function(s){return s.items;}),state.identity.kind),conflicts=merged.filter(function(item){return item.episodeConflict;}).length;
    this.sourceData={items:merged.filter(function(item){return !item.episodeConflict;}),conflicts:conflicts,providers:state.sites.map(function(s){return{name:s.name,status:s.loading?'loading':s.error?'error':s.partial?'partial':'ok',count:s.items.length,searchedAt:s.searchedAt,cached:s.cached};}),loading:state.sites.some(function(s){return s.loading;}),imdbId:'',fixture:state.sites.some(function(s){return s.fixture;})};
    state.sites.forEach(function(s){if(s.imdb)self.sourceData.imdbId=s.imdb;});
    if(!state.rendered){this.renderSources();state.rendered=true;}
    else this.updateSources();
    this.paintTorrentProviders(state);this.paintSourceSearchStatus();sources.setAttribute('aria-busy',String(this.sourceData.loading));
    // A previous generation's callback cannot move focus. New items retain the
    // selected hash even if higher quality groups have arrived above it.
    if(!this.sourceSuspended){
      if(/^catalog-(?:source|download)-[a-f0-9]{40}$/.test(focus)){
        var replacement=this.sourceLayer.querySelector('[data-focus="'+focus+'"]');
        if(replacement){
          this.options.focus(focus);
          // Anchor a scrolled list, but do not hide the source status row merely
          // because a newly arrived warning adds height above a visible card.
          if(scroll>1){var scale=sources.getBoundingClientRect().height/sources.offsetHeight||1;sources.scrollTop+=(replacement.getBoundingClientRect().top-oldTop)/scale;}
        }else this.options.focus('source-refresh');
      }else if((!hadItems&&this.visibleSources&&this.visibleSources.length&&focus==='catalog-source-close')||(/^source-provider-retry-/.test(focus)&&active.hidden)){
        var first=sources.querySelector('.source-card');if(first)this.options.focus(first.getAttribute('data-focus'));else this.options.focus('source-refresh');
      }else sources.scrollTop=scroll;
    }
    if(this.refreshSourceProgress&&this.sourceData.items.length)this.refreshSourceProgress();
  };
}());

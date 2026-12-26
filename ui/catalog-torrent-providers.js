/* Each movie index owns its request, retry and successful results. ES5. */
(function(){
  'use strict';
  var Catalog=window.FlickCatalog,Model=window.FlickSourceModel;
  Catalog.prototype.cancelMovieSources=function(){
    var state=this.movieSources;this.movieSources=null;
    if(state){if(state.listRequest&&state.listRequest.abort)state.listRequest.abort();state.sites.forEach(function(s){if(s.request&&s.request.abort)s.request.abort();});}
  };
  Catalog.prototype.movieSourcesCurrent=function(state){
    return this.movieSources===state&&this.active&&this.sourceOpen&&this.sourceMode==='torrent'&&this.generation===state.generation&&this.sourceGeneration===state.sourceGeneration;
  };
  Catalog.prototype.startMovieSources=function(identity,refresh){
    var self=this,state={identity:identity,forceRefresh:!!refresh,generation:this.generation,sourceGeneration:this.sourceGeneration,listRequest:null,sites:[],rendered:false,order:{},nextOrder:0};
    this.movieSources=state;this.sourceFilters={quality:'all',provider:'all',codec:'all',release:'all',season:'all',episode:'all',order:'asc'};
    this.sourceProgress={};this.sourceProgressError=false;
    function load(){
      var request=self.options.request('/api/catalog/source-providers','GET',null,function(error,result){
        if(!self.movieSourcesCurrent(state))return;
        state.listRequest=null;
        if(error||!result||!Array.isArray(result.providers)||!result.providers.length||result.providers.length>4||!result.providers.every(function(p){return /^(yts|torrentio|apibay|custom)$/.test(p.id);})){self.movieSourceListFailed(state,error);return;}
        state.sites=result.providers.map(function(p){return{id:p.id,name:p.name,loading:true,items:[],error:null,revision:0};});
        self.refreshMovieSources(state);
        state.sites.forEach(function(site){self.loadMovieSource(state,site);});
      });state.listRequest=request;
    }
    load();
  };
  Catalog.prototype.movieSourceListFailed=function(state,error){
    var self=this,sources=this.sourceLayer.querySelector('.catalog-sources');
    sources.setAttribute('aria-busy','false');
    sources.innerHTML='<div class="catalog-message"><strong>种子来源暂时无法加载</strong><p class="menu-error">'+this.e(error?error.message:'请重试')+'</p>'+this.button('catalog-source-retry','重试')+'</div>';
    sources.querySelector('button').onclick=function(){self.findSources(false,true);};
    if(!this.sourceSuspended)this.options.focus('catalog-source-retry');
  };
  Catalog.prototype.loadMovieSource=function(state,site){
    if(!this.movieSourcesCurrent(state)||site.request)return;
    var self=this,revision=++site.revision;site.loading=true;site.error=null;
    this.paintMovieProviders(state);
    var request=this.options.request('/api/catalog/sources?provider='+encodeURIComponent(site.id)+((state.forceRefresh||revision>1)?'&refresh=1':''),'POST',state.identity,function(error,result){
      if(!self.movieSourcesCurrent(state)||revision!==site.revision)return;
      site.request=null;site.loading=false;
      var provider=result&&result.providers&&result.providers[0];
      if(!error&&(!result||!Array.isArray(result.items)))error=new Error('来源结果不完整，请重试');
      if(!error&&provider&&provider.status==='error')error=new Error(provider.message||'暂时无法连接');
      site.searchedAt=result&&result.searchedAt;site.cached=!!(result&&result.cached);
      if(error)site.error=error.message;else{site.items=result.items;site.imdb=result.imdbId;site.fixture=result.fixture;}
      self.refreshMovieSources(state);
    });site.request=request;
  };
  Catalog.prototype.paintMovieProviders=function(state){
    if(!this.movieSourcesCurrent(state))return;
    var self=this,sources=this.sourceLayer.querySelector('.catalog-sources'),region=sources.querySelector('.source-providers');if(!region)return;
    if(!region.querySelector('[data-movie-provider]')){
      region.innerHTML=state.sites.map(function(site){return '<span class="source-provider" data-movie-provider="'+site.id+'"><span class="source-provider-spinner" aria-hidden="true"></span><span data-provider-label></span><button type="button" class="source-provider-retry focusable" data-focus="source-provider-retry-'+site.id+'" hidden>重试</button></span>';}).join('');
      state.sites.forEach(function(site){region.querySelector('[data-movie-provider="'+site.id+'"] button').onclick=function(){if(!site.loading)self.loadMovieSource(state,site);};});
    }
    state.sites.forEach(function(site){
      var node=region.querySelector('[data-movie-provider="'+site.id+'"]'),button=node.querySelector('button');
      node.classList.toggle('is-error',!!site.error);node.querySelector('.source-provider-spinner').hidden=!site.loading;
      node.querySelector('[data-provider-label]').textContent=site.name+' · '+(site.loading?'正在搜索':site.error?'暂不可用':site.items.length+' 个');
      if(site.loading&&button.hidden===false){button.textContent='重试中';button.setAttribute('aria-busy','true');}
      else {button.hidden=!site.error;button.textContent='重试';button.removeAttribute('aria-busy');}
    });
    var warnings=sources.querySelector('.source-warnings');if(warnings)warnings.innerHTML=state.sites.filter(function(s){return s.error;}).map(function(s){return '<p class="source-warning">'+self.e(s.name+'：'+s.error)+'</p>';}).join('');
  };
  Catalog.prototype.refreshMovieSources=function(state){
    if(!this.movieSourcesCurrent(state))return;
    var sources=this.sourceLayer.querySelector('.catalog-sources'),active=typeof document!=='undefined'?document.activeElement:null;
    var focus=active&&active.getAttribute('data-focus')||'',oldTop=active&&active.getBoundingClientRect?active.getBoundingClientRect().top:0,scroll=sources.scrollTop;
    var hadItems=!!(this.sourceData&&this.sourceData.items&&this.sourceData.items.length),self=this;
    this.sourceData={items:Model.merge(state.sites.map(function(s){return s.items;})),providers:state.sites.map(function(s){return{name:s.name,status:s.loading?'loading':s.error?'error':'ok',count:s.items.length,searchedAt:s.searchedAt,cached:s.cached};}),loading:state.sites.some(function(s){return s.loading;}),imdbId:'',fixture:state.sites.some(function(s){return s.fixture;})};
    state.sites.forEach(function(s){if(s.imdb)self.sourceData.imdbId=s.imdb;});
    if(!state.rendered){this.renderSources();state.rendered=true;}
    else this.updateSources();
    this.paintMovieProviders(state);this.paintSourceSearchStatus();sources.setAttribute('aria-busy',String(this.sourceData.loading));
    // A previous generation's callback cannot move focus. New items retain the
    // selected hash even if higher quality groups have arrived above it.
    if(!this.sourceSuspended){
      if(/^catalog-source-[a-f0-9]{40}$/.test(focus)){
        var replacement=this.sourceLayer.querySelector('[data-focus="'+focus+'"]');
        if(replacement){this.options.focus(focus);var scale=sources.getBoundingClientRect().height/sources.offsetHeight||1;sources.scrollTop+=(replacement.getBoundingClientRect().top-oldTop)/scale;}
      }else if((!hadItems&&this.sourceData.items.length&&focus==='catalog-source-close')||(/^source-provider-retry-/.test(focus)&&active.hidden)){
        var first=sources.querySelector('.source-card');if(first)this.options.focus(first.getAttribute('data-focus'));else this.options.focus('source-refresh');
      }else sources.scrollTop=scroll;
    }
    if(this.refreshSourceProgress&&this.sourceData.items.length)this.refreshSourceProgress();
  };
}());

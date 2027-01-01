/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* TMDB movie collections share poster rendering and nested detail history. */
(function () {
  'use strict';
  var Catalog=window.FlickCatalog;
  Catalog.prototype.loadCollection=function(retry){
    var self=this,detail=this.detail,metadata=detail&&detail.collection;
    if(!detail||detail.kind!=='movie'||!metadata||!(Number(metadata.id)>0))return;
    var state=this.collection||(this.collection={items:[],loaded:false,loading:false});
    if(state.loading||state.loaded||(state.error&&!retry))return;
    var generation=this.generation,from=this.options.currentFocus(),fromRetry=from==='collection-retry';
    state.loading=true;state.error=null;this.paintCollection();
    if(fromRetry){var previous=this.root.querySelector('.catalog-cast-row .focusable')||this.root.querySelector('[data-focus="'+this.detailActionFocus+'"]');if(previous)this.options.focus(previous.getAttribute('data-focus'));}
    var waiting=this.options.currentFocus();
    this.pending.push(this.options.request('/api/catalog/collection/'+metadata.id,'GET',null,function(error,result){
      if(!self.active||self.detail!==detail||self.collection!==state||self.generation!==generation)return;
      state.loading=false;
      if(!error&&(!result||!Array.isArray(result.items)))error=new Error(flickText('无法读取系列电影，请重试'));
      if(error){state.error=error;self.paintCollection();if(fromRetry&&self.options.currentFocus()===waiting)self.options.focus('collection-retry');return;}
      var seen={};state.items=(result.items||[]).filter(function(item){if(item.kind!=='movie'||!(item.tmdbId>0)||item.tmdbId===detail.tmdbId||seen[item.tmdbId])return false;seen[item.tmdbId]=true;return true;});
      state.loaded=true;self.appendCollection(state.items);self.paintCollection();
      if(fromRetry&&self.options.currentFocus()===waiting){var first=self.root.querySelector('.collection-row .focusable');if(first)self.options.focus(first.getAttribute('data-focus'));}
    }));
  };
  Catalog.prototype.appendCollection=function(items){
    var self=this,row=this.root.querySelector('.collection-row');if(!row)return;
    row.innerHTML=items.map(function(item){
      return self.cardMarkup(item,'collection-movie-'+item.tmdbId,'',Catalog.isEpisodeUpcoming(item.date)?flickText('尚未上映'):'');
    }).join('');
    Array.prototype.forEach.call(row.querySelectorAll('[data-tmdb-id]'),function(node){node.onclick=function(){if(!self.detail||!self.saveFrame())return;self.kind='movie';self.open(Number(this.getAttribute('data-tmdb-id')));};});
    this.imageFallbacks(row);
  };
  Catalog.prototype.paintCollection=function(){
    var panel=this.root.querySelector('.catalog-collection'),state=this.collection;if(!panel||!state)return;
    panel.hidden=!!(state.loaded&&!state.items.length);
    var status=panel.querySelector('.collection-status');
    status.innerHTML=state.error?flickText('<span>系列电影暂时无法加载</span>')+this.button('collection-retry',flickText('重试')):state.loading?flickText('<span class="catalog-inline-spinner"></span>正在加载系列电影…'):'';
    var self=this,retry=panel.querySelector('[data-focus="collection-retry"]');if(retry)retry.onclick=function(){self.loadCollection(true);};
  };
  Catalog.prototype.moveCollection=function(current,direction,above,below){
    var row=this.root.querySelector('.collection-row'),id=current.getAttribute('data-focus');
    if(id!=='collection-retry'&&(!row||current.parentNode!==row))return false;
    if(id!=='collection-retry')this.collectionFocus=id;
    var target;
    if(direction==='up')target=above;
    else if(direction==='down')target=below;
    else if(row&&(direction==='left'||direction==='right')){
      var at=Array.prototype.indexOf.call(row.children,current);target=row.children[at+(direction==='left'?-1:1)];
    }
    if(target)this.options.focus(target.getAttribute('data-focus'));
    return true;
  };
}());

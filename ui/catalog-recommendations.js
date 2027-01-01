/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* Recommendations belong to the current detail and never replace its cast. */
(function () {
  'use strict';
  var Catalog=window.FlickCatalog;
  Catalog.prototype.loadRecommendations=function(append,retry){
    if(!this.detail || !this.detail.tmdbId)return;
    var self=this,detail=this.detail,generation=this.generation;
    var state=this.recommendations || (this.recommendations={items:[],page:0,loaded:false,loading:false,hasMore:false});
    if(state.loading || (append && (!state.hasMore || (state.error&&!retry))))return;
    var page=append?state.page+1:1,from=this.options.currentFocus(),fromRetry=from==='recommendations-retry';
    state.loading=true;state.error=null;this.paintRecommendations();
    if(fromRetry){var previous=this.root.querySelector('.recommendation-row .focusable') || this.root.querySelector('.catalog-cast-row .focusable') || this.root.querySelector('[data-focus="'+this.detailActionFocus+'"]');if(previous)this.options.focus(previous.getAttribute('data-focus'));}
    var waitingFocus=fromRetry?this.options.currentFocus():null;
    this.pending.push(this.options.request('/api/catalog/'+detail.kind+'/'+detail.tmdbId+'/recommendations?page='+page,'GET',null,function(error,result){
      if(!self.active || self.detail!==detail || self.generation!==generation || self.recommendations!==state)return;
      state.loading=false;
      if(error){state.error=error;self.paintRecommendations();var pending=state.pendingRight;state.pendingRight=null;if((pending&&self.options.currentFocus()===pending.from)||(fromRetry&&self.options.currentFocus()===waitingFocus))self.options.focus('recommendations-retry');return;}
      var seen={};if(append)state.items.forEach(function(item){seen[item.tmdbId]=true;});
      var items=(result.items||[]).filter(function(item){if(item.kind!==detail.kind || item.tmdbId===detail.tmdbId || seen[item.tmdbId])return false;seen[item.tmdbId]=true;return true;});
      state.items=append?state.items.concat(items):items;state.page=result.page;state.hasMore=!!result.hasMore;state.loaded=true;
      self.appendRecommendations(items,append);self.paintRecommendations();
      var pending=state.pendingRight;state.pendingRight=null;
      if(pending&&self.options.currentFocus()===pending.from){var nodes=self.root.querySelector('.recommendation-row').children,target=nodes[Math.min(pending.index,nodes.length-1)];if(target)self.options.focus(target.getAttribute('data-focus'));}
      else if(fromRetry&&self.options.currentFocus()===waitingFocus){var first=self.root.querySelector('.recommendation-row .focusable');if(first)self.options.focus(first.getAttribute('data-focus'));}
    }));
  };
  Catalog.prototype.appendRecommendations=function(items,append){
    var self=this,row=this.root.querySelector('.recommendation-row');if(!row)return;
    var markup=items.map(function(item){return self.cardMarkup(item,'recommended-'+item.kind+'-'+item.tmdbId);}).join('');
    if(append)row.insertAdjacentHTML('beforeend',markup);else row.innerHTML=markup;
    Array.prototype.forEach.call(row.querySelectorAll('[data-tmdb-id]'),function(node){node.onclick=function(){if(!self.detail || !self.saveFrame())return;var kind=self.detail.kind;self.kind=kind;self.open(Number(this.getAttribute('data-tmdb-id')));};});
    this.imageFallbacks(row);
  };
  Catalog.prototype.paintRecommendations=function(){
    var panel=this.root.querySelector('.catalog-recommendations'),state=this.recommendations;if(!panel||!state)return;
    var status=panel.querySelector('.recommendation-status');if(!status)return;
    status.innerHTML=state.error?flickText('<span>推荐内容暂时无法加载</span>')+this.button('recommendations-retry',flickText('重试')):state.loading?flickText('<span class="catalog-inline-spinner"></span>正在加载推荐…'):state.loaded&&!state.items.length?flickText('暂无相关推荐'):'';
    var self=this,retry=panel.querySelector('[data-focus="recommendations-retry"]');if(retry)retry.onclick=function(){self.loadRecommendations(state.items.length>0,true);};
  };
  Catalog.prototype.moveRecommendation=function(current,direction,above){
    var row=this.root.querySelector('.recommendation-row'),state=this.recommendations,id=current.getAttribute('data-focus');
    if(id==='recommendations-retry'){
      if(direction==='up'&&above)this.options.focus(above.getAttribute('data-focus'));
      else if(direction==='left'&&row&&row.children.length)this.options.focus(row.children[row.children.length-1].getAttribute('data-focus'));
      return true;
    }
    if(!row||current.parentNode!==row)return false;
    this.recommendationFocus=id;
    var at=Array.prototype.indexOf.call(row.children,current),target;
    if(direction==='left'||direction==='right'){
      target=row.children[at+(direction==='left'?-1:1)];
      if(target){this.recommendationFocus=target.getAttribute('data-focus');this.options.focus(this.recommendationFocus);}
      else if(direction==='right'&&state){
        if(state.error)this.options.focus('recommendations-retry');
        else if(state.hasMore){this.loadRecommendations(true);state.pendingRight={from:id,index:at+1};}
      }
    }else if(direction==='up'&&above)this.options.focus(above.getAttribute('data-focus'));
    // Prefetch only near the end of this row, without moving focus.
    if(state&&direction==='right'&&at>=row.children.length-3&&!state.error)this.loadRecommendations(true);
    return true;
  };
}());

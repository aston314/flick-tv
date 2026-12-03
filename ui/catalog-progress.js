(function(){
  'use strict';
  var Catalog=window.FlickCatalog;
  Catalog.prototype.refreshEpisodeProgress=function(){
    var self=this,detail=this.detail,season=this.root.querySelector('.catalog-seasons [aria-pressed="true"]');
    if(!this.active || !detail || detail.kind!=='tv' || !season)return;
    var number=Number(season.getAttribute('data-season')),generation=this.generation,seasonGeneration=this.seasonGeneration;
    var revision=(this.progressRevision||0)+1;this.progressRevision=revision;
    var path='/api/catalog/tv/'+detail.tmdbId+'/progress?season='+number+(detail.imdbId?'&imdbId='+encodeURIComponent(detail.imdbId):'');
    this.pending.push(this.options.request(path,'GET',null,function(error,result){
      if(error || !result || self.detail!==detail || self.generation!==generation || self.seasonGeneration!==seasonGeneration || self.progressRevision!==revision)return;
      Array.prototype.forEach.call(self.root.querySelectorAll('.catalog-episode-grid [data-episode]'),function(node){
        var entry=(result.episodes||{})[node.getAttribute('data-episode')];
        var track=node.querySelector('[data-episode-progress-track]'),fill=node.querySelector('[data-episode-progress-fill]'),label=node.querySelector('[data-episode-watch-status]');
        if(!track||!fill||!label)return;
        var has=entry && (entry.completed||Number(entry.position)>0) && node.getAttribute('data-upcoming')!=='true';
        track.hidden=!has;label.hidden=!has;if(!has){fill.style.width='0%';label.textContent='';return;}
        var percent=entry.completed?100:Math.max(0,Math.min(100,Number(entry.progress||0)*100));
        fill.style.width=percent+'%';
        label.textContent=entry.completed?'已看完':'已观看 '+Math.round(percent)+'% · '+Math.max(1,Math.floor(Number(entry.position)/60))+' 分钟';
      });
    }));
  };
}());

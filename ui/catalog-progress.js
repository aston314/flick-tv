/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
(function(){
  'use strict';
  var Catalog=window.FlickCatalog;
  Catalog.prototype.episodeResumeLabel=function(){
    var item=this.episodeResume,detail=this.detail;
    if(!item)return flickText('选择剧集');
    var seasons=detail&&detail.seasons||[],seasonCount=seasons.filter(function(season){return Number(season.season_number)>0;}).length;
    var location=(seasonCount>1||item.season!==1?flickText('第 ')+item.season+flickText(' 季'):'')+flickText('第 ')+item.episode+flickText(' 集');
    return (item.completed?flickText('重新观看 · '):flickText('继续观看 · '))+location;
  };
  Catalog.prototype.refreshEpisodeResume=function(){
    var self=this,detail=this.detail;
    if(!this.active||!detail||detail.kind!=='tv'||!detail.tmdbId)return;
    var generation=this.generation,revision=(this.episodeResumeRevision||0)+1;this.episodeResumeRevision=revision;
    var path='/api/catalog/tv/'+detail.tmdbId+'/progress'+(detail.imdbId?'?imdbId='+encodeURIComponent(detail.imdbId):'');
    this.pending.push(this.options.request(path,'GET',null,function(error,result){
      if(error||!result||self.detail!==detail||self.generation!==generation||self.episodeResumeRevision!==revision)return;
      var latest=result.latest;
      self.episodeResume=latest&&Number(latest.episode)>0&&Number(latest.season)>=0?{
        season:Number(latest.season),episode:Number(latest.episode),position:Number(latest.position)||0,duration:Number(latest.duration)||0,
        progress:latest.progress!=null&&isFinite(Number(latest.progress))?Number(latest.progress):null,completed:!!latest.completed,updatedAt:Number(latest.updatedAt)||0
      }:null;
      var button=self.root.querySelector('[data-focus="catalog-watch"]');
      if(!button)return;
      var label=button.querySelector('[data-episode-resume-label]');
      if(label)label.textContent=self.episodeResume?(self.episodeResume.completed?flickText('重新观看'):flickText('继续观看')):flickText('选择剧集');
      button.setAttribute('aria-label',self.episodeResumeLabel());
      self.paintDetailProgress(self.episodeResume,true);
    }));
  };
  Catalog.prototype.paintDetailProgress=function(item,series){
    var row=this.root.querySelector('[data-detail-progress]');
    if(!row||!row.querySelector)return;
    var label=row.querySelector('[data-detail-progress-label]'),track=row.querySelector('[data-detail-progress-track]'),fill=row.querySelector('[data-detail-progress-fill]'),percentLabel=row.querySelector('[data-detail-progress-percent]');
    if(!label||!track||!fill||!percentLabel)return;
    row.hidden=!item;
    if(!item){label.textContent='';track.hidden=true;percentLabel.hidden=true;percentLabel.textContent='';fill.style.width='0%';return;}
    var location='';
    if(series){
      var seasons=(this.detail&&this.detail.seasons||[]).filter(function(season){return Number(season.season_number)>0;});
      location=(seasons.length>1||item.season!==1?flickText('第 ')+item.season+flickText(' 季'):'')+flickText('第 ')+item.episode+flickText(' 集');
    }
    label.textContent=item.completed?(location?flickText('已看完 · ')+location:flickText('已看完')):(location?flickText('上次观看 · ')+location:flickText('上次观看'));
    var raw=Number(item.progress),known=!!item.completed||(Number(item.duration)>0&&item.progress!=null&&isFinite(raw));
    var percent=item.completed?100:known?Math.max(0,Math.min(100,raw*100)):0;
    track.hidden=!known;percentLabel.hidden=!known;fill.style.width=percent+'%';percentLabel.textContent=known?Math.round(percent)+'%':'';
  };
  Catalog.prototype.refreshDetailResume=function(){
    if(!this.active||!this.detail||!this.detail.tmdbId)return;
    if(this.detail.kind==='tv'){this.refreshEpisodeResume();return;}
    if(this.detail.kind!=='movie')return;
    var self=this,detail=this.detail,generation=this.generation,revision=(this.movieResumeRevision||0)+1;
    this.movieResumeRevision=revision;
    var path='/api/catalog/movie/'+detail.tmdbId+'/progress'+(detail.imdbId?'?imdbId='+encodeURIComponent(detail.imdbId):'');
    this.pending.push(this.options.request(path,'GET',null,function(error,result){
      if(error||!result||self.detail!==detail||self.generation!==generation||self.movieResumeRevision!==revision)return;
      self.paintDetailProgress(result.latest||null,false);
    }));
  };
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
        var baseLabel=flickText('第 ')+node.getAttribute('data-episode')+flickText(' 集')+(node.getAttribute('data-upcoming')==='true'?flickText('，尚未播出'):'');
        if(node.classList){node.classList.toggle('has-watch-progress',!!has);node.classList.toggle('is-completed',!!(has&&entry.completed));}
        track.hidden=!has;label.hidden=!has;if(!has){fill.style.width='0%';label.textContent='';if(node.setAttribute)node.setAttribute('aria-label',baseLabel);return;}
        var percent=entry.completed?100:Math.max(0,Math.min(100,Number(entry.progress||0)*100));
        fill.style.width=percent+'%';
        label.textContent=entry.completed?flickText('已看完'):flickText('已观看 ')+Math.round(percent)+'% · '+Math.max(1,Math.floor(Number(entry.position)/60))+flickText(' 分钟');
        if(node.setAttribute)node.setAttribute('aria-label',baseLabel+'，'+label.textContent);
      });
    }));
  };
}());

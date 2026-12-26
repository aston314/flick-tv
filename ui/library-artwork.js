(function(root,factory){
  if(typeof module==='object'&&module.exports)module.exports=factory();
  else root.FlickLibraryArtwork=factory();
}(typeof window!=='undefined'?window:globalThis,function(){
  'use strict';
  function integer(value,min,max){
    var n=Number(value);
    return value!==null&&value!==''&&value!==undefined&&isFinite(n)&&Math.floor(n)===n&&n>=min&&n<=max?n:null;
  }
  function identity(item){
    var meta=item&&item.subtitleContext;
    if(!meta||meta.kind!=='tv')return null;
    var id=integer(meta.tmdbId,1,2147483647),season=integer(meta.season,0,10000),episode=integer(meta.episode,1,10000);
    return id!==null&&season!==null&&episode!==null?{id:id,season:season,episode:episode}:null;
  }
  function key(item){
    var x=identity(item);return x?x.id+':'+x.season+':'+x.episode:'';
  }
  function parse(value){
    var p=String(value||'').split(':');
    if(p.length!==3)return null;
    var id=integer(p[0],1,2147483647),season=integer(p[1],0,10000),episode=integer(p[2],1,10000);
    return id!==null&&season!==null&&episode!==null?{id:id,season:season,episode:episode,seasonKey:id+':'+season}:null;
  }
  // Only the existing small TMDB still or a local image asset; never use an
  // untrusted remote URL or fetch full-size backdrop(s).
  function imageURL(value){
    var url=String(value||'');
    return /^(?:https:\/\/image\.tmdb\.org\/t\/p\/w300\/[^/?#\s]+\.(?:jpe?g|png|webp)|\/[a-zA-Z0-9_/-]+\.(?:jpe?g|png|webp|svg))$/i.test(url)&&url.length<=2048?url:'';
  }
  function Loader(options){
    this.options=options;this.cache=Object.create(null);this.pending=Object.create(null);this.order=[];this.total=0;this.inFlight=0;
    this.limit=options.limit||2;this.seasons=options.seasons||24;this.stills=options.stills||10000;
    this.clock=options.now||Date.now;
  }
  Loader.prototype.drop=function(season){
    var entry=this.cache[season];
    if(entry){this.total-=entry.count;delete this.cache[season];}
    var i=this.order.indexOf(season);if(i>=0)this.order.splice(i,1);
  };
  Loader.prototype.touch=function(season){
    var i=this.order.indexOf(season);if(i>=0)this.order.splice(i,1);this.order.push(season);
  };
  Loader.prototype.save=function(season,urls,ttl){
    this.drop(season);
    var count=Object.keys(urls).length;
    while(this.order.length&&(this.order.length>=this.seasons||this.total+count>this.stills))this.drop(this.order[0]);
    this.cache[season]={urls:urls,count:count,until:this.clock()+ttl};
    this.total+=count;this.touch(season);
  };
  Loader.prototype.scan=function(rows){
    var self=this,now=this.clock();
    rows.forEach(function(row){
      var target=parse(row.key);if(!target)return;
      var season=target.seasonKey, cached=self.cache[season];
      if(cached&&cached.until<=now){self.drop(season);cached=null;}
      if(cached){self.touch(season);var url=cached.urls[target.episode];if(url)self.options.paint(row,url);return;}
      if(self.pending[season]||self.inFlight>=self.limit)return;
      self.pending[season]=true;self.inFlight++;
      self.options.request('/api/catalog/tv/'+target.id+'/season/'+target.season,function(error,result){
        delete self.pending[season];self.inFlight--;
        var urls=Object.create(null),valid=!error&&result&&integer(result.tmdbId,1,2147483647)===target.id&&integer(result.season,0,10000)===target.season&&result.kind==='tv'&&Array.isArray(result.episodes), count=0;
        if(valid)result.episodes.forEach(function(episode){
          var number=integer(episode.episode_number,1,10000),url=imageURL(episode.stillUrl);
          if(number!==null&&url&&!urls[number]&&count<self.stills){urls[number]=url;count++;}
        });
        // Long-lived metadata and short negative cache avoid request loops.
        var retry=Math.max(60000,Math.min(15*60*1000,Number(error&&error.retryAfter||0)*1000));
        self.save(season,urls,valid?15*60*1000:retry);
        self.options.rescan();
      });
    });
  };
  function visibleIn(root,node){
    var a=root.getBoundingClientRect(),b=node.getBoundingClientRect();
    return b.width>0&&b.height>0&&b.bottom>a.top&&b.top<a.bottom&&b.right>a.left&&b.left<a.right;
  }
  // The UI owns actual image elements; cap image work independently from
  // metadata HTTP, preserve the original image if decoding/loading fails.
  function Painter(options){
    this.options=options;this.active=0;this.limit=options.limit||4;this.failed=Object.create(null);this.failedOrder=[];
  }
  Painter.prototype.paint=function(row,url){
    var self=this,node=row.node;
    if(!node||node._episodeArtAttempt===url||this.active>=this.limit||(this.failed[url]||0)>this.options.now())return;
    node._episodeArtAttempt=url;this.active++;
    var img=node.querySelector('img.poster-image'), fallback=img&&img.getAttribute('src'),finished=false,timer;
    if(!img){img=this.options.createImage();img.className='poster-image';img.alt='';node.insertBefore(img,node.firstChild);}
    function finish(ok){
      if(finished)return;finished=true;self.active--;self.options.clearTimer(timer);
      img.onload=img.onerror=null;
      if(ok){node.classList.add('has-poster');node.setAttribute('data-episode-art-loaded','true');}
      else{
        self.failed[url]=self.options.now()+120000;
        var i=self.failedOrder.indexOf(url);if(i>=0)self.failedOrder.splice(i,1);self.failedOrder.push(url);
        while(self.failedOrder.length>128)delete self.failed[self.failedOrder.shift()];
        if(fallback){img.setAttribute('src',fallback);}
        else{if(img.parentNode===node)node.removeChild(img);node.classList.remove('has-poster');}
      }
      self.options.rescan();
    }
    img.onload=function(){finish(true);};img.onerror=function(){finish(false);};
    img.decoding='async';
    timer=this.options.setTimer(function(){finish(false);},15000);
    img.setAttribute('src',url);
    // Existing cached images may be complete before a load event is emitted.
    if(img.complete&&img.naturalWidth>0)finish(true);
  };
  return {key:key,parse:parse,Loader:Loader,Painter:Painter,visibleIn:visibleIn};
}));

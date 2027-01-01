/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* Bounded, playback-prioritized subtitle batches. ES5 for Android WebView. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./subtitle-language.js'));
  else root.FlickTranslation = factory(root.FlickSubtitleLanguage);
}(typeof window === 'object' ? window : this, function (language) {
  'use strict';
  var targets = [['zh',flickText('简体中文')],['zh-TW',flickText('繁体中文')],['en',flickText('英语')],['ja',flickText('日语')],['ko',flickText('韩语')],['fr',flickText('法语')],['de',flickText('德语')],['es',flickText('西班牙语')]];
  function normalized(cues) {
    return cues.filter(function (c) { return isFinite(c.start) && isFinite(c.end) && c.end > c.start && String(c.text || '').trim(); }).map(function (c) {
      var text = String(c.text).trim();
      // Timestamps and text define identity, independent of MPV's rolling array order.
      var cue = { id: String(c.start) + ':' + String(c.end) + ':' + hash(text + (c.ass ? '\u0000' + c.ass : '')), start: Number(c.start), end: Number(c.end), text: text };
      if (c.ass) cue.ass = String(c.ass); if (c.fallback) cue.fallback = true; return cue;
    }).sort(function (a,b) { return a.start - b.start; });
  }
  function hash(text) { var h = 2166136261; for (var i=0;i<text.length;i+=1) h = ((h ^ text.charCodeAt(i)) * 16777619) >>> 0; return h.toString(16); }
  function Controller(options) {
    this.options = options; this.mode = 'off'; this.target = 'zh'; this.source = 'auto'; this.cues = []; this.results = {}; this.document = '';
    this.generation = 0; this.pending = null; this.position = 0; this.failures = 0; this.retryAt = 0; this.message = ''; this.blocked = false; this.lastError=null;this.errorHistory=[];
    this.inspector = new language.Inspector('auto'); this.skipped = {}; this.sameLanguage = false; this.aliases = {};
    this.cache = null; this.restorePending = null; this.restoreNeeded = false; this.restoredAt = null;
    this.preferCached = false; this.fallbackSeen = {};
    this.suspended = false; this.deferredPublish = false; this.deferredOriginalTrack = null;
    this.reserve = null;
    this.cueRetries = {};
    this.rateLimitUntil = 0;
    this.background=null;this.handoffs={};this.scanStatus=null;this.stats={urgentBatches:0,backgroundBatches:0,supplements:0,scanRequested:0,scanPendingAtFallback:0,noPrimaryAfterScan:0,scanUnconfirmed:0,replacedByPrimary:0,graceExpired:0,firstCueMs:[]};
  }
  Controller.prototype.now = function () { return this.options.now ? this.options.now() : Date.now(); };
  Controller.prototype.activeRequests = function () {return [this.pending,this.background].filter(function(p){return !!p;});};
  Controller.prototype.cancelLane = function (lane) {
    var pending=this[lane];this[lane]=null;
    if(!pending)return;
    if(pending.xhr&&pending.xhr.abort)pending.xhr.abort();
    var aliases=this.aliases;pending.cues.forEach(function(c){delete aliases[c.id];});
  };
  Controller.prototype.cancel = function () {
    this.generation += 1;
    this.reserve = null;
    this.cancelLane('pending');this.cancelLane('background');
    var restore = this.restorePending; this.restorePending = null;
    if (restore && restore.xhr && restore.xhr.abort) restore.xhr.abort();
    if (restore) this.restoreNeeded = true;
  };
  Controller.prototype.reset = function (documentId, cues, sourceLanguage, rolling, cache) {
    this.cancel(); this.document = documentId || ''; this.cues = normalized(cues || []); this.source = sourceLanguage || 'auto'; this.rolling = !!rolling;
    this.suspended = false; this.deferredPublish = false; this.deferredOriginalTrack = null;
    this.results = {}; this.aliases = {}; this.retryAt = this.rateLimitUntil; this.failures = 0; this.blocked = false; this.message = '';this.lastError=null;this.errorHistory=[];
    this.cueRetries = {};
    this.cache = cache || null; this.restoreNeeded = !!cache; this.restoredAt = null;
    this.preferCached = !!cache; this.fallbackSeen = {};this.handoffs={};this.scanStatus=null;
    var seen=this.fallbackSeen, now=this.now();this.cues.forEach(function(c) {if(c.fallback)seen[c.id]=now;});
    this.inspector = new language.Inspector(this.source); this.inspect();
    this.publish();
    if (this.cache) this.restore();
  };
  // Same container track, new acquisition adapter: keep live requests and
  // timing aliases instead of cancelling an already dispatched native batch.
  Controller.prototype.adoptCachedSource = function(documentId,cues,sourceLanguage,cache){
    this.document=documentId;this.source=sourceLanguage||'auto';this.cache=cache;this.preferCached=true;
    this.restoreNeeded=true;this.restoredAt=null;
    this.inspector=new language.Inspector(this.source);this.append(cues,true);this.inspect();this.publish();this.restore();
  };
  Controller.prototype.restore = function () {
    if (!this.cache || this.restorePending || !this.restoreNeeded) return;
    var self=this,generation=this.generation,target=this.target,at=this.position,pending={xhr:null};
    this.restorePending=pending;this.restoreNeeded=false;
    pending.xhr=this.options.request('/api/subtitles/translation-cache','POST',{source:this.cache,targetLanguage:target,position:at},function(error,data){
      if (generation!==self.generation || self.restorePending!==pending || target!==self.target) return;
      self.restorePending=null;self.restoredAt=at;
      if (!error && data && Array.isArray(data.cues)) {
        var track=(data.tracks||[])[0];if(track&&track.id===self.cache.track.id) self.cache.track=track;
        var saved=data.cues.filter(function(c){return typeof c.translated==='string'&&c.translated.trim();});
        self.append(saved);
        // Map by normalized identity; restore responses need not be ordered.
        var retained={};self.cues.forEach(function(c){retained[c.id]=true;});
        saved.forEach(function(c){var normalizedCue=normalized([c])[0];if(normalizedCue&&retained[normalizedCue.id])self.results[normalizedCue.id]=c.translated;});
        if(self.options.original) {
          if(self.suspended)self.deferredOriginalTrack=self.cache.track;
          else self.options.original(self.cues,self.cache.track);
        }
        self.inspect();self.publish();
      }
    });
  };
  Controller.prototype.append = function (cues, fallback) {
    var incoming = normalized(cues), self = this;
    if (fallback) incoming.forEach(function(c) { c.fallback = true; });
    // MPV may expose a cue before the passive container parser does. If the
    // parser later supplies the same text with corrected timestamps, preserve
    // the in-flight translation under the authoritative cue's identity.
    var incomingPrimary = incoming.filter(function(c) { return !c.fallback; }), matched = {};
    this.cues.forEach(function(previous) {
      if (!previous.fallback || !incomingPrimary.length) return;
      var best = null, bestDelta = Infinity;
      incomingPrimary.forEach(function(current) {
        if (matched[current.id] || current.text !== previous.text) return;
        var gap = Math.max(0, Math.max(previous.start, current.start) - Math.min(previous.end, current.end));
        var startDelta = Math.abs(previous.start - current.start);
        if (gap > 1 || startDelta > 2) return;
        var delta = gap * 10 + startDelta;
        if (delta < bestDelta) { best = current; bestDelta = delta; }
      });
      if (!best) return;
      matched[best.id] = true;
      if (self.results[previous.id] && !self.results[best.id]) self.results[best.id] = self.results[previous.id];
      if(self.cueRetries[previous.id])self.cueRetries[best.id]=self.cueRetries[previous.id];
      delete self.cueRetries[previous.id];
      delete self.results[previous.id];
      if (self.activeRequests().some(function(p) {return p.cues.some(function(c){return c.id===previous.id;});})) self.aliases[previous.id] = best.id;
      if(self.handoffs[previous.id])self.stats.replacedByPrimary++;
    });
    var all = this.cues.concat(incoming), primary = all.filter(function(c) { return !c.fallback; }).sort(function(a,b) { return a.start-b.start; }), ranges = [], before = this.cues.length;
    // The player's plain text is a temporary gap filler. Authoritative cached
    // cues replace it even when MPV rounded the timestamps or joined ASS lines.
    primary.forEach(function(c) { var last=ranges[ranges.length-1];if(last && c.start<=last.end)last.end=Math.max(last.end,c.end);else ranges.push({start:c.start,end:c.end}); });
    all = all.filter(function(c) {
      if(!c.fallback)return true;
      var lo=0,hi=ranges.length;while(lo<hi){var mid=(lo+hi)>>1;if(ranges[mid].end<c.start)lo=mid+1;else hi=mid;}
      return lo===ranges.length || ranges[lo].start>c.start+0.05 || ranges[lo].end<c.end-0.05;
    });
    var unique = {};
    all.forEach(function(c) {
      var current = unique[c.id];
      if (!current || (current.fallback && !c.fallback)) unique[c.id] = c;
    });
    this.cues = Object.keys(unique).map(function(id) { return unique[id]; }).sort(function(a,b) { return a.start-b.start; });
    if (this.cues.length > 3000) {
      this.cues.sort(function(a,b) { return Math.abs(a.start-self.position)-Math.abs(b.start-self.position); });
      this.cues = this.cues.slice(0,3000).sort(function(a,b) { return a.start-b.start; });
    }
    var seen={}, now=this.now();this.cues.forEach(function(c) {
      if(c.fallback)seen[c.id]=Object.prototype.hasOwnProperty.call(self.fallbackSeen,c.id)?self.fallbackSeen[c.id]:now;
    });this.fallbackSeen=seen;
    var keep = {}; this.cues.forEach(function(c) { if (self.results[c.id]) keep[c.id] = self.results[c.id]; }); this.results = keep;
    var retries={};this.cues.forEach(function(c){if(self.cueRetries[c.id])retries[c.id]=self.cueRetries[c.id];});this.cueRetries=retries;
    var handoffs={};this.cues.forEach(function(c){if(c.fallback&&self.handoffs[c.id])handoffs[c.id]=self.handoffs[c.id];});this.handoffs=handoffs;
    ['pending','background'].forEach(function(lane){var pending=self[lane];if(pending&&!pending.cues.some(function(c){
      var id=self.aliases[c.id]||c.id;return self.cues.some(function(current){return current.id===id;});
    }))self.cancelLane(lane);});
    if (incoming.length || this.cues.length !== before || all.length > 3000) { this.inspect(); this.publish(); }
  };
  Controller.prototype.configure = function (mode, target) {
    if (this.mode === mode && this.target === target) return;
    this.cancel();
    if (target !== this.target) this.results = {};
    this.cueRetries = {};
    if (target !== this.target && this.cache) {this.restoreNeeded=true;this.restoredAt=null;}
    this.mode = mode; this.target = target; this.retryAt=this.rateLimitUntil; this.failures=0; this.blocked=false; this.message='';this.lastError=null; this.inspect(); this.publish(); this.tick(this.position);
  };
  Controller.prototype.inspect = function () {
    if(this.mode==='off') {this.skipped={};this.sameLanguage=false;return;}
    this.inspector.sample(this.cues); this.skipped = {}; this.inspectWindow();
  };
  Controller.prototype.inspectWindow = function () {
    if(this.mode==='off') return;
    var self=this, total=0, skipped=0;
    this.cues.forEach(function(c) {
      if(c.end<=self.position || c.start>self.position+60) return;
      total+=1;
      if (!Object.prototype.hasOwnProperty.call(self.skipped,c.id)) self.skipped[c.id]=self.inspector.same(c,self.target);
      if(self.skipped[c.id]) { skipped+=1; delete self.results[c.id]; }
    });
    this.sameLanguage=total>0 && skipped===total;
    ['pending','background'].forEach(function(lane){var p=self[lane];if(p&&p.cues.every(function(c){return self.skipped[self.aliases[c.id]||c.id];}))self.cancelLane(lane);});
  };
  Controller.prototype.needsTranslation = function(c){
    if(!Object.prototype.hasOwnProperty.call(this.skipped,c.id))this.skipped[c.id]=this.inspector.same(c,this.target);
    return !this.skipped[c.id]&&c.text.length<=2200&&c.text.indexOf('[cue_')===-1;
  };
  Controller.prototype.canSchedule = function(c){
    var retry=this.cueRetries[c.id];
    return !retry||this.now()>=retry.at||(c.start<=this.position+15&&!retry.expedited);
  };
  Controller.prototype.markDispatched = function(batch){
    var self=this;batch.forEach(function(c){var r=self.cueRetries[c.id];if(r&&self.now()<r.at)r.expedited=true;});
  };
  Controller.prototype.nextRetry = function(){
    if(this.retryAt>this.now())return this.retryAt;
    var self=this,at=0;this.cues.forEach(function(c){var r=self.cueRetries[c.id];if(c.end>self.position&&!self.results[c.id]&&r&&r.at>self.now()&&(!at||r.at<at))at=r.at;});
    return at;
  };
  // A complete downloaded document can build a reserve without reading any
  // more media. Freeze each refill target, then wait for a low watermark;
  // a sliding time edge otherwise turns every newly arriving cue into an API call.
  Controller.prototype.schedulingCues = function(){
    var self=this,future=this.cues.filter(function(c){return c.end>self.position;});
    if(this.rolling)return future.filter(function(c){return c.start<=self.position+60;});
    var eligible=future.filter(function(c){return !c.fallback&&self.needsTranslation(c);});
    var missing=eligible.filter(function(c){return !self.results[c.id];});
    var reserve=this.reserve,remaining=[],complete=true;
    if(reserve){
      remaining=eligible.filter(function(c){return reserve.ids[c.id];});
      complete=remaining.every(function(c){return !!self.results[c.id];});
      if(complete)reserve.filling=false;
    }
    // Judge contiguous readiness by the first hole, never the furthest saved
    // translation. Select missing cues for refill, rather than re-counting 48
    // already-ready dense cues and adding only one new cue at the moving edge.
    var hole=missing[0];
    if(!reserve||(!reserve.filling&&hole&&hole.start<=this.position+90)){
      reserve={ids:{},filling:true};this.reserve=reserve;
      for(var i=0;hole&&i<missing.length&&i<48;i+=1){
        var c=missing[i];
        // Anchor the time bound to the next actual dialogue, so a long quiet
        // scene does not postpone preparing its next eight-cue batch.
        if(c.start>hole.start+300)break;
        reserve.ids[c.id]=true;
      }
    }
    return future.filter(function(c){return reserve.ids[c.id]||c.start<=self.position+15;});
  };
  Controller.prototype.receiveTranslation = function(id,text){
    var cue=null;for(var i=0;i<this.cues.length;i+=1)if(this.cues[i].id===id){cue=this.cues[i];break;}
    if(!cue||this.skipped[id])return;
    if(!this.results[id]){
      var key=this.position<=cue.start?'readyBeforeStart':(this.position<cue.end?'readyDuringCue':'readyAfterEnd');
      this.stats[key]=(this.stats[key]||0)+1;
      if(!this.stats.leadMs)this.stats.leadMs=[];
      this.stats.leadMs.push(Math.round((cue.start-this.position)*1000));
      if(this.stats.leadMs.length>64)this.stats.leadMs.shift();
    }
    this.results[id]=text;
    delete this.cueRetries[id];
  };
  Controller.prototype.publish = function () {
    if(this.suspended){this.deferredPublish=true;return;}
    var self=this;
    if(this.deferredOriginalTrack&&this.options.original){
      var track=this.deferredOriginalTrack;this.deferredOriginalTrack=null;
      this.options.original(this.cues,track);
    }
    this.deferredPublish=false;
    this.options.update(this.cues.filter(function(c) { return !!self.results[c.id] && !self.skipped[c.id]; }).map(function(c) { var result={start:c.start,end:c.end,text:self.results[c.id]};if(c.fallback)result.fallback=true;return result; }),this.sameLanguage ? 'off' : this.mode);
    if (this.options.status) this.options.status(this.status());
  };
  Controller.prototype.status = function () {
    if (this.mode === 'off') return flickText('翻译已关闭');
    if (!this.document) return flickText('请先选择文本字幕；PGS 图像字幕不翻译');
    if (!this.cues.length) return this.rolling ? flickText('等待内置文本字幕缓冲') : flickText('此字幕没有可翻译的文本');
    if (this.sameLanguage) {
      var selfTarget=this.target;
      var label=this.target.indexOf('zh')===0 ? flickText('中文') : (targets.filter(function(t) { return t[0]===selfTarget; })[0] || [this.target,this.target])[1];
      return flickText('当前字幕已是') + label + flickText('，无需翻译');
    }
    var self=this, ready=0, total=0;
    this.cues.forEach(function(c) { if(c.end>self.position && c.start<=self.position+60 && !self.skipped[c.id]) { total+=1; if(self.results[c.id]) ready+=1; } });
    if(this.blocked)return this.message + flickText(' · 前方 ') + ready + '/' + total + flickText(' 条');
    var wait=Math.ceil((this.nextRetry()-this.now())/1000);
    if(wait>0)return (this.rateLimitUntil>this.now()?flickText('服务繁忙'):flickText('翻译暂时未完成')) + '，' + wait + flickText(' 秒后自动重试 · 前方 ') + ready + '/' + total + flickText(' 条');
    if(!total)return flickText('等待下一句字幕');
    return (this.activeRequests().length ? flickText('正在分组翻译') : flickText('译文已就绪')) + flickText(' · 前方 ') + ready + '/' + total + flickText(' 条');
  };
  Controller.prototype.seek = function (seconds) {
    this.suspended = false;
    this.position = Math.max(0, Number(seconds)||0);
    this.reserve = null;
    if(this.restorePending&&this.restorePending.xhr&&this.restorePending.xhr.abort)this.restorePending.xhr.abort();this.restorePending=null;
    if (this.cache) this.restoreNeeded=true;
    this.cancelObsolete(seconds);
    this.inspectWindow(); this.publish(); this.tick(seconds);
  };
  Controller.prototype.suspend = function () {
    this.suspended = true;
  };
  Controller.prototype.resume = function (seconds) {
    if(seconds!=null)this.position=Math.max(0,Number(seconds)||0);
    if(!this.suspended)return;
    this.suspended=false;
    this.tick(this.position);
    this.publish();
  };
  Controller.prototype.retry = function () {
    var rateLimited=this.lastError&&(this.lastError.status===429||this.lastError.code==='rate_limited');
    this.retryAt=Math.max(this.rateLimitUntil||0,rateLimited?this.retryAt:0);
    this.cueRetries={};
    this.failures=0;this.blocked=false;this.message='';if(this.cache)this.restoreNeeded=true;this.publish();this.tick(this.position);
  };
  Controller.prototype.translationFailed = function(error,batch){
    this.failures=Math.min(10,this.failures+1);
    var at=this.now(),retryAfter=Math.max(0,Number(error.retryAfter)||0);
    this.lastError={at:at,status:Number(error.status)||0,code:error.code||'transport',retryAfter:retryAfter};
    this.errorHistory.push(this.lastError);if(this.errorHistory.length>8)this.errorHistory.shift();
    // A malformed/interrupted answer belongs to its unfinished cues. It must
    // not stall unrelated prefetch. Transport/auth/429 retain shared backoff.
    var self=this,limited=error.status===429||error.code==='rate_limited';
    var scoped=!limited&&batch&&batch.length&&(error.code==='mapping'||error.code==='incomplete');
    if(scoped){
      batch.forEach(function(c){var id=self.aliases[c.id]||c.id;if(self.results[id])return;
        var old=self.cueRetries[id],count=Math.min(10,(old?old.failures:0)+1);
        self.cueRetries[id]={failures:count,at:at+Math.max(retryAfter,Math.min(60,Math.pow(2,count)*2))*1000,expedited:!!(old&&old.expedited)};
      });
    }else this.retryAt=Math.max(this.retryAt,at+Math.max(retryAfter,Math.min(60,Math.pow(2,this.failures)*2))*1000);
    if(limited)this.rateLimitUntil=Math.max(this.rateLimitUntil||0,this.retryAt);
    // Transient failures open a bounded retry window, never a permanent latch.
    // Provider rejection and invalid local parameters remain explicit actions.
    if(error.code==='filtered'||error.code==='invalid_batch'){
      this.blocked=true;this.message=error.code==='filtered'?flickText('这组字幕暂时无法翻译，请重试或切换字幕'):flickText('字幕数据异常，请重新载入字幕');
    }else if(!this.blocked)this.message='';
  };
  Controller.prototype.translationSucceeded = function(){
    // Another lane's success cannot erase a shared server cooldown/rejection.
    if(this.blocked||this.now()<this.retryAt)return;
    var self=this;if(this.cues.some(function(c){return c.end>self.position&&!self.results[c.id]&&self.cueRetries[c.id];}))return;
    this.failures=0;this.retryAt=0;this.message='';
    if(this.lastError)this.lastError.resolvedAt=this.now();
  };
  Controller.prototype.tick = function (seconds) {
    if(this.suspended){this.position=Math.max(0,Number(seconds)||0);return;}
    if(this.options.stream){this.tickPriority(seconds);return;}
    var self=this, previous=this.position; this.position=Math.max(0,Number(seconds)||0);
    if(Math.abs(this.position-previous)>10)this.reserve=null;
    if(Math.abs(this.position-previous)>10 && this.pending && !this.pending.cues.some(function(c) {return c.end>self.position && c.start<=self.position+60;})) this.cancel();
    var wasSame=this.sameLanguage; this.inspectWindow(); if(wasSame!==this.sameLanguage) this.publish();
    if(this.cache && this.restoredAt!=null && Math.abs(this.position-this.restoredAt)>60) this.restoreNeeded=true;
    if(this.cache && this.restoreNeeded) this.restore();
    if(this.restorePending) return;
    if(this.mode==='off' || !this.document || this.pending || this.blocked || this.now()<this.retryAt) return;
    var size=0, batch=[], now=this.now(),candidates=this.schedulingCues();
    for(var i=0;i<candidates.length;i+=1) {
      var c=candidates[i];
      if(this.results[c.id] || !this.needsTranslation(c) || !this.canSchedule(c)) continue;
      // Display native originals immediately, but give the next cache poll a
      // bounded chance to replace them before issuing a one-line request.
      // Ahead translation belongs to the container timeline; native text only
      // translates imminent gaps after that grace period.
      if(c.fallback && this.preferCached && (now-this.fallbackSeen[c.id]<1200 || c.start>this.position+5)) continue;
      // One oversized/malformed cue must not prevent the rest from translating.
      if(c.text.length>2200 || c.text.indexOf('[cue_')!==-1) continue;
      if(batch.length && (batch.length>=8 || size+c.text.length>1200)) break;
      batch.push(c);size+=c.text.length;
    }
    if(!batch.length) return;
    this.markDispatched(batch);
    var generation=this.generation, pending={cues:batch,xhr:null};this.pending=pending;this.message='';this.publish();
    var source=this.source;
    if(batch.some(function(c) {var detected=self.inspector.detect(c.text).language;return detected && detected!==language.family(source);}) || language.family(source)===language.family(this.target)) source='auto';
    var payload={documentId:this.document,sourceLanguage:source,targetLanguage:this.target,cues:batch.map(function(c){var cue={id:c.id,text:c.text};if(self.cache){cue.start=c.start;cue.end=c.end;if(c.ass)cue.ass=c.ass;if(c.fallback)cue.fallback=true;}return cue;})};
    if(this.cache){payload.cache=this.cache;payload.position=this.position;}
    pending.xhr=this.options.request('/api/subtitles/translate','POST',payload,function(error,data) {
      if(generation!==self.generation || self.pending!==pending) return;
      self.pending=null;
      if(error&&(error.name==='AbortError'||error.code==='aborted'||error.code==='canceled')){
        pending.cues.forEach(function(c){delete self.aliases[c.id];});
        self.publish();self.tick(self.position);return;
      }
      if(!error && (!data || !Array.isArray(data.cues) || data.cues.length!==batch.length || !data.cues.every(function(c,i) {return c.id===batch[i].id && typeof c.text==='string' && c.text.trim();}))) {error=new Error(flickText('译文条目不完整'));error.code='mapping';}
      if(error) {
        self.translationFailed(error,pending.cues);
        pending.cues.forEach(function(c){delete self.aliases[c.id];});
      } else {
        data.cues.forEach(function(c){
          var id=self.aliases[c.id]||c.id;
          self.receiveTranslation(id,c.text);
          delete self.aliases[c.id];
        });self.translationSucceeded();
      }
      self.publish();
    });
  };
  Controller.prototype.cancelObsolete = function (seconds) {
    var self=this;['pending','background'].forEach(function(lane){var p=self[lane];if(p&&!p.cues.some(function(c){return c.end>seconds&&c.start<=seconds+60;}))self.cancelLane(lane);});
  };
  Controller.prototype.tickPriority = function (seconds) {
    var self=this,previous=this.position;this.position=Math.max(0,Number(seconds)||0);
    if(Math.abs(this.position-previous)>10){this.reserve=null;this.cancelObsolete(this.position);}
    var wasSame=this.sameLanguage;this.inspectWindow();if(wasSame!==this.sameLanguage)this.publish();
    if(this.cache&&this.restoredAt!=null&&Math.abs(this.position-this.restoredAt)>60)this.restoreNeeded=true;
    if(this.cache&&this.restoreNeeded)this.restore();
    if(this.mode==='off'||!this.document||this.blocked||this.now()<this.retryAt)return;
    var busy={};this.activeRequests().forEach(function(p){p.cues.forEach(function(c){busy[self.aliases[c.id]||c.id]=true;});});
    var urgent=[],background=[],urgentSize=0,bgSize=0,now=this.now();
    this.schedulingCues().forEach(function(c){
      if(self.results[c.id]||busy[c.id]||!self.needsTranslation(c)||!self.canSchedule(c))return;
      if(c.fallback&&self.preferCached){
        if(c.start>self.position+15)return;
        var h=self.handoffs[c.id];
        if(!h){
          h=self.handoffs[c.id]={at:now};self.stats.supplements++;
          if(self.options.rescan){self.stats.scanRequested++;self.options.rescan();}
        }
        if(now-h.at<200)return;
        if(!h.released){h.released=true;self.stats.graceExpired++;
          if(self.scanStatus&&self.scanStatus.inFlight)self.stats.scanPendingAtFallback++;
          else if(self.scanStatus&&self.scanStatus.state==='ready'&&self.scanStatus.scan&&self.scanStatus.scan.performed)self.stats.noPrimaryAfterScan++;
          else self.stats.scanUnconfirmed++;
        }
      }
      if(c.start<=self.position+15||c.fallback){
        if(!self.pending&&urgent.length<3&&(!urgent.length||urgentSize+c.text.length<=600)){urgent.push(c);urgentSize+=c.text.length;}
      }else if(!self.background&&background.length<8&&(!background.length||bgSize+c.text.length<=1200)){background.push(c);bgSize+=c.text.length;}
    });
    if(urgent.length)this.sendPriority('pending','urgent',urgent);
    if(background.length)this.sendPriority('background','background',background);
  };
  Controller.prototype.sendPriority = function(lane,priority,batch){
    this.markDispatched(batch);
    var self=this,generation=this.generation,pending={cues:batch,xhr:null,at:this.now(),received:{},invalid:false};this[lane]=pending;this.message='';
    if(priority==='urgent')this.stats.urgentBatches++;else this.stats.backgroundBatches++;
    if(priority==='background'&&batch.length===1)this.stats.backgroundSingles=(this.stats.backgroundSingles||0)+1;
    this.publish();
    var source=this.source;
    if(batch.some(function(c){var detected=self.inspector.detect(c.text).language;return detected&&detected!==language.family(source);})||language.family(source)===language.family(this.target))source='auto';
    var payload={documentId:this.document,sourceLanguage:source,targetLanguage:this.target,priority:priority,cues:batch.map(function(c){var value={id:c.id,text:c.text};if(self.cache){value.start=c.start;value.end=c.end;if(c.ass)value.ass=c.ass;if(c.fallback)value.fallback=true;}return value;})};
    if(this.cache){payload.cache=this.cache;payload.position=this.position;}
    function current(){return generation===self.generation&&self[lane]===pending;}
    function accept(c){
      if(!current()||pending.invalid)return;
      if(!c||typeof c.text!=='string'||!c.text.trim()||!batch.some(function(original){return original.id===c.id;})||pending.received[c.id]){pending.invalid=true;return;}
      pending.received[c.id]=true;
      if(!pending.first){pending.first=true;self.stats.firstCueMs.push(self.now()-pending.at);if(self.stats.firstCueMs.length>32)self.stats.firstCueMs.shift();}
      var id=self.aliases[c.id]||c.id;
      self.receiveTranslation(id,c.text);
      self.publish();
    }
    pending.xhr=this.options.stream('/api/subtitles/translate',payload,accept,function(error,data){
      if(!current())return;
      if(!error&&data&&Array.isArray(data.cues))data.cues.forEach(function(c){if(!pending.received[c.id])accept(c);});
      self[lane]=null;
      if(error&&(error.name==='AbortError'||error.code==='aborted'||error.code==='canceled')){
        batch.forEach(function(c){delete self.aliases[c.id];});
        self.publish();self.tick(self.position);return;
      }
      if(!error&&(pending.invalid||!batch.every(function(c){return pending.received[c.id];}))){error=new Error(flickText('译文条目不完整'));error.code='mapping';}
      if(error){
        self.translationFailed(error,batch);
      }else self.translationSucceeded();
      batch.forEach(function(c){delete self.aliases[c.id];});
      self.publish();
    });
  };
  Controller.prototype.close = function () { this.cancel();this.suspended=false;this.deferredPublish=false;this.deferredOriginalTrack=null;this.document='';this.cues=[];this.results={};this.skipped={};this.cache=null;this.restoreNeeded=false;this.restoredAt=null;this.preferCached=false;this.fallbackSeen={};this.handoffs={};this.cueRetries={};this.scanStatus=null;this.lastError=null;this.errorHistory=[];this.sameLanguage=false;this.inspector=new language.Inspector('auto'); };
  return {Controller:Controller,targets:targets,normalized:normalized};
}));

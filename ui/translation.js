/* Bounded, playback-prioritized subtitle batches. ES5 for Android WebView. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./subtitle-language.js'));
  else root.FlickTranslation = factory(root.FlickSubtitleLanguage);
}(typeof window === 'object' ? window : this, function (language) {
  'use strict';
  var targets = [['zh','简体中文'],['zh-TW','繁体中文'],['en','英语'],['ja','日语'],['ko','韩语'],['fr','法语'],['de','德语'],['es','西班牙语']];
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
    this.generation = 0; this.pending = null; this.position = 0; this.failures = 0; this.retryAt = 0; this.message = ''; this.blocked = false;
    this.inspector = new language.Inspector('auto'); this.skipped = {}; this.sameLanguage = false; this.aliases = {};
    this.cache = null; this.restorePending = null; this.restoreNeeded = false; this.restoredAt = null;
    this.preferCached = false; this.fallbackSeen = {};
  }
  Controller.prototype.now = function () { return this.options.now ? this.options.now() : Date.now(); };
  Controller.prototype.cancel = function () {
    this.generation += 1;
    var pending = this.pending; this.pending = null;
    if (pending && pending.xhr && pending.xhr.abort) pending.xhr.abort();
    if (pending) {
      var aliases = this.aliases;
      pending.cues.forEach(function (cue) { delete aliases[cue.id]; });
    }
    var restore = this.restorePending; this.restorePending = null;
    if (restore && restore.xhr && restore.xhr.abort) restore.xhr.abort();
    if (restore) this.restoreNeeded = true;
  };
  Controller.prototype.reset = function (documentId, cues, sourceLanguage, rolling, cache) {
    this.cancel(); this.document = documentId || ''; this.cues = normalized(cues || []); this.source = sourceLanguage || 'auto'; this.rolling = !!rolling;
    this.results = {}; this.aliases = {}; this.retryAt = 0; this.failures = 0; this.blocked = false; this.message = '';
    this.cache = cache || null; this.restoreNeeded = !!cache; this.restoredAt = null;
    this.preferCached = !!cache; this.fallbackSeen = {};
    var seen=this.fallbackSeen, now=this.now();this.cues.forEach(function(c) {if(c.fallback)seen[c.id]=now;});
    this.inspector = new language.Inspector(this.source); this.inspect();
    this.publish();
    if (this.cache) this.restore();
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
        if(self.options.original) self.options.original(self.cues,self.cache.track);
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
      delete self.results[previous.id];
      if (self.pending && self.pending.cues.some(function(c) { return c.id === previous.id; })) self.aliases[previous.id] = best.id;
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
    if(this.pending && !this.pending.cues.some(function(c) {
      var id = self.aliases[c.id] || c.id;
      return self.cues.some(function(current) { return current.id === id; });
    }))this.cancel();
    if (incoming.length || this.cues.length !== before || all.length > 3000) { this.inspect(); this.publish(); }
  };
  Controller.prototype.configure = function (mode, target) {
    if (this.mode === mode && this.target === target) return;
    this.cancel();
    if (target !== this.target) this.results = {};
    if (target !== this.target && this.cache) {this.restoreNeeded=true;this.restoredAt=null;}
    this.mode = mode; this.target = target; this.retryAt=0; this.failures=0; this.blocked=false; this.message=''; this.inspect(); this.publish(); this.tick(this.position);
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
    if(this.pending && this.pending.cues.every(function(c) {return self.skipped[c.id];})) this.cancel();
  };
  Controller.prototype.publish = function () {
    var self=this;
    this.options.update(this.cues.filter(function(c) { return !!self.results[c.id] && !self.skipped[c.id]; }).map(function(c) { var result={start:c.start,end:c.end,text:self.results[c.id]};if(c.fallback)result.fallback=true;return result; }),this.sameLanguage ? 'off' : this.mode);
    if (this.options.status) this.options.status(this.status());
  };
  Controller.prototype.status = function () {
    if (this.mode === 'off') return '翻译已关闭';
    if (!this.document) return '请先选择文本字幕；PGS 图像字幕不翻译';
    if (!this.cues.length) return this.rolling ? '等待内置文本字幕缓冲' : '此字幕没有可翻译的文本';
    if (this.sameLanguage) {
      var selfTarget=this.target;
      var label=this.target.indexOf('zh')===0 ? '中文' : (targets.filter(function(t) { return t[0]===selfTarget; })[0] || [this.target,this.target])[1];
      return '当前字幕已是' + label + '，无需翻译';
    }
    var self=this, ready=0, total=0;
    this.cues.forEach(function(c) { if(c.end>self.position && c.start<=self.position+60 && !self.skipped[c.id]) { total+=1; if(self.results[c.id]) ready+=1; } });
    return (this.message || (this.pending ? '正在分组翻译' : '译文已就绪')) + ' · 前方 ' + ready + '/' + total + ' 条';
  };
  Controller.prototype.seek = function (seconds) {
    this.position = Math.max(0, Number(seconds)||0);
    if (this.cache) {if(this.restorePending)this.cancel();this.restoreNeeded=true;}
    if(this.pending && !this.pending.cues.some(function(c) { return c.end>seconds && c.start<=seconds+60; })) this.cancel();
    this.inspectWindow(); this.publish(); this.tick(seconds);
  };
  Controller.prototype.retry = function () { this.retryAt=0;this.failures=0;this.blocked=false;this.message='';if(this.cache)this.restoreNeeded=true;this.tick(this.position); };
  Controller.prototype.tick = function (seconds) {
    var self=this, previous=this.position; this.position=Math.max(0,Number(seconds)||0);
    if(Math.abs(this.position-previous)>10 && this.pending && !this.pending.cues.some(function(c) {return c.end>self.position && c.start<=self.position+60;})) this.cancel();
    var wasSame=this.sameLanguage; this.inspectWindow(); if(wasSame!==this.sameLanguage) this.publish();
    if(this.cache && this.restoredAt!=null && Math.abs(this.position-this.restoredAt)>60) this.restoreNeeded=true;
    if(this.cache && this.restoreNeeded) this.restore();
    if(this.restorePending) return;
    if(this.mode==='off' || !this.document || this.pending || this.blocked || Date.now()<this.retryAt) return;
    var size=0, batch=[], now=this.now();
    for(var i=0;i<this.cues.length;i+=1) {
      var c=this.cues[i];
      if(c.end<=this.position || c.start>this.position+60 || this.results[c.id] || this.skipped[c.id]) continue;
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
    var generation=this.generation, pending={cues:batch,xhr:null};this.pending=pending;this.message='';this.publish();
    var source=this.source;
    if(batch.some(function(c) {var detected=self.inspector.detect(c.text).language;return detected && detected!==language.family(source);}) || language.family(source)===language.family(this.target)) source='auto';
    var payload={documentId:this.document,sourceLanguage:source,targetLanguage:this.target,cues:batch.map(function(c){var cue={id:c.id,text:c.text};if(self.cache){cue.start=c.start;cue.end=c.end;if(c.ass)cue.ass=c.ass;if(c.fallback)cue.fallback=true;}return cue;})};
    if(this.cache){payload.cache=this.cache;payload.position=this.position;}
    pending.xhr=this.options.request('/api/subtitles/translate','POST',payload,function(error,data) {
      if(generation!==self.generation || self.pending!==pending) return;
      self.pending=null;
      if(!error && (!data || !Array.isArray(data.cues) || data.cues.length!==batch.length || !data.cues.every(function(c,i) {return c.id===batch[i].id && typeof c.text==='string' && c.text.trim();}))) error=new Error('译文条目不完整');
      if(error) {
        pending.cues.forEach(function(c){delete self.aliases[c.id];});
        self.failures+=1;
        self.retryAt=Date.now()+Math.max(Number(error.retryAfter)||0,Math.min(60,Math.pow(2,self.failures)*2))*1000;
        self.blocked=error.code==='filtered' || self.failures>=3;
        self.message=self.blocked?'翻译暂停，请重试':error.status===429?'服务繁忙，等待重试':'翻译失败，稍后重试';
      } else {
        var retained={};self.cues.forEach(function(c){retained[c.id]=true;});
        data.cues.forEach(function(c){
          var id=self.aliases[c.id]||c.id;
          if(retained[id]&&!self.skipped[id]) self.results[id]=c.text;
          delete self.aliases[c.id];
        });self.failures=0;self.retryAt=0;self.message='';
      }
      self.publish();
    });
  };
  Controller.prototype.close = function () { this.cancel();this.document='';this.cues=[];this.results={};this.skipped={};this.cache=null;this.restoreNeeded=false;this.restoredAt=null;this.preferCached=false;this.fallbackSeen={};this.sameLanguage=false;this.inspector=new language.Inspector('auto'); };
  return {Controller:Controller,targets:targets,normalized:normalized};
}));

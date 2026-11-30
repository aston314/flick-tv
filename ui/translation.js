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
      return { id: String(c.start) + ':' + String(c.end) + ':' + hash(text), start: Number(c.start), end: Number(c.end), text: text };
    }).sort(function (a,b) { return a.start - b.start; });
  }
  function hash(text) { var h = 2166136261; for (var i=0;i<text.length;i+=1) h = ((h ^ text.charCodeAt(i)) * 16777619) >>> 0; return h.toString(16); }
  function Controller(options) {
    this.options = options; this.mode = 'off'; this.target = 'zh'; this.source = 'auto'; this.cues = []; this.results = {}; this.document = '';
    this.generation = 0; this.pending = null; this.position = 0; this.failures = 0; this.retryAt = 0; this.message = ''; this.blocked = false;
    this.inspector = new language.Inspector('auto'); this.skipped = {}; this.sameLanguage = false;
  }
  Controller.prototype.cancel = function () {
    this.generation += 1;
    var pending = this.pending; this.pending = null;
    if (pending && pending.xhr && pending.xhr.abort) pending.xhr.abort();
  };
  Controller.prototype.reset = function (documentId, cues, sourceLanguage, rolling) {
    this.cancel(); this.document = documentId || ''; this.cues = normalized(cues || []); this.source = sourceLanguage || 'auto'; this.rolling = !!rolling;
    this.results = {}; this.retryAt = 0; this.failures = 0; this.blocked = false; this.message = '';
    this.inspector = new language.Inspector(this.source); this.inspect();
    this.publish();
  };
  Controller.prototype.append = function (cues) {
    var all = this.cues.concat(normalized(cues)), seen = {}, before = this.cues.length;
    this.cues = all.filter(function (c) { if (seen[c.id]) return false; seen[c.id] = true; return true; }).sort(function(a,b) { return a.start-b.start; });
    if (this.cues.length > 3000) {
      var self = this;
      this.cues.sort(function(a,b) { return Math.abs(a.start-self.position)-Math.abs(b.start-self.position); });
      this.cues = this.cues.slice(0,3000).sort(function(a,b) { return a.start-b.start; });
      var keep = {}; this.cues.forEach(function(c) { if (self.results[c.id]) keep[c.id]=self.results[c.id]; }); this.results=keep;
    }
    if (this.cues.length !== before || all.length > 3000) { this.inspect(); this.publish(); }
  };
  Controller.prototype.configure = function (mode, target) {
    if (this.mode === mode && this.target === target) return;
    this.cancel();
    if (target !== this.target) this.results = {};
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
    this.options.update(this.cues.filter(function(c) { return !!self.results[c.id] && !self.skipped[c.id]; }).map(function(c) { return {start:c.start,end:c.end,text:self.results[c.id]}; }),this.sameLanguage ? 'off' : this.mode);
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
    if(this.pending && !this.pending.cues.some(function(c) { return c.end>seconds && c.start<=seconds+60; })) this.cancel();
    this.inspectWindow(); this.publish(); this.tick(seconds);
  };
  Controller.prototype.retry = function () { this.retryAt=0;this.failures=0;this.blocked=false;this.message='';this.tick(this.position); };
  Controller.prototype.tick = function (seconds) {
    var self=this, previous=this.position; this.position=Math.max(0,Number(seconds)||0);
    if(Math.abs(this.position-previous)>10 && this.pending && !this.pending.cues.some(function(c) {return c.end>self.position && c.start<=self.position+60;})) this.cancel();
    var wasSame=this.sameLanguage; this.inspectWindow(); if(wasSame!==this.sameLanguage) this.publish();
    if(this.mode==='off' || !this.document || this.pending || this.blocked || Date.now()<this.retryAt) return;
    var size=0, batch=[];
    for(var i=0;i<this.cues.length;i+=1) {
      var c=this.cues[i];
      if(c.end<=this.position || c.start>this.position+60 || this.results[c.id] || this.skipped[c.id]) continue;
      // One oversized/malformed cue must not prevent the rest from translating.
      if(c.text.length>2200 || c.text.indexOf('[cue_')!==-1) continue;
      if(batch.length && (batch.length>=8 || size+c.text.length>1200)) break;
      batch.push(c);size+=c.text.length;
    }
    if(!batch.length) return;
    var generation=this.generation, pending={cues:batch,xhr:null};this.pending=pending;this.message='';this.publish();
    var source=this.source;
    if(batch.some(function(c) {var detected=self.inspector.detect(c.text).language;return detected && detected!==language.family(source);}) || language.family(source)===language.family(this.target)) source='auto';
    pending.xhr=this.options.request('/api/subtitles/translate','POST',{documentId:this.document,sourceLanguage:source,targetLanguage:this.target,cues:batch.map(function(c){return {id:c.id,text:c.text};})},function(error,data) {
      if(generation!==self.generation || self.pending!==pending) return;
      self.pending=null;
      if(!error && (!data || !Array.isArray(data.cues) || data.cues.length!==batch.length || !data.cues.every(function(c,i) {return c.id===batch[i].id && typeof c.text==='string' && c.text.trim();}))) error=new Error('译文条目不完整');
      if(error) {
        self.failures+=1;
        self.retryAt=Date.now()+Math.max(Number(error.retryAfter)||0,Math.min(60,Math.pow(2,self.failures)*2))*1000;
        self.blocked=error.code==='filtered' || self.failures>=3;
        self.message=self.blocked?'翻译暂停，请重试':error.status===429?'服务繁忙，等待重试':'翻译失败，稍后重试';
      } else {
        data.cues.forEach(function(c){if(!self.skipped[c.id]) self.results[c.id]=c.text;});self.failures=0;self.retryAt=0;self.message='';
      }
      self.publish();
    });
  };
  Controller.prototype.close = function () { this.cancel();this.document='';this.cues=[];this.results={};this.skipped={};this.sameLanguage=false;this.inspector=new language.Inspector('auto'); };
  return {Controller:Controller,targets:targets,normalized:normalized};
}));

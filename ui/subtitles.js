/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* WebView subtitle rendering; acquisition belongs to the independent Go service. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickSubtitles = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  var languages = [
    ['chi',flickText('简体中文')],['zht',flickText('繁体中文')],['eng',flickText('英语')],['jpn',flickText('日语')],['kor',flickText('韩语')],
    ['fre',flickText('法语')],['ger',flickText('德语')],['spa',flickText('西班牙语')],['rus',flickText('俄语')],['ita',flickText('意大利语')],
    ['por',flickText('葡萄牙语')],['pob',flickText('葡萄牙语（巴西）')],['dut',flickText('荷兰语')],['ara',flickText('阿拉伯语')],
    ['tur',flickText('土耳其语')],['swe',flickText('瑞典语')],['pol',flickText('波兰语')],['vie',flickText('越南语')],['ell',flickText('希腊语')],
    ['hun',flickText('匈牙利语')],['cze',flickText('捷克语')],['rum',flickText('罗马尼亚语')],['tha',flickText('泰语')],['hin',flickText('印地语')],
    ['fin',flickText('芬兰语')],['dan',flickText('丹麦语')],['nor',flickText('挪威语')],['ind',flickText('印尼语')],['heb',flickText('希伯来语')],['ukr',flickText('乌克兰语')]
  ];
  function language(value) {
    var code = String(value || '').split(',')[0].trim().toLowerCase();
    var aliases = { zh:'chi','zh-cn':'chi',zho:'chi','zh-tw':'zht',en:'eng',ja:'jpn',ko:'kor',fr:'fre',de:'ger',es:'spa',ru:'rus',it:'ita',pt:'por','pt-br':'pob',nl:'dut',ar:'ara',tr:'tur',uk:'ukr',cs:'cze',ro:'rum' };
    code = aliases[code] || code;
    var found = languages.filter(function (item) { return item[0] === code; })[0] || languages[0];
    return { code:found[0],name:found[1] };
  }
  function time(value) {
    var m = String(value || '').trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d+))?$/);
    if (!m || Number(m[2]) > 59 || Number(m[3]) > 59) return NaN;
    return Number(m[1] || 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number('0.' + (m[4] || '0'));
  }
  function plain(text) { return String(text).replace(/\{[^}]*\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' ').replace(/<[^>]*>/g, ''); }
  function parse(text, extension) {
    var source = String(text || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var cues = [], ext = String(extension || '').toLowerCase(), fps = 25;
    function add(start, end, value) {
      if (isFinite(start) && isFinite(end) && end > start && value.trim()) cues.push({ start: start, end: end, text: plain(value).trim() });
    }
    if (ext === 'ass' || ext === 'ssa') {
      var inEvents = false, fields = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
      source.split('\n').forEach(function (line) {
        if (/^\[/.test(line)) inEvents = /^\[events\]/i.test(line.trim());
        if (!inEvents) return;
        if (/^Format:/i.test(line)) fields = line.slice(line.indexOf(':') + 1).toLowerCase().split(',').map(function (s) { return s.trim(); });
        if (!/^Dialogue:/i.test(line)) return;
        var parts = line.slice(line.indexOf(':') + 1).split(','), row = {};
        fields.forEach(function (key, i) { row[key] = i === fields.length - 1 ? parts.slice(i).join(',') : parts[i]; });
        add(time(row.start), time(row.end), row.text || '');
      });
    } else if (ext === 'sub' && /^\{\d+\}\{\d+\}/m.test(source)) {
      source.split('\n').forEach(function (line) {
        var m = line.match(/^\{(\d+)\}\{(\d+)\}(.*)$/);
        if (!m) return;
        if (m[1] === m[2] && Number(m[3]) > 0) { fps = Number(m[3]); return; }
        add(Number(m[1]) / fps, Number(m[2]) / fps, m[3].replace(/\|/g, '\n'));
      });
    } else {
      source.split(/\n\s*\n/).forEach(function (block) {
        if (/^(NOTE|STYLE|REGION)(\s|$)/.test(block)) return;
        var lines = block.split('\n');
        for (var i = 0; i < lines.length; i += 1) {
          var m = lines[i].match(/^\s*(\S+)\s+-->\s+(\S+)/);
          if (m) { add(time(m[1]), time(m[2]), lines.slice(i + 1).join('\n')); break; }
        }
      });
    }
    return cues.sort(function (a, b) { return a.start - b.start; });
  }
  function index(cues) {
    var max = 0;
    return { cues: cues, ends: cues.map(function (cue) { max = Math.max(max, cue.end); return max; }) };
  }
  function active(data, seconds) {
    var cues = data.cues, low = 0, high = cues.length, found = [];
    while (low < high) { var mid = (low + high) >> 1; if (cues[mid].start <= seconds) low = mid + 1; else high = mid; }
    for (var i = low - 1; i >= 0 && data.ends[i] > seconds; i -= 1) if (cues[i].end > seconds) found.unshift(cues[i]);
    var primary=found.some(function(cue) { return !cue.fallback; });
    return found.filter(function(cue) { return !primary || !cue.fallback; }).map(function(cue) { return cue.text; }).join('\n');
  }
  function layoutASS(source, reserve, scale) {
    var styles = false, fields = [];
    return source.split(/\r?\n/).map(function (line) {
      if (/^\[/.test(line)) styles = /^\[V4\+? Styles\]/i.test(line.trim());
      if (!styles) return line;
      if (/^Format:/i.test(line)) fields = line.slice(line.indexOf(':') + 1).toLowerCase().split(',').map(function (s) { return s.trim(); });
      if (!/^Style:/i.test(line) || !fields.length) return line;
      var values = line.slice(line.indexOf(':') + 1).split(','), alignment = fields.indexOf('alignment'), margin = fields.indexOf('marginv'), font = fields.indexOf('fontsize');
      if (alignment >= 0 && margin >= 0 && Number(values[alignment]) >= 1 && Number(values[alignment]) <= 3) values[margin] = Math.max(Number(values[margin]) || 0, Math.round(reserve));
      if (font >= 0) values[font] = (Number(values[font]) || 28) * scale;
      return 'Style:' + values.join(',');
    }).join('\n');
  }
  function Overlay(element, notify) {
    this.element = element; this.notify = notify || function () {};
    this.primary = element.querySelector('[data-subtitle-primary]');
    this.secondary = element.querySelector('[data-subtitle-secondary]');
    this.text = element.querySelector('.subtitle-text');
    this.canvas = element.querySelector('canvas');
    this.original = index([]); this.translation = index([]); this.liveOriginal = ''; this.liveTranslation = ''; this.liveActive = false; this.renderer = null;
    this.delay = 0; this.visible = true; this.mode = 'off'; this.order = 'original-first'; this.seconds = 0; this.generation = 0; this.controls = true; this.fontSize = 28; this.styles = null; this.playResY = 720;
  }
  Overlay.prototype.set = function (text, extension, translated) {
    var cues = parse(text, extension);
    if (translated) { this.translation = index(cues); if (this.mode === 'off') this.mode = 'bilingual'; }
    else {
      this.liveOriginal = ''; this.liveTranslation = ''; this.liveActive = false; this.translation = index([]);
      this.original = index(cues); this.disposeASS();
      this.assOriginal = this.original;
      var resolution = String(text).match(/^PlayResY:\s*(\d+)/mi); this.playResY = resolution ? Number(resolution[1]) : 288;
      if (/^(ass|ssa)$/i.test(extension) && text && typeof window.SubtitlesOctopus === 'function') {
        var self = this, generation = ++this.generation;
        this.assSource = text; this.assApplied = text; this.assReady = false;
        this.canvas.hidden = false;
        this.renderer = new window.SubtitlesOctopus({
          canvas: this.canvas, subContent: text,
          workerUrl: '/ui/vendor/libass/subtitles-octopus-worker.js',
          legacyWorkerUrl: '/ui/vendor/libass/subtitles-octopus-worker-legacy.js',
          fallbackFont: '/ui/vendor/libass/NotoSansCJKsc-Regular.otf',
          availableFonts: { 'arial': '/ui/vendor/libass/NotoSansCJKsc-Regular.otf', 'noto sans cjk sc': '/ui/vendor/libass/NotoSansCJKsc-Regular.otf' },
          targetFps: 30, libassMemoryLimit: 32, libassGlyphLimit: 8,
          onReady: function () { if (generation === self.generation) { self.assReady = true; self.resize(); self.update(self.seconds); } },
          onError: function () { if (generation === self.generation) { self.disposeASS(); self.notify(flickText('ASS 渲染失败，已切换为文本字幕')); self.update(self.seconds); } }
        });
        this.resize();
      }
    }
    this.update(this.seconds);
    return cues.length;
  };
  Overlay.prototype.setTranslations = function (cues, mode) {
    this.translation = index(cues); this.mode = mode; this.layoutStyles(); this.update(this.seconds);
  };
  function assClock(seconds) {
    var centiseconds = Math.max(0, Math.round(seconds * 100)), hours = Math.floor(centiseconds / 360000);
    return hours + ':' + ('0' + Math.floor(centiseconds / 6000) % 60).slice(-2) + ':' + ('0' + Math.floor(centiseconds / 100) % 60).slice(-2) + '.' + ('0' + centiseconds % 100).slice(-2);
  }
  function embeddedASS(cues, track) {
    var header = String(track.private || '').split(/\[Events\]/i)[0];
    return header + '\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n' + cues.filter(function (cue) { return cue.ass; }).map(function (cue) {
      var fields = cue.ass.split(','), layer = fields[1] || '0';
      return 'Dialogue: ' + layer + ',' + assClock(cue.start) + ',' + assClock(cue.end) + ',' + fields.slice(2).join(',');
    }).join('\n');
  }
  Overlay.prototype.setEmbedded = function (cues, track) {
    this.clearLiveText(); this.original = index(cues);
    if (/^S_TEXT\/(ASS|SSA)$/.test(track.codec) && track.private && cues.length && typeof window !== 'undefined' && typeof window.SubtitlesOctopus === 'function') {
      var content = embeddedASS(cues, track);
      if (!this.renderer) {
        var translation = this.translation, mode = this.mode;
        this.set(content, 'ass', false); this.translation = translation; this.mode = mode;
      }
      else if (content !== this.assSource) { this.assSource = content; this.layoutStyles(); }
    }
    this.original = index(cues);
    this.assOriginal = index(cues.filter(function(cue) { return !!cue.ass; }));
    this.update(this.seconds);
  };
  Overlay.prototype.setOrder = function (order) {
    this.order = order === 'translation-first' ? order : 'original-first';
    this.element.classList.toggle('translation-first', this.order === 'translation-first');
    this.layoutStyles(); this.update(this.seconds);
  };
  Overlay.prototype.setLiveText = function (text, secondary, start, end) {
    this.liveOriginal = String(text || ''); this.liveTranslation = String(secondary || ''); this.liveActive = true;
    this.liveStart = typeof start === 'number' ? start : -Infinity; this.liveEnd = typeof end === 'number' ? end : Infinity;
    this.update(this.seconds);
  };
  Overlay.prototype.clearLiveText = function () {
    this.liveOriginal = ''; this.liveTranslation = ''; this.liveActive = false; this.update(this.seconds);
  };
  Overlay.prototype.disposeASS = function () {
    this.generation += 1;
    if (this.renderer) { this.renderer.dispose(); this.renderer = null; }
    this.canvas.hidden = true; this.styles = null; this.assReady = false; this.assSource = ''; this.assApplied = '';
  };
  Overlay.prototype.resize = function () {
    if (!this.renderer) return;
    var width = this.element.clientWidth, height = this.element.clientHeight;
    var aspect = this.videoAspect || 16 / 9;
    var w = Math.min(width, height * aspect), h = w / aspect;
    this.canvas.style.width = w + 'px'; this.canvas.style.height = h + 'px';
    this.canvas.style.left = ((width - w) / 2) + 'px'; this.canvas.style.top = ((height - h) / 2) + 'px';
    this.renderer.resize(Math.round(w), Math.round(h)); this.layoutStyles();
  };
  Overlay.prototype.configure = function (controls, size) {
    if (this.controls === controls && this.fontSize === size) return;
    this.controls = controls; this.fontSize = size; this.element.style.fontSize = size + 'px'; this.layoutStyles();
  };
  Overlay.prototype.layoutStyles = function () {
    if (!this.renderer || !this.assReady) return;
    var height = this.element.clientHeight, width = this.element.clientWidth;
    var videoHeight = Math.min(height, width / (this.videoAspect || 16 / 9));
    var reservePixels = (this.compact ? (this.controls ? 75 : 12) : (this.controls ? 195 : 24)) + (this.mode === 'bilingual' && this.order === 'original-first' ? this.fontSize * 1.8 : 0);
    var reserve = Math.max(0, reservePixels - (height - videoHeight) / 2) * this.playResY / videoHeight;
    var content = layoutASS(this.assSource, reserve, this.fontSize / 28);
    // setStyle alone leaves libass's current event layout cached. Recreate the
    // track only when its layout actually changes, preserving authored events.
    if (content !== this.assApplied) { this.assApplied = content; this.renderer.setTrack(content); }
    this.renderer.setCurrentTime(Math.max(0, this.seconds - this.delay));
  };
  Overlay.prototype.update = function (seconds) {
    this.seconds = Math.max(0, Number(seconds) || 0);
    var at = this.seconds - this.delay;
    var liveAt = this.liveActive && at >= this.liveStart && at < this.liveEnd;
    var a = this.visible ? (this.liveActive ? (liveAt ? this.liveOriginal : '') : active(this.original, at)) : '';
    var b = this.visible ? ((this.mode === 'off' ? '' : active(this.translation, at)) || (liveAt ? this.liveTranslation : '')) : '';
    // Until a translation arrives, translated-only mode retains the original.
    var translatedOnly = this.mode === 'translated' && !!b;
    var useASS = this.renderer && this.assReady && active(this.assOriginal || this.original, at);
    var primary = translatedOnly ? b : useASS ? '' : a, secondary = translatedOnly ? '' : b;
    if (this.primary.textContent !== primary) this.primary.textContent = primary;
    if (this.secondary.textContent !== secondary) this.secondary.textContent = secondary;
    // The authored ASS original is a canvas; move the DOM translation above it
    // when the user swaps the order. Text-only originals use CSS flex order.
    var padding = (useASS && this.order === 'translation-first' && this.mode === 'bilingual' && a && b ? this.fontSize * 1.8 : 0) + 'px';
    if (this.text && this.text.style && this.text.style.paddingBottom !== padding) this.text.style.paddingBottom = padding;
    var visibility = this.visible && !translatedOnly && !!useASS ? 'visible' : 'hidden';
    if (this.canvas.style.visibility !== visibility) this.canvas.style.visibility = visibility;
    if (this.renderer) this.renderer.setCurrentTime(Math.max(0, at));
    var hasText = !!(a || b);
    if (!this.element.classList.contains || this.element.classList.contains('has-text') !== hasText) this.element.classList.toggle('has-text', hasText);
  };
  Overlay.prototype.clear = function () {
    this.disposeASS(); this.original = index([]); this.assOriginal = index([]); this.translation = index([]); this.mode = 'off'; this.liveOriginal = ''; this.liveTranslation = ''; this.liveActive = false; this.update(0);
  };
  return { languages: languages, language: language, time: time, parse: parse, index: index, active: active, layoutASS: layoutASS, embeddedASS: embeddedASS, Overlay: Overlay };
}));

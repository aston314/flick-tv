/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
(function () {
  'use strict';
  var Model = window.FlickPlayerModel;
  var SmartSkip = window.FlickSmartSkip || (typeof require === 'function' ? require('./smart-skip.js') : null);
  var Selection = window.FlickSelection || (typeof require === 'function' ? require('./selection-mark.js') : null);
  var Loading = window.FlickLoading || (typeof require === 'function' ? require('./loading.js') : null);
  var RequestPolicy = window.FlickOnlineRequestPolicy || (typeof require === 'function' ? require('./online-request-policy.js') : null);
  // Language IDs are not country IDs. Use a fixed representative flag only for
  // existing choices; unknown future languages keep their readable text label.
  var subtitleFlagCountries = {
    chi:'cn',zht:'cn',eng:'gb',jpn:'jp',kor:'kr',fre:'fr',ger:'de',spa:'es',rus:'ru',ita:'it',
    por:'pt',pob:'br',dut:'nl',ara:'sa',tur:'tr',swe:'se',pol:'pl',vie:'vn',ell:'gr',hun:'hu',
    cze:'cz',rum:'ro',tha:'th',hin:'in',fin:'fi',dan:'dk',nor:'no',ind:'id',heb:'il',ukr:'ua',
    zh:'cn','zh-TW':'cn',en:'gb',ja:'jp',ko:'kr',fr:'fr',de:'de',es:'es'
  };
  function subtitleLanguageLabel(code, escapedLabel) {
    var country = Object.prototype.hasOwnProperty.call(subtitleFlagCountries, code) && subtitleFlagCountries[code];
    if (!country) return escapedLabel;
    return '<span class="subtitle-language-label"><img class="subtitle-language-flag" src="/ui/assets/subtitle-flags/' + country + '.svg" alt="" aria-hidden="true" draggable="false" width="28" height="21"><span>' + escapedLabel + '</span></span>';
  }
  // Compare local DOM values without layout reads. Node-local styles also avoid
  // CSSOM rounding (e.g. fractional percentages) triggering an identical write.
  function paintProperty(node, name, value) {
    if (node && node[name] !== value) node[name] = value;
  }
  function paintStyle(node, name, value) {
    if (!node) return;
    var styles = node.flickPaintStyles || (node.flickPaintStyles = {});
    if (styles[name] === value) return;
    styles[name] = value;
    if (node.style[name] !== value) node.style[name] = value;
  }
  function paintAttribute(node, name, value) {
    if (node && (!node.getAttribute || node.getAttribute(name) !== value)) node.setAttribute(name, value);
  }
  function paintClass(node, name, enabled) {
    if (!node || node.classList.contains && node.classList.contains(name) === enabled) return;
    if (node.classList.toggle) node.classList.toggle(name, enabled);
    else if (enabled) node.classList.add(name); else node.classList.remove(name);
  }
  function androidHost() {
    var app = window.FlickTVApp;
    if (!app) return false;
    if (typeof app.getPlatform === 'function') return app.getPlatform() === 'android';
    return typeof app.startupState === 'function'; // Existing Android shells before getPlatform.
  }
  function desktopHost() { return window.FlickDesktop === true; }
  function Player(element, options) {
    this.root = element; this.options = options; this.session = 0; this.menuGeneration = 0;
    this.item = null; this.video = null; this.hls = null; this.desktopMediaLease = ''; this.desktopMediaRequest = null; this.desktop = false; this.queue = []; this.model = Model.create();
    this.menu = ''; this.controlsAt = Date.now(); this.hiddenControls = false;
    this.fullscreen = false; this.loopA = null; this.loopB = null; this.repeat = false;
    this.runtime = { speed: 1, volume: 100, muted: false };
    this.scrub = null; this.seekPending = null; this.seekFeedback = null; this.stopScrub = null;
    this.episodeResolveRequest = null; this.episodeListRequest = null; this.episodeProgressRequest = null;
    this.episodeListRevision = 0; this.episodeResolveRevision = 0; this.episodeQueueCache = {}; this.episodeMenuChoices = []; this.episodeMenuQueue = [];
    this.torrentSeriesRequest = null; this.torrentSeriesRevision = 0; this.torrentSeasons = [];
    this.episodeMenuLoading = false; this.episodeMenuError = ''; this.episodeResolvePending = false; this.episodeAdvancePending = null;
    this.trimIntroPending = false; this.trimIntroHandled = false; this.trimOutroHandled = false; this.trimOutroArmed = false;
    this.historyAt = 0; this.subtitleName = ''; this.videoResolution = ''; this.audioTracks = []; this.videoTracks = []; this.qualitySelection = -1; this.subtitleTracks = []; this.chapters = []; this.externalSubtitleActive = false; this.activeImageSubtitleId = null;
    var self = this;
    window.FlickTVPlayerEvent = function (event, detail, session) {
      if (self.item && String(session) === String(self.session)) self.event(event, detail);
    };
    if (desktopHost() && window.FlickDesktopMPV) {
      var host=window.go && window.go.main && window.go.main.App;
      this.desktopMPV=new window.FlickDesktopMPV.Coordinator(host,window.FlickTVPlayerEvent,function(hash){
        options.request('/api/torrent/'+encodeURIComponent(hash)+'/release','POST',{},function(){});
      });
      if(window.runtime && window.runtime.EventsOn)window.runtime.EventsOn('flick:desktop-mpv',function(event){
        if(event)window.FlickTVPlayerEvent(event.name,event.detail,event.session);
      });
    }
    window.FlickTVPlayerTime = function (seconds, session) {
      if (self.item && (session == null || String(session) === String(self.session))) self.event('time', seconds);
    };
    window.FlickTVSetSubtitleText = function (text, ext) { return self.setSubtitleDocument(text, ext, 'auto', 'external'); };
    window.FlickTVSetTranslatedSubtitleText = function (text, ext) { if (!self.overlay) return 0; self.overlay.mode = 'bilingual'; return self.overlay.set(text, ext, true); };
    window.FlickTVClearSubtitles = function () { self.externalSubtitleActive = false; if (self.translator) self.translator.reset('',[]); if (self.overlay) self.overlay.clear(); };
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && !window.FlickDesktop && self.item) { self.clearScrub(); self.paintTimeline(); self.save(); self.pause(); }
    });
    window.addEventListener('pagehide', function () { self.save(); });
    this.timer = window.setInterval(function () { self.tick(); }, 250);
  }
  Player.prototype.getNativeBridge = function () { return this.nativeBridge || window.FlickTVApp; };
  Player.prototype.call = function (name, value) {
    var bridge=this.getNativeBridge();
    if (this.native && bridge && typeof bridge[name] === 'function') {
      if (value == null) bridge[name](); else bridge[name](value);
    }
  };
  Player.prototype.command = function (name, value) {
    var bridge=this.getNativeBridge();
    if (this.native && bridge && bridge.playerCommand) bridge.playerCommand(name, JSON.stringify(value));
  };
  Player.prototype.prefs = function () { return this.options.preferences(); };
  Player.prototype.restoreSubtitlePreferences = function () {
    var prefs=this.prefs();
    this.translationMode=['off','bilingual','translated'].indexOf(prefs.subtitleTranslationMode)>=0 ? prefs.subtitleTranslationMode : 'off';
    this.translationTarget=window.FlickTranslation.targets.some(function(target){return target[0]===prefs.subtitleTranslationTarget;}) ? prefs.subtitleTranslationTarget : 'zh';
    this.subtitleLanguageReturn='subtitle-download';
  };
  Player.prototype.persistSubtitlePreferences = function () {
    if(this.options.persistPreferences)this.options.persistPreferences();
  };
  Player.prototype.updateSubtitlePreferencesStatus = function () {
    if(this.menu!=='subtitle-settings' && !this.subtitleSettingsParent())return;
    var note=this.root.querySelector('[data-subtitle-preferences-status]'),retry=this.root.querySelector('[data-subtitle-preferences-retry]');
    if(!note)return;
    var status=this.options.preferenceStatus ? this.options.preferenceStatus() : {};
    paintProperty(note,'textContent',status.error ? flickText('本次已生效，但尚未保存。请重试。') : status.saving ? flickText('正在保存…') : flickText('自动记忆，下次播放沿用。'));
    paintProperty(note,'className',status.error ? 'menu-error' : 'menu-note');
    if(retry){
      paintProperty(retry,'hidden',!(status.error || !retry.hidden && status.saving));
      paintAttribute(retry,'aria-disabled',String(!!status.saving));
      var label=status.saving ? flickText('正在保存…') : flickText('重试保存'),busy=!!status.saving;
      if(retry.flickSaveLabel!==label || retry.flickSaveBusy!==busy){
        Loading.set(retry,label,busy);retry.flickSaveLabel=label;retry.flickSaveBusy=busy;
      }
      if(retry.hidden && this.options.currentFocus && this.options.currentFocus()==='subtitle-preferences-retry'){
        var first=this.root.querySelector('.player-menu .focusable:not([hidden]):not([disabled])');
        if(first)this.options.focus(first.getAttribute('data-focus'));
      }
    }
  };
  Player.prototype.uiLocale = function () {
    var value = typeof this.options.locale === 'function' ? this.options.locale() : this.options.locale;
    return value || (document.documentElement && document.documentElement.lang) || 'zh-Hans';
  };
  Player.prototype.readNativeDiagnostics = function () {
    try {
      var bridge = this.getNativeBridge();
      if (!this.native || !bridge || typeof bridge.playbackDiagnostics !== 'function') return null;
      var value = bridge.playbackDiagnostics();
      return typeof value === 'string' ? JSON.parse(value || '{}') : value;
    } catch (_) { return null; }
  };
  Player.prototype.diagnosticRows = function () {
    var d = this.readNativeDiagnostics(), rows = [];
    if (!d || !d.available) return [[flickText('状态'), d && d.reason || flickText('当前没有可读取的 Media3 播放诊断')]];
    var video = d.video || {}, audio = d.audio || {};
    function join(values) { return (values || []).filter(function (value) { return !!value; }).join(' · '); }
    function yesNo(value) { return value ? flickText('有') : flickText('无'); }
    rows.push([flickText('设备'), join([d.device, d.android ? 'Android ' + d.android : '']) || flickText('未知')]);
    rows.push([flickText('显示设备支持'), (d.displayHdrTypes || []).join('、') || d.displayHdrStatus || flickText('系统未报告 HDR 能力')]);
    rows.push([flickText('当前视频信号'), d.hdrSignalKnown ? (d.hdrSignalActive ? 'HDR · PQ / HLG' : 'SDR') : (d.sourceHdrHint ? flickText('清单标记 HDR · 轨道信息未报告') : flickText('轨道色彩信息未报告'))]);
    rows.push([flickText('片源标记'), d.sourceHdrHint ? flickText('清单标记 PQ / HDR') : (d.sourceFormat || flickText('在线视频')) + flickText(' · 未标记 HDR')]);
    rows.push([flickText('视频轨道'), join([video.codec || video.mime, video.width > 0 && video.height > 0 ? video.width + ' × ' + video.height : '', video.frameRate > 0 ? Math.round(video.frameRate * 100) / 100 + ' fps' : '']) || flickText('等待轨道信息')]);
    rows.push([flickText('色彩信息'), join([video.colorSpace, video.colorRange, video.colorTransfer]) || flickText('暂无色彩元数据')]);
    rows.push([flickText('HDR 静态元数据'), yesNo(video.hdrStaticInfo)]);
    rows.push([flickText('当前解码器'), d.videoDecoder || flickText('尚未报告')]);
    var candidates = (d.decoderCandidates || []).map(function (decoder) { return decoder.name + (decoder.hardware ? flickText('（硬件）') : flickText('（软件）')); });
    rows.push([flickText('设备可用解码器'), candidates.join('、') || flickText('未查询到')]);
    rows.push([flickText('视频输出'), (d.surface || flickText('未知')) + (d.surfaceGeneration ? flickText(' · 表面 #') + d.surfaceGeneration : '') + ' · ' + (d.firstFrame ? flickText('首帧已显示') : flickText('等待首帧'))]);
    rows.push([flickText('播放状态'), join([d.state, typeof d.positionMs === 'number' ? flickText('位置 ') + formatTime(d.positionMs / 1000) : '', typeof d.bufferedMs === 'number' ? flickText('已缓冲 ') + formatTime(d.bufferedMs / 1000) : '']) || this.model.phase]);
    if (audio.encoding) rows.push([flickText('音频输出'), join([audio.encoding, audio.offload ? flickText('卸载') : '', audio.tunneling ? flickText('隧道') : ''])]);
    if (d.error) rows.push([flickText('最近错误'), d.error]);
    return rows;
  };
  Player.prototype.diagnosticText = function () {
    return this.diagnosticRows().map(function (row) { return row[0] + '：' + row[1]; }).join('\n');
  };
  Player.prototype.diagnosticMarkup = function () {
    var escape = this.options.escape;
    return '<div class="player-diagnostic-rows">' + this.diagnosticRows().map(function (row) {
      return '<div class="player-diagnostic-row"><strong>' + escape(row[0]) + '</strong><span>' + escape(row[1]) + '</span></div>';
    }).join('') + '</div>';
  };
  Player.prototype.setFrameCover = function (visible) {
    var cover = this.root && this.root.querySelector('.player-frame-cover');
    paintProperty(cover,'hidden',!visible);
  };
  Player.prototype.needsFrameCover = function (item) { return !!(this.native && item && (this.desktop&&item.torrentId || item.player === 'media3' && !item.torrentId)); };
  Player.prototype.trackLabel = function (track) {
    return window.FlickTrackLabels ? window.FlickTrackLabels.label(track,this.uiLocale()) : track.display_label || track.title || track.language || (flickText('字幕轨道 ') + track.id);
  };
  function iconMarkup(name) {
    var paths = {
      close: '<path d="m18 6-12 12M6 6l12 12"/>',
      back: '<path d="M19 12H5m7 7-7-7 7-7"/>',
      retryPlay: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 12.5-3"/><path d="m10 9 5 3-5 3z" fill="currentColor" stroke="none"/>',
      rewind: '<path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5M12 8v8m-2-2 2 2 2-2"/>',
      play: '<path d="m8 5 11 7-11 7z" fill="currentColor" stroke="none"/>',
      pause: '<path d="M8 5h3v14H8zM15 5h3v14h-3z" fill="currentColor" stroke="none"/>',
      forward: '<path d="M21 12a9 9 0 1 1-2.6-6.4L21 8"/><path d="M21 3v5h-5M12 8v8m-2-2 2 2 2-2"/>',
      episodes: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M10 9v11M3 14h7M15 12l4 2.5-4 2.5z"/>',
      previous: '<path d="M19 5v14l-10-7z" fill="currentColor" stroke="none"/><path d="M5 5v14"/>',
      mini: '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="12" y="11" width="6" height="5" rx="1" fill="currentColor" stroke="none"/>',
      next: '<path d="M5 5v14l10-7z" fill="currentColor" stroke="none"/><path d="M19 5v14"/>',
      quality: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M7 15v-3m5 3V9m5 6V7"/>',
      speed: '<path d="M4.9 19a9 9 0 1 1 14.2 0"/><path d="m12 13 4-5M7 17h10"/>',
      subtitles: '<path d="M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z"/><path d="M6 11h5m2 0h5M6 15h3m2 0h7"/>',
      subtitleDownload: '<path d="M13 19H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v3M6 9h4m3 0h5M6 13h7M19 13v8m-3-3 3 3 3-3"/>',
      subtitleSettings: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M10 9H8a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h2M18 9h-2a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h2"/>',
      subtitleLanguage: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M5 7h14M5 17h14"/>',
      subtitleSize: '<path d="m3 19 6-14 6 14M5 15h8M15 19l3.5-8 3.5 8M16.5 16.5h4"/>',
      subtitleDelay: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2.5"/>',
      subtitleTranslate: '<path d="M3 5h11M8.5 3v2M5 8c1.5 4 4 6 8 8M12 5c-1 5-4 9-9 12M14 21l4-10 4 10M15.5 17.5h5"/>',
      subtitleTarget: '<path d="M13 5h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-5l-4 3v-3M3 11h11m-4-4 4 4-4 4M17 9h1m-1 4h1"/>',
      subtitleOrder: '<path d="M7 5v14m-4-4 4 4 4-4M7 5l-4 4m4-4 4 4M15 8h6M15 11h4M15 16h6M15 19h4"/>',
      back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
      more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
      fullscreen: '<path d="M8 3H5a2 2 0 0 0-2 2v3m13-5h3a2 2 0 0 1 2 2v3M3 16v3a2 2 0 0 0 2 2h3m13-5v3a2 2 0 0 1-2 2h-3"/>',
      exitFullscreen: '<path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3m13-5h-3a2 2 0 0 0-2 2v3"/>',
      retry: '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.5 9A7 7 0 0 1 18 6l2 2M4 16l2 2a7 7 0 0 0 12.5-3"/>',
      trim: '<path d="M3 12h5m8 0h5"/><rect x="8" y="6" width="8" height="12" rx="2"/><path d="M12 9v6"/>',
      trimEnd: '<path d="M4 12h14m-5-5 5 5-5 5M20 5v14"/>',
      trimStart: '<path d="M20 12H6m5-5-5 5 5 5M4 5v14"/>',
      chevronLeft: '<path d="m15 5-7 7 7 7"/>',
      chevronRight: '<path d="m9 5 7 7-7 7"/>'
    };
    return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || paths.more) + '</g></svg>';
  }
  // Decorate setting text instead of replacing the button contents or action.
  function subtitleSettingLabel(icon, label) {
    return '<span class="subtitle-setting-label"><span class="subtitle-setting-icon player-icon" aria-hidden="true">' + iconMarkup(icon) + '</span><span>' + label + '</span></span>';
  }
  // The row owns activation and focus. The switch is only a visual, so
  // TV remotes and desktop input continue to use the same single button.
  function stateSwitch(enabled) {
    return '<span class="state-switch' + (enabled ? ' is-on' : '') + '" aria-hidden="true"><span class="state-switch-thumb">' +
      (enabled ? '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 8 2.5 2.5L12 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' : '') +
      '</span></span>';
  }
  function switchRow(label, enabled, note) {
    return '<span class="state-switch-row"><span class="state-switch-copy"><span>' + label + '</span>' +
      (note ? '<span class="subtitle-action-note">' + note + '</span>' : '') + '</span>' + stateSwitch(enabled) + '</span>';
  }
  function subtitleDelayValue(delay) {
    var value = Number(delay) || 0;
    return (value > 0 ? '+' : '') + value.toFixed(1) + flickText(' 秒');
  }
  function subtitleDelayRow(delay) {
    return '<span class="state-switch-row subtitle-delay-inline"><span class="state-switch-copy">' +
      subtitleSettingLabel('subtitleDelay', flickText('字幕延迟')) +
      '<span class="subtitle-action-note"><span class="subtitle-delay-hint">' + flickText('左右键 ±0.1 秒') + '</span><span class="subtitle-delay-hint">' + flickText('正数延后，负数提前') + '</span></span></span>' +
      '<span class="episode-trim-time"><span class="episode-trim-arrow subtitle-delay-step" aria-hidden="true" data-subtitle-delay-step="-0.1">' + iconMarkup('chevronLeft') + '</span>' +
      '<span class="subtitle-delay-inline-value" data-inline-subtitle-delay>' + subtitleDelayValue(delay) + '</span>' +
      '<span class="episode-trim-arrow subtitle-delay-step" aria-hidden="true" data-subtitle-delay-step="0.1">' + iconMarkup('chevronRight') + '</span></span></span>';
  }
  Player.prototype.paintButton = function (button, label, icon) {
    if (!button) return;
    paintAttribute(button,'aria-label',label);
    if (button.getAttribute('title') != null) button.removeAttribute('title');
    if (button.getAttribute('data-icon') !== icon) {
      button.setAttribute('data-icon', icon);
      button.innerHTML = '<span class="player-icon" aria-hidden="true">' + iconMarkup(icon) + '</span>';
    }
  };
  Player.prototype.button = function (id, text, action, extra) {
    var icons = { close: 'close', 'menu-close': 'close', rewind: 'rewind', toggle: 'pause', forward: 'forward', previous: 'previous', next: 'next', mini: 'mini', pip: 'mini', 'mini-stop':'close', episodes: 'episodes', speed: 'speed', quality: 'quality', subtitles: 'subtitles', 'subtitle-download': 'subtitleDownload', 'subtitle-settings': 'subtitleSettings', 'subtitle-settings-back': 'back', 'episode-trim': 'trim', more: 'more', fullscreen: 'fullscreen', retry: 'retry' };
    var icon = icons[action];
    var safe = String(text).replace(/<[^>]*>/g, '').replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    var content = icon ? '<span class="player-icon" aria-hidden="true">' + iconMarkup(icon) + '</span>' : text;
    return '<button type="button" class="player-button focusable' + (icon ? ' player-icon-button' : '') + '" data-focus="' + id + '" data-player-action="' + action + '" aria-label="' + safe + '" ' + (icon ? 'data-icon="' + icon + '"' : '') + ' ' + (extra || '') + '>' + content + '</button>';
  };
  Player.prototype.errorActionButton = function (id, label, icon, action) {
    return '<button type="button" class="player-button focusable player-error-action" data-focus="' + id + '" data-player-action="' + action + '" aria-label="' + label + '"><span class="player-error-action-content"><span class="player-icon" aria-hidden="true">' + iconMarkup(icon) + '</span><span class="player-error-action-label">' + label + '</span></span></button>';
  };
  Player.prototype.open = function (item, queue) {
    var self = this, returnFocus = this.item ? this.returnFocus : this.options.currentFocus();
    if (item && item.onlinePlayback && !item.source) {
      this.resolveOnlineEpisode(item, queue || this.queue, false);
      return;
    }
    if (item.torrentId && this.options.prepare) {
      this.close(true, item); this.returnFocus = returnFocus;
      this.options.prepare(item, queue || [item], function () { self.present(item, queue, returnFocus); }, returnFocus);
      return;
    }
    this.present(item, queue, returnFocus);
  };
  Player.prototype.present = function (item, queue, returnFocus) {
    var self = this;
    this.close(true, item); this.returnFocus = returnFocus; this.item = item; this.queue = queue || [item];
    this.episodeQueueCache = {}; this.episodeMenuChoices = []; this.episodeMenuQueue = [];
    this.torrentSeasons = [];
    this.episodeMenuLoading = false; this.episodeMenuError = ''; this.episodeResolvePending = false; this.episodeAdvancePending = null;
    var subtitleContext = item.subtitleContext || {}, route = item.onlinePlayback || null;
    this.trimSeriesId = Model.isTMDBSeries(subtitleContext) ? String(Number(subtitleContext.tmdbId)) : '';
    this.trimSettings = Model.episodeTrim(this.prefs(), this.trimSeriesId);
    this.trimIntroPending = false; this.trimIntroHandled = false; this.trimOutroHandled = false; this.trimOutroArmed = false;
    this.episodeMenuSeason = Number(subtitleContext.season) || 0;
    if (route && subtitleContext.kind === 'tv') {
      if (this.queue.onlineEpisodeQueue && Number(this.queue.onlineEpisodeSeason) === this.episodeMenuSeason) {
        var savedChoices = this.queue.onlineEpisodeChoices || this.queue;
        this.episodeQueueCache[this.episodeMenuSeason] = { choices: savedChoices, queue: this.queue, progressLoaded: false };
        this.episodeMenuChoices = savedChoices; this.episodeMenuQueue = this.queue;
      } else this.queue = [item];
    } else if (route && subtitleContext.kind === 'movie') this.queue = [item];
    else if (item.torrentId && subtitleContext.kind === 'tv' && this.queue.torrentEpisodeQueue) {
      var torrentSeasonQueue = Model.torrentEpisodeQueue(item, this.queue, this.episodeMenuSeason);
      this.queue = torrentSeasonQueue;
      this.episodeQueueCache[this.episodeMenuSeason] = { choices: torrentSeasonQueue, queue: torrentSeasonQueue, progressLoaded: true };
      this.episodeMenuChoices = torrentSeasonQueue; this.episodeMenuQueue = torrentSeasonQueue;
    }
    this.model = Model.create(); this.model.speed = this.runtime.speed; this.model.volume = this.runtime.volume; this.model.muted = this.runtime.muted; this.loopA = null; this.loopB = null; this.repeat = false;
    this.nativeTracksSnapshot = null; this.chaptersSnapshot = null;
    this.audioTracks = []; this.videoTracks = []; this.qualitySelection = -1; this.subtitleTracks = []; this.chapters = []; this.subtitleName = ''; this.videoResolution = ''; this.externalSubtitleActive = false; this.activeImageSubtitleId = null; this.historyAt = 0; this.posterAttemptAt = 0; this.posterAttempts = 0; this.posterSaved = !!item.posterUrl;
    this.downloadedSubtitles = []; this.activeDownloadId = null;
    this.passiveTracks = []; this.journalTracks = []; this.passiveUnsupported = []; this.passiveState = ''; this.nativeSubtitleTracks = []; this.rawNativeSubtitles = []; this.nativeSubtitleSelection = null; this.cachedSubtitleTrack = null; this.fallbackNativeId = null; this.fallbackToken = ''; this.passiveDocument = ''; this.passiveRevision = -1; this.passivePollAt = 0; this.passiveUrgentAt=0;this.passiveUrgentQueued=false;this.subtitleChosen = false; this.autoSubtitleSelection = null; this.autoSubtitleMetadataReady = false; this.trackLocale = this.uiLocale();
    this.subtitleOwner = Date.now().toString(36) + '-' + this.session + '-' + Math.random().toString(36).slice(2);
    this.restoreSubtitlePreferences();
    this.downloadLanguage = window.FlickSubtitles.language(this.prefs().subtitleLanguages).code;
    this.subtitleQuery = (item.subtitleContext || {}).title || item.query || item.title;
    var mediaTitle = window.FlickMediaPresentation ? window.FlickMediaPresentation.displayTitle(item) : item.title;
    this.desktop = desktopHost();
    this.native = window.FlickDesktopMPV ? window.FlickDesktopMPV.useNative(this.desktop,item,window.FlickTVApp) : this.desktop ? !!item.torrentId : !!(window.FlickTVApp && window.FlickTVApp.openSourceSession);
    this.nativeBridge = this.desktop && item.torrentId && this.desktopMPV ? this.desktopMPV.bridge(this.session) : null;
    this.android = !this.desktop && androidHost();
    this.miniAvailable=!!(this.desktop && window.FlickDesktopLayout && typeof window.FlickDesktopLayout.supportsMini==='function' && window.FlickDesktopLayout.supportsMini(window.runtime));
    this.desktopMini=!!(this.miniAvailable && this.desktopPlaybackWindow && this.desktopPlaybackWindow.miniActive());
    var source = item.torrentId ? '/api/torrent/media/' + encodeURIComponent(item.torrentId) + '?index=' + item.index : item.source;
    this.source = source;
    this.smartSkipState = { consumed:{}, autoBlocked:{}, userSeeks:[], key:'', ranges:null };
    var b = this.button.bind(this), step = this.prefs().seekStep;
    this.root.innerHTML = '<div class="player-panel" tabindex="-1"><div class="player-surface">' +
      (this.native ? '' : '<video class="html-video" playsinline preload="metadata" crossorigin="anonymous"></video>') + '</div>' +
      '<div class="player-frame-cover"' + (this.needsFrameCover(item) ? '' : ' hidden') + ' aria-hidden="true"></div>' +
      '<div class="player-header"><div><strong>' + this.options.escape(mediaTitle) + '</strong><span class="player-subheading"><span data-player-subheading>' + this.options.escape(Model.videoSubheading(item.meta, this.videoResolution)) + '</span><span class="player-stream-stats" data-player-stream-stats hidden></span></span></div>' + (this.android || this.desktop ? '' : b('player-close', flickText('返回'), 'close')) + '</div>' +
      '<div class="player-loading is-visible" role="status"><div class="loading-spinner"></div><span data-loading-text>' + (item.torrentId ? flickText('等待首个已验证片段') : flickText('正在准备播放')) + '</span><span class="player-buffer-detail"></span></div>' +
      flickText('<div class="player-error" hidden><strong>播放失败</strong><p data-player-error></p><div class="player-error-actions">') + this.errorActionButton('player-retry', flickText('重新播放'), 'retryPlay', 'retry') + this.errorActionButton('player-error-close', flickText('返回'), 'back', 'close') + '</div></div>' +
      '<div class="subtitle-overlay"><canvas hidden></canvas><div class="subtitle-text"><div data-subtitle-primary></div><div class="subtitle-secondary" data-subtitle-secondary></div></div></div>' +
      '<div class="player-bottom">' + this.smartSkipMarkup() + flickText('<div class="player-actions"><div class="player-status"><span data-player-state>准备中</span><span data-loop-label></span><span data-subtitle-name></span></div>') +
      flickText('<div class="player-timeline"><span data-position>00:00</span><div class="player-seek-wrap"><div class="player-seek-preview" data-seek-preview aria-hidden="true" hidden></div><div class="player-seek-track" aria-hidden="true"><span class="player-trim-intro" data-trim-intro></span><span class="player-trim-outro" data-trim-outro></span><div class="player-seek-fill" data-seek-fill></div></div><input class="player-seek focusable" data-focus="player-seek" type="range" min="0" max="1000" step="1" value="0" aria-label="播放进度"></div><span data-duration>00:00</span></div>') +
      '<div class="player-controls">' + b('player-rewind', '↶ ' + step + flickText(' 秒'), 'rewind') + (this.desktop ? b('player-previous',flickText('上一集'),'previous') : '') + b('player-toggle', flickText('暂停'), 'toggle', 'class-extra="primary"') + b('player-forward', step + flickText(' 秒 ↷'), 'forward') +
      b('player-next', flickText('下一集'), 'next') + (this.isEpisodePlayback() ? b('player-episodes', flickText('选集'), 'episodes') : '') + '<span class="player-control-space"></span>' + (item.player === 'media3' && !item.torrentId && (!this.desktop || item.format === 'hls') ? b('player-quality', flickText('清晰度'), 'quality') : '') + b('player-speed', '1×', 'speed') + b('player-subtitles', flickText('选择字幕'), 'subtitles') + b('player-subtitle-download', flickText('下载字幕'), 'subtitle-download') + b('player-subtitle-settings', flickText('字幕设置'), 'subtitle-settings') + (this.trimSeriesId ? b('player-episode-trim', flickText('片头片尾'), 'episode-trim') : '') + b('player-more', flickText('更多'), 'more') + (this.miniAvailable ? b('player-mini', flickText('小窗播放'), 'mini') + b('player-mini-stop',flickText('结束播放'),'mini-stop') : '') + (this.desktop ? flickText('<input class="mini-volume focusable" data-focus="mini-volume" type="range" min="0" max="100" step="1" aria-label="音量" value="')+this.model.volume+'">' : '') + (this.native || this.desktop ? '' : b('player-fullscreen', flickText('全屏'), 'fullscreen')) + '</div></div></div>' +
      '<div class="player-menu" hidden role="dialog" aria-modal="true"></div></div>';
    this.smartSkipButton=this.root.querySelector('[data-focus="player-smart-skip"]');
    this.smartSkipLabel=this.smartSkipButton && this.smartSkipButton.querySelector('[data-smart-skip-label]');
    this.root.hidden = false; this.root.classList.toggle('native-player-active', this.native);
    document.documentElement.classList.toggle('native-playing', this.native);
    this.overlay = new window.FlickSubtitles.Overlay(this.root.querySelector('.subtitle-overlay'), this.options.toast);
    this.overlay.delay = this.prefs().subtitleDelay;
    this.overlay.configure(true, this.miniSubtitleSize());
    this.overlay.setOrder(this.prefs().subtitleOrder);
    this.translator = new window.FlickTranslation.Controller({
      request: this.options.request,
      stream: window.FlickTranslationStream && window.FlickTranslationStream.request,
      rescan: function(){self.pollEmbedded(true,true);},
      update: function (cues, mode) { if (self.overlay) self.overlay.setTranslations(cues, mode); },
      original: function(cues,track) { if(self.overlay && self.cachedSubtitleTrack===track.id){self.overlay.setEmbedded(cues,track);self.overlay.update(self.model.position);} },
      status: function () { self.updateTranslationStatus(); }
    });
    this.translator.configure(this.translationMode || 'off', this.translationTarget || 'zh'); this.subtitlePollAt = 0;
    this.updateNextButton();
    this.root.querySelector('.player-panel').addEventListener('mousemove', function (event) {
      // The independently visible suggestion must not jump upward when a
      // desktop pointer reaches it while the main controls are hidden.
      if (self.hiddenControls && self.smartSkipButton && self.smartSkipButton.contains(event.target)) return;
      self.showControls();
    });
    this.root.querySelector('.player-surface').addEventListener('click', function () { if (self.hiddenControls) { self.showControls(); self.options.focus('player-toggle'); } else self.toggle(); });
    this.root.querySelector('.player-surface').addEventListener('dblclick', function () { if (!self.native && !self.desktop) self.setFullscreen(!self.fullscreen); });
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-player-action]'), function (button) {
      button.addEventListener('click', function () { self.action(this.getAttribute('data-player-action')); });
    });
    this.bindSeek();
    var miniVolume=this.root.querySelector('.mini-volume');
    if(miniVolume)miniVolume.addEventListener('input',function(){
      self.showControls();var value=Number(this.value);
      self.model.volume=value;self.runtime.volume=value;
      if(self.video)self.video.volume=value/100;else self.command('volume',value);
    });
    this.applyMiniUI(this.desktopMini);
    this.setFullscreen(true); this.showControls(); this.resize();
    var at = this.prefs().resume ? Model.resume(Number(item.position) || 0, Number(item.duration) || 0, item.completed) : 0;
    this.smartSkipState.resumeAt=at;
    this.trimIntroPending = !!(this.trimSeriesId && this.trimSettings.skipIntro && this.trimSettings.introEndSeconds > 0 && at <= 0.1);
    this.trimIntroHandled = !this.trimIntroPending;
    this.trimOutroArmed = !!(this.trimSeriesId && this.trimSettings.skipOutro && this.trimSettings.outroStartSeconds > 0 && at < this.trimSettings.outroStartSeconds);
    if (route && subtitleContext.kind === 'tv' && !this.queue.onlineEpisodeQueue) this.loadEpisodeSeason(this.episodeMenuSeason, false);
    else if (route && subtitleContext.kind === 'tv') {
      var activeEpisodeCache = this.episodeQueueCache[this.episodeMenuSeason];
      if (activeEpisodeCache) {
        this.episodeListRevision = (this.episodeListRevision || 0) + 1;
        this.loadEpisodeProgress(this.episodeMenuSeason, activeEpisodeCache, item, this.session, this.episodeListRevision);
      }
    }
    if (item.torrentId && subtitleContext.kind === 'tv' && this.queue.torrentEpisodeQueue) this.loadEpisodeSeason(this.episodeMenuSeason, false, true);
    if (item.torrentId && subtitleContext.kind === 'tv' && this.queue.torrentEpisodeQueue) this.loadTorrentSeasons();
    if (route && subtitleContext.kind === 'movie') this.episodeMenuChoices = [item];
    this.paintEpisodeTrimMarkers();
    if (!source) { this.event('failed', flickText('没有可播放的视频，请先选择 Torrent 中的视频文件')); return; }
    if (this.native) {
      if (!this.openNative(source, mediaTitle, at)) return;
      this.command('speed', this.runtime.speed);
      if (item.player !== 'media3') this.command('volume', this.runtime.volume);
      this.command('mute', this.runtime.muted);
    }
    else if (this.desktop) this.prepareDesktopMedia(source, at);
    else this.attachVideo(source, at);
    this.pollEmbedded(true);
    this.restoreCachedTracks();
    this.options.focus('player-toggle');
  };
  Player.prototype.openNative = function (source, title, at) {
    var bridge = this.getNativeBridge(), item = this.item;
    if(!bridge || !bridge.openSourceSession || this.desktop&&!this.nativeBridge){this.event('failed',flickText('当前安装包缺少桌面 libmpv 播放组件'));return false;}
    if (item.player === 'media3' && !item.torrentId) {
      if (!bridge.openSourceSessionWithOptions) { this.event('failed',flickText('请更新应用后使用在线视频播放器')); return false; }
      bridge.openSourceSessionWithOptions(source,title,String(this.session),at,JSON.stringify({player:'media3',format:item.format,hdr:!!item.hdr,providerId:item.onlinePlayback&&item.onlinePlayback.providerId||'',headers:item.headers || {}}));
    } else bridge.openSourceSession(source,title,String(this.session),at);
    return true;
  };
  Player.prototype.prepareDesktopMedia = function (source, at) {
    var self=this, session=this.session, headers=this.item&&this.item.headers||{};
    this.desktopMediaRequest=this.options.request('/api/player/desktop-media','POST',{source:source,headers:headers},function(error,result){
      self.desktopMediaRequest=null;
      if(self.session!==session)return;
      if(error||!result||!result.source){self.event('failed',error&&flickText(error.message)||flickText('无法准备桌面视频源'));return;}
      self.desktopMediaLease=result.lease||'';
      self.source=result.source;
      self.attachVideo(result.source,at);
    });
  };
  Player.prototype.isOnlineEpisodePlayback = function () {
    var context = this.item && this.item.subtitleContext || {};
    return !!(this.item && this.item.onlinePlayback && context.kind === 'tv' && Number(context.tmdbId) > 0 && Number(context.season) >= 0 && Number(context.episode) > 0);
  };
  Player.prototype.isEpisodePlayback = function () {
    return this.isOnlineEpisodePlayback() || !!(this.item && this.item.torrentId && this.queue && this.queue.torrentEpisodeQueue && this.item.subtitleContext && this.item.subtitleContext.kind === 'tv');
  };
  Player.prototype.previousQueueItem = function () {
    var queue=this.queue||[],index=-1;
    for(var i=0;i<queue.length;i++)if(this.item&&queue[i].id===this.item.id){index=i;break;}
    return index>0&&!queue[index-1].upcoming?queue[index-1]:null;
  };
  Player.prototype.updateNextButton = function () {
    var button = this.root && this.root.querySelector('[data-player-action="next"]');
    paintProperty(this.root&&this.root.querySelector('[data-player-action="previous"]'),'disabled',!this.previousQueueItem());
    paintProperty(button,'disabled',!Model.next(this.queue || [], this.item && this.item.id) && !this.isOnlineEpisodePlayback() && !(this.isEpisodePlayback() && this.options.request));
  };
  Player.prototype.isTMDBSeries = function () {
    return !!(this.item && Model.isTMDBSeries(this.item.subtitleContext || {}));
  };
  Player.prototype.episodeTrimSettings = function () {
    return Model.episodeTrim(this.prefs(), this.trimSeriesId);
  };
  Player.prototype.saveEpisodeTrim = function (value, changedField) {
    if (!this.isTMDBSeries() || !this.trimSeriesId) return false;
    value = Model.normalizeEpisodeTrim(value);
    if (value.introEndSeconds && value.outroStartSeconds && value.introEndSeconds >= value.outroStartSeconds) {
      if (changedField === 'introEndSeconds') { value.outroStartSeconds = 0; value.skipOutro = false; }
      else { value.introEndSeconds = 0; value.skipIntro = false; }
      if (this.options.toast) this.options.toast(flickText('片头结束点和片尾开始点重叠，已清除另一处设置'));
    }
    var preferences = this.prefs(), trims = {}, current = preferences.episodeTrims || {};
    Object.keys(current).forEach(function (key) { if (/^[1-9][0-9]{0,9}$/.test(key)) trims[key] = current[key]; });
    trims[this.trimSeriesId] = value;
    preferences.episodeTrims = trims;
    this.trimSettings = value;
    if (this.options.persistPreferences) this.options.persistPreferences();
    this.paintEpisodeTrimMarkers();
    this.paintSmartSkip();
    return true;
  };
  Player.prototype.paintEpisodeTrimMarkers = function () {
    if (!this.root || !this.root.querySelector) return;
    var duration = Number(this.model && this.model.duration) || 0;
    var markers = Model.episodeTrimMarkers(this.trimSettings || this.episodeTrimSettings(), duration);
    var state = this.smartSkipState;
    if (SmartSkip && state && this.item && this.options && this.options.preferences &&
        SmartSkip.same(state.identity,SmartSkip.identity(this.item.subtitleContext,duration))) {
      var smartMarkers=SmartSkip.markers(state.ranges,duration,this.prefs(),this.trimSeriesId);
      markers.intro=markers.intro||smartMarkers.intro;markers.outro=markers.outro||smartMarkers.outro;
    }
    function paint(node, range) {
      if (!node) return;
      paintStyle(node,'display',range ? 'block' : 'none');
      paintStyle(node,'left',range ? range.left + '%' : '0%');
      paintStyle(node,'width',range ? range.width + '%' : '0%');
    }
    paint(this.root.querySelector('[data-trim-intro]'), markers.intro);
    paint(this.root.querySelector('[data-trim-outro]'), markers.outro);
  };
  Player.prototype.smartSkipMarkup = function () {
    return '<button type="button" class="player-button focusable player-smart-skip" data-focus="player-smart-skip" data-player-action="smart-skip" hidden disabled><span class="player-icon" aria-hidden="true">' + iconMarkup('next') + '</span><span data-smart-skip-label></span></button>';
  };
  Player.prototype.cancelSmartSkip = function () {
    var state = this.smartSkipState;
    this.smartSkipState = null;
    if (state && state.request && state.request.abort) state.request.abort();
  };
  Player.prototype.smartAutoEnabled = function () {
    return !!(this.options && this.options.preferences && this.prefs().smartAutoSkip===true);
  };
  Player.prototype.smartSkipCandidate = function (automatic) {
    var state = this.smartSkipState;
    if (!SmartSkip || !state || !this.item || this.menu || this.scrub || this.seekPending ||
        this.episodeResolvePending || this.desktopMini && !automatic || this.repeat || this.loopA != null ||
        !this.options || !this.options.preferences) return null;
    var identity = SmartSkip.identity(this.item.subtitleContext,this.model.duration);
    return SmartSkip.same(identity,state.identity) ? SmartSkip.active(state.ranges,this.model,state.consumed,this.prefs(),this.trimSeriesId) : null;
  };
  Player.prototype.smartSkipActive = function () {
    return this.smartAutoEnabled() ? null : this.smartSkipCandidate();
  };
  Player.prototype.checkSmartAutoSkip = function () {
    if (!this.smartAutoEnabled() || !this.smartSkipCandidate(true) || document.hidden) return false;
    var state=this.smartSkipState,action=SmartSkip.automatic(state.ranges,this.model,state,this.prefs(),this.trimSeriesId);
    if(!action)return false;
    // Mark before entering seek/render callbacks, and never re-arm on rewind.
    state.consumed[action.kind]=true;
    this.seek(action.target,true);
    return true;
  };
  Player.prototype.paintSmartSkip = function () {
    var button = this.smartSkipButton;
    if (!button) return;
    var active = this.smartSkipActive();
    if (!active && !button.hidden && document.activeElement === button && !this.menu && this.options.focus) this.options.focus('player-toggle');
    paintProperty(button,'hidden',!active);
    paintProperty(button,'disabled',!active);
    // Reserve the left action lane only during the actual suggestion interval.
    paintClass(this.root,'has-smart-skip',!!active);
    if (active) {
      var label = (active.verified ? '' : flickText('建议')) + (active.kind === 'intro' ? flickText('跳过片头') : flickText('跳过片尾'));
      paintProperty(this.smartSkipLabel,'textContent',label);
      paintAttribute(button,'aria-label',label);
    }
  };
  Player.prototype.updateSmartSkip = function () {
    var state = this.smartSkipState, self = this, model = this.model;
    if (!SmartSkip || !state || !this.item || !model || !model.firstFrame || !this.options.request) return;
    if (SmartSkip.manual(this.prefs(),this.trimSeriesId,'intro') && SmartSkip.manual(this.prefs(),this.trimSeriesId,'outro')) { this.paintSmartSkip(); return; }
    var identity = SmartSkip.identity(this.item.subtitleContext,model.duration);
    if (!identity) { this.paintSmartSkip(); return; }
    if (!SmartSkip.same(state.identity,identity)) {
      // A native player may refine its duration once after opening. Never poll
      // providers on every time/duration event.
      if ((state.attempts || 0)>=2) { this.paintSmartSkip(); return; }
      state.attempts=(state.attempts||0)+1;
      var oldRequest=state.request;
      state.key = identity.key; state.identity=identity;
      if (oldRequest && oldRequest.abort) oldRequest.abort();
      state.ranges = null; state.request = null;
      this.paintEpisodeTrimMarkers();
      var now = Date.now();
      // Per-player bounded, non-persistent episode+duration cache.
      var cache = this.smartSkipCache || (this.smartSkipCache = []);
      var match = cache.filter(function(entry){return entry.key === identity.key && now-entry.at < 15*60*1000;})[0];
      if (match) { state.ranges = match.ranges; this.paintEpisodeTrimMarkers(); }
      else {
        var session = this.session;
        state.request = this.options.request(identity.path,'GET',null,function(error,result){
          if (self.session !== session || self.smartSkipState !== state || state.key !== identity.key) return;
          state.request = null;
          if (!error && result && typeof result === 'object') {
            state.ranges = result;
            cache.push({key:identity.key,at:Date.now(),ranges:result});
            if(cache.length>24)cache.shift();
          }
          self.paintEpisodeTrimMarkers();
          self.paintSmartSkip();
        });
      }
    }
    this.paintSmartSkip();
    this.checkSmartAutoSkip();
  };
  Player.prototype.applySmartSkip = function () {
    var active = this.smartSkipActive();
    if (!active) return false;
    this.smartSkipState.consumed[active.kind] = true;
    this.paintSmartSkip();
    this.seek(active.end);
    return true;
  };
  Player.prototype.episodeTrimMenuBody = function () {
    var b = this.button.bind(this), settings = this.episodeTrimSettings(), known = this.model.duration > 0;
    function row(id, title, point, enabled, field, action) {
      var state = enabled ? flickText('开启') : flickText('关闭'), value = point > 0 ? formatTime(point) : flickText('未设置');
      var label = title + '，' + value + flickText('，自动') + state + flickText('；左右键调整 5 秒');
      var time = '<span class="episode-trim-time" aria-hidden="true"><span class="episode-trim-arrow">' + iconMarkup('chevronLeft') + '</span><span class="episode-trim-value">' + value + '</span><span class="episode-trim-arrow">' + iconMarkup('chevronRight') + '</span></span>';
      return b(id, '<span class="episode-trim-row"><span class="episode-trim-copy"><strong>' + title + flickText('</strong><small>左右键调整 5 秒</small></span><span class="episode-trim-controls">') + time + stateSwitch(enabled) + '</span></span>', action, 'aria-label="' + label + '" aria-pressed="' + enabled + '" data-trim-field="' + field + '"');
    }
    function mark(id, label, icon) {
      return b(id, '<span class="episode-trim-mark-content"><span class="player-icon" aria-hidden="true">' + iconMarkup(icon) + '</span><span>' + label + '</span></span>', id, known ? '' : 'disabled aria-disabled="true"');
    }
    var smartEnabled=this.smartAutoEnabled(),smartState=smartEnabled?flickText('开启'):flickText('关闭');
    var smartRow=b('episode-trim-smart-auto','<span class="episode-trim-row"><span class="episode-trim-copy"><strong>' + flickText('智能自动跳过片头片尾') + '</strong><small>' + flickText('全局生效 · 仅高可信区间') + '</small></span><span class="episode-trim-controls">' + stateSwitch(smartEnabled) + '</span></span>','episode-trim-smart-auto',flickText('aria-label="智能自动跳过片头片尾，')+smartState+'" aria-pressed="'+smartEnabled+'"');
    return smartRow+flickText('<p class="menu-note episode-trim-scope">手动时间点对本剧所有季集生效。</p>') +
      row('episode-trim-intro-toggle', flickText('自动跳过片头'), settings.introEndSeconds, settings.skipIntro, 'introEndSeconds', 'episode-trim-intro-toggle') +
      row('episode-trim-outro-toggle', flickText('自动跳过片尾'), settings.outroStartSeconds, settings.skipOutro, 'outroStartSeconds', 'episode-trim-outro-toggle') +
      mark('episode-trim-mark-intro', flickText('把当前位置设为片头结束点'), 'trimEnd') +
      mark('episode-trim-mark-outro', flickText('把当前位置设为片尾开始点'), 'trimStart');
  };
  Player.prototype.checkEpisodeTrim = function (previousPosition) {
    var model = this.model || {};
    if (!this.isTMDBSeries() || this.scrub || !model.firstFrame) return false;
    var settings = this.trimSettings = this.episodeTrimSettings();
    var position = Number(model.position) || 0, duration = Number(model.duration) || 0;
    if (settings.skipIntro && this.trimIntroPending) {
      var target = Model.episodeIntroSkipTarget(settings, position, duration, {
        pending: this.trimIntroPending, resumed: false,
        firstFrame: model.firstFrame, phase: model.phase
      });
      if (target != null) {
        this.trimIntroPending = false; this.trimIntroHandled = true;
        this.seek(target); return true;
      }
      if (model.phase === 'playing' && duration > 0 && position >= settings.introEndSeconds) {
        this.trimIntroPending = false; this.trimIntroHandled = true;
      }
    }
    if (!settings.skipOutro || settings.outroStartSeconds <= 0 || duration <= settings.outroStartSeconds) return false;
    if (position < settings.outroStartSeconds) {
      this.trimOutroArmed = true; this.trimOutroHandled = false; return false;
    }
    var next = Model.next(this.queue || [], this.item.id) || this.nextEpisodeSeason((this.item.subtitleContext || {}).season) != null || this.isEpisodePlayback() && !this.isOnlineEpisodePlayback() && !!this.options.request;
    if (this.trimOutroHandled || model.phase !== 'playing' || !next || this.repeat || !Model.shouldSkipEpisodeOutro(settings, previousPosition, position, duration, { playing: true, hasNext: true, scrubbing: !!this.scrub, armed: this.trimOutroArmed })) return false;
    this.trimOutroHandled = true; this.save(true); return this.advanceEpisode(true);
  };
  Player.prototype.cancelEpisodeResolve = function () {
    var pending = this.episodeResolveRequest;
    if (!pending) return false;
    if (pending.abort) pending.abort();
    this.episodeResolveRequest = null; this.episodeResolvePending = false;
    this.episodeResolveRevision = (this.episodeResolveRevision || 0) + 1;
    this.render();
    return !!pending.wasPlaying;
  };
  Player.prototype.nextEpisodeSeason = function (season) {
    if (!this.isOnlineEpisodePlayback()) return null;
    return Model.nextEpisodeSeason(this.item.onlinePlayback.seasons, season);
  };
  Player.prototype.advanceEpisode = function (automatic) {
    if (!this.item || this.episodeAdvancePending || this.episodeResolvePending) return false;
    var next = Model.next(this.queue || [], this.item.id);
    if (!this.isOnlineEpisodePlayback()) {
      if (next) return !!this.selectQueueItem(next, this.queue, automatic);
      if (this.isEpisodePlayback() && this.item.torrentId) return this.advanceTorrentEpisode(automatic);
      return false;
    }
    var season = Number(this.item.subtitleContext.season);
    if (!next && this.queue.onlineEpisodeQueue && this.nextEpisodeSeason(season) == null) return false;
    this.episodeAdvancePending = { season: season, automatic: !!automatic, ended: this.model.phase === 'ended' };
    this.loadEpisodeSeason(season, false);
    return true;
  };
  Player.prototype.advanceTorrentEpisode = function (automatic, requestedItem) {
    var context = this.item && this.item.subtitleContext || {};
    if (!this.isEpisodePlayback() || !context.tmdbId || context.season == null || !context.episode || !this.options.request || this.episodeResolvePending) return false;
    var self = this, owner = this.item, session = this.session, revision = this.episodeResolveRevision = (this.episodeResolveRevision || 0) + 1;
    var wasPlaying = !automatic && !this.model.paused && (this.model.phase === 'playing' || this.model.phase === 'buffering');
    var pending = { abort: function () {}, wasPlaying: wasPlaying };
    this.episodeResolveRequest = pending; this.episodeResolvePending = true;
    if (wasPlaying) this.pause();
    this.render();
    function current() { return self.session === session && self.item === owner && self.episodeResolveRequest === pending && revision === self.episodeResolveRevision; }
    function done(error, message) {
      if (!current()) return;
      self.episodeResolveRequest = null; self.episodeResolvePending = false; self.render();
      if (error && self.options.toast) self.options.toast((automatic ? flickText('下一集未能自动播放：') : flickText('无法切换到下一集：')) + (message || flickText(error.message) || flickText('暂时无法找到匹配的种子')));
      else if (message && !automatic && self.options.toast) self.options.toast(message);
      if (wasPlaying && self.model.phase === 'paused') self.toggle();
    }
    function request(path, method, body, callback) {
      if (!current()) return;
      var xhr = self.options.request(path, method, body, function (error, result) {
        if (current()) callback(error, result);
      });
      pending.abort = function () { if (xhr && xhr.abort) xhr.abort(); };
    }
    function chooseTarget(season, episodes) {
      var currentSeason = Number(context.season), currentEpisode = Number(context.episode);
      var found = (episodes || []).filter(function (episode) {
        var number = Number(episode.episode_number) || 0;
        return number > 0 && (season > currentSeason || number > currentEpisode) && !Model.episodeUpcoming(episode.air_date);
      }).sort(function (a, b) { return Number(a.episode_number) - Number(b.episode_number); })[0];
      return found ? { season: season, episode: Number(found.episode_number), name: Model.cleanEpisodeName(found.name, found.episode_number) } : null;
    }
    function findTarget() {
      if (requestedItem) {
        findMagnet({
          season: Number(requestedItem.torrentEpisodeSeason != null ? requestedItem.torrentEpisodeSeason : requestedItem.onlineEpisodeSeason != null ? requestedItem.onlineEpisodeSeason : (requestedItem.subtitleContext || {}).season),
          episode: Number(requestedItem.torrentEpisodeNumber || requestedItem.onlineEpisodeNumber || (requestedItem.subtitleContext || {}).episode),
          name: requestedItem.onlineEpisodeName || (requestedItem.subtitleContext || {}).episodeName || '',
          position: Number(requestedItem.position) || 0, duration: Number(requestedItem.duration) || 0, completed: !!requestedItem.completed
        });
        return;
      }
      request('/api/catalog/tv/' + encodeURIComponent(context.tmdbId) + '/season/' + encodeURIComponent(context.season), 'GET', null, function (error, result) {
        if (error || !result || !Array.isArray(result.episodes)) { done(error || new Error(flickText('无法读取本季集数'))); return; }
        var target = chooseTarget(Number(context.season), result.episodes);
        if (target) { findMagnet(target); return; }
        request('/api/catalog/tv/' + encodeURIComponent(context.tmdbId), 'GET', null, function (detailError, detail) {
          if (detailError || !detail || !Array.isArray(detail.seasons)) { done(detailError || new Error(flickText('无法读取后续季信息'))); return; }
          var season = detail.seasons.filter(function (entry) {
            return Number(entry.season_number) > Number(context.season) && Number(entry.episode_count) > 0 && !Model.episodeUpcoming(entry.air_date);
          }).sort(function (a, b) { return Number(a.season_number) - Number(b.season_number); })[0];
          if (!season) { done(null, flickText('当前已是最后一季')); return; }
          request('/api/catalog/tv/' + encodeURIComponent(context.tmdbId) + '/season/' + encodeURIComponent(season.season_number), 'GET', null, function (seasonError, seasonResult) {
            if (seasonError || !seasonResult || !Array.isArray(seasonResult.episodes)) { done(seasonError || new Error(flickText('无法读取下一季集数'))); return; }
            var nextTarget = chooseTarget(Number(season.season_number), seasonResult.episodes);
            if (!nextTarget) { done(null, flickText('下一季暂时没有已播出的集数')); return; }
            findMagnet(nextTarget);
          });
        });
      });
    }
    function findMagnet(target) {
      if (target.season == null || !target.episode) { done(new Error(flickText('目标季集信息不完整'))); return; }
      if (target.position == null) {
        var progressPath = '/api/catalog/tv/' + encodeURIComponent(context.tmdbId) + '/progress?season=' + encodeURIComponent(target.season);
        if (context.imdbId) progressPath += '&imdbId=' + encodeURIComponent(context.imdbId);
        target.position = 0;
        request(progressPath, 'GET', null, function (_error, progress) {
          var saved = progress && progress.episodes && progress.episodes[target.episode];
          if (saved) { target.position = Number(saved.position) || 0; target.duration = Number(saved.duration) || 0; target.completed = !!saved.completed; }
          searchForMagnet(target);
        });
        return;
      }
      searchForMagnet(target);
    }
    function searchForMagnet(target) {
      request('/api/catalog/sources', 'POST', { kind: 'tv', tmdbId: Number(context.tmdbId), season: target.season, episode: target.episode }, function (error, result) {
        if (error || !result || !Array.isArray(result.items)) { done(error || new Error(flickText('种子搜索没有返回结果'))); return; }
        var matches = Model.rankTorrentEpisode(owner.torrentRelease || { title: owner.title, quality: owner.meta }, result.items, target.season, target.episode);
        if (!matches.length) { done(new Error(flickText('没有找到集数匹配的种子'))); return; }
        resolveMagnet(target, matches, 0);
      });
    }
    function resolveMagnet(target, matches, offset) {
      if (offset >= matches.length) { done(new Error(flickText('找到的种子中没有对应集数的视频文件'))); return; }
      var candidate = matches[offset];
      request('/api/torrent/resolve', 'POST', { input: candidate.magnet }, function (error, resolved) {
        if (error || !resolved || !Array.isArray(resolved.files)) { resolveMagnet(target, matches, offset + 1); return; }
        var videoFiles = resolved.files.filter(function (file) {
          var name = String(file.relative_path || file.path || file.title || '');
          return /\.(mp4|mkv|webm|mov|avi|m4v|mpeg|mpg|ts|m2ts|mts|wmv|flv|ogv|3gp|vob)$/i.test(name);
        });
        var exact = videoFiles.filter(function (file) {
          var info = Model.torrentEpisodeInfo(file, target.season);
          return info.season === target.season && info.episode === target.episode;
        }).sort(function (a, b) { return Number(b.length) - Number(a.length); })[0];
        if (!exact) { resolveMagnet(target, matches, offset + 1); return; }
        startMagnet(target, candidate, exact);
      });
    }
    function startMagnet(target, candidate, file) {
      request('/api/torrent/start', 'POST', { input: candidate.magnet, files: [Number(file.index)] }, function (error, result) {
        if (error || !result || !result.infohash) { done(error || new Error(flickText('无法启动下一集的种子'))); return; }
        request('/api/library', 'GET', null, function (libraryError, library) {
          if (libraryError || !library || !Array.isArray(library.items)) { done(libraryError || new Error(flickText('无法读取下一集视频'))); return; }
          var nextItem = library.items.filter(function (entry) { return entry.torrentId === result.infohash && Number(entry.index) === Number(file.index); })[0];
          if (!nextItem) { done(new Error(flickText('下一集视频尚未加入片库'))); return; }
          var nextContext = {};
          Object.keys(context).forEach(function (key) { nextContext[key] = context[key]; });
          nextContext.season = target.season; nextContext.episode = target.episode; nextContext.episodeName = target.name || '';
          nextItem.subtitleContext = nextContext;
          nextItem.position = target.position || 0; nextItem.duration = target.duration || 0; nextItem.completed = !!target.completed;
          nextItem.torrentRelease = { title: candidate.title || '', filename: candidate.filename || candidate.title || '', quality: candidate.quality || '', release: candidate.release || '', provider: candidate.provider || '', season: target.season, episode: target.episode };
          var nextQueue = Model.torrentEpisodeQueue(nextItem, [nextItem], target.season);
          self.episodeResolveRequest = null; self.episodeResolvePending = false;
          self.open(nextItem, nextQueue);
        });
      });
    }
    findTarget();
    return true;
  };
  Player.prototype.openEpisodeMenu = function () {
    if (!this.item || (!this.item.onlinePlayback && !this.isEpisodePlayback())) { this.showMenu('episodes'); return; }
    var context = this.item.subtitleContext || {}, season = Number(context.season) || 0;
    this.episodeMenuFocusCurrent = true;
    this.episodeMenuSeason = season;
    var cache = this.episodeQueueCache[season];
    if (cache) { this.episodeMenuChoices = cache.choices; this.episodeMenuQueue = cache.queue; }
    else if (context.kind === 'tv') this.loadEpisodeSeason(season, false);
    this.showMenu('episodes');
  };
  Player.prototype.loadTorrentSeasons = function () {
    if (!this.item || !this.item.torrentId || !this.item.subtitleContext || !this.item.subtitleContext.tmdbId || !this.options.request || this.torrentSeriesRequest) return;
    var self = this, owner = this.item, session = this.session, revision = this.torrentSeriesRevision = (this.torrentSeriesRevision || 0) + 1;
    this.torrentSeriesRequest = this.options.request('/api/catalog/tv/' + encodeURIComponent(owner.subtitleContext.tmdbId), 'GET', null, function (error, result) {
      if (self.session !== session || self.item !== owner || revision !== self.torrentSeriesRevision) return;
      self.torrentSeriesRequest = null;
      if (error || !result || !Array.isArray(result.seasons)) return;
      self.torrentSeasons = result.seasons.filter(function (season) {
        return Number(season.episode_count) > 0 && !Model.episodeUpcoming(season.air_date);
      }).sort(function (a, b) { return Number(a.season_number) - Number(b.season_number); });
      if (self.menu === 'episodes') self.showMenu('episodes', true);
    });
  };
  Player.prototype.currentEpisodeMenuFocus = function (panel) {
    var current = panel && panel.querySelector('[data-episode-choice][aria-current="true"]');
    return current && current.getAttribute('data-focus') || '';
  };
  Player.prototype.advanceAfterEpisodeLoad = function (season, owner) {
    var pending = this.episodeAdvancePending;
    if (!pending || Number(pending.season) !== Number(season)) return;
    if (owner !== this.item || pending.ended && (this.model.phase !== 'ended' || pending.automatic && !this.prefs().autoNext)) {
      this.episodeAdvancePending = null; return;
    }
    var cache = this.episodeQueueCache[season];
    if (!cache || !cache.progressLoaded) return;
    var next = Number((owner.subtitleContext || {}).season) === Number(season) ? Model.next(cache.queue, owner.id) : Model.firstUnwatchedEpisode(cache.queue);
    if (next) {
      this.episodeAdvancePending = null;
      this.selectQueueItem(next, cache.queue, pending.automatic);
      return;
    }
    var nextSeason = this.nextEpisodeSeason(season);
    if (nextSeason == null) { this.episodeAdvancePending = null; return; }
    pending.season = nextSeason;
    this.loadEpisodeSeason(nextSeason, false);
  };
  Player.prototype.loadEpisodeSeason = function (season, refreshMenu, forceCatalog) {
    var torrentMode = !!(this.item && this.item.torrentId && this.queue && this.queue.torrentEpisodeQueue && this.item.subtitleContext && this.item.subtitleContext.kind === 'tv');
    if (!this.isOnlineEpisodePlayback() && !torrentMode || !this.options.request) return;
    season = Number(season);
    if (!isFinite(season) || season < 0 || season > 10000) return;
    if (refreshMenu) this.episodeAdvancePending = null;
    var previousSeason = this.episodeMenuSeason;
    if (this.episodeMenuLoading && this.episodeListRequest && Number(previousSeason) === season) return;
    if (Number(previousSeason) !== season) {
      if (this.episodeListRequest && this.episodeListRequest.abort) this.episodeListRequest.abort();
      this.episodeListRequest = null; this.episodeListRevision = (this.episodeListRevision || 0) + 1;
      if (this.episodeProgressRequest && this.episodeProgressRequest.abort) this.episodeProgressRequest.abort();
      this.episodeProgressRequest = null;
      var previousCache = this.episodeQueueCache[previousSeason];
      if (previousCache) previousCache.progressLoading = false;
    }
    this.episodeMenuSeason = season;
    var resumeAfterCancel = this.cancelEpisodeResolve();
    if (resumeAfterCancel && this.model.phase === 'paused') this.toggle();
    var cached = this.episodeQueueCache[season];
    if (cached && !forceCatalog) {
      this.episodeMenuChoices = cached.choices; this.episodeMenuQueue = cached.queue;
      if (Number((this.item.subtitleContext || {}).season) === season) { this.queue = cached.queue; this.updateNextButton(); }
      this.episodeMenuLoading = false; this.episodeMenuError = '';
      if (refreshMenu && this.menu === 'episodes') this.showMenu('episodes', true);
      if ((this.isOnlineEpisodePlayback() || torrentMode) && !cached.progressLoaded && !cached.progressLoading) this.loadEpisodeProgress(season, cached, this.item, this.session, this.episodeListRevision);
      this.advanceAfterEpisodeLoad(season, this.item);
      this.checkEpisodeTrim(this.model && this.model.position);
      return;
    }
    if (this.episodeListRequest && this.episodeListRequest.abort) this.episodeListRequest.abort();
    if (this.episodeProgressRequest && this.episodeProgressRequest.abort) this.episodeProgressRequest.abort();
    this.episodeProgressRequest = null;
    var self = this, owner = this.item, session = this.session, revision = this.episodeListRevision = (this.episodeListRevision || 0) + 1;
    var context = owner.subtitleContext || {}, path = '/api/catalog/tv/' + encodeURIComponent(context.tmdbId) + '/season/' + season;
    this.episodeMenuLoading = true; this.episodeMenuError = ''; this.episodeMenuChoices = []; this.episodeMenuQueue = [];
    if (refreshMenu && this.menu === 'episodes') this.showMenu('episodes', true);
    this.episodeListRequest = this.options.request(path, 'GET', null, function (error, result) {
      if (self.session !== session || self.item !== owner || revision !== self.episodeListRevision) return;
      self.episodeListRequest = null; self.episodeMenuLoading = false;
      if (error || !result || !Array.isArray(result.episodes)) {
        self.episodeMenuError = error && flickText(error.message) || flickText('暂时无法读取这一季的集数');
        if (self.episodeAdvancePending) {
          self.episodeAdvancePending = null;
          if (self.options.toast) self.options.toast(flickText('下一集列表加载失败：') + self.episodeMenuError);
        }
        if (refreshMenu && self.menu === 'episodes') self.showMenu('episodes', true);
        return;
      }
      var built = torrentMode
        ? Model.torrentEpisodeCatalogQueue(owner, season, result.episodes, (self.queue || []).filter(function (item) { return item.torrentId === owner.torrentId; }))
        : Model.episodeQueue(owner, season, result.episodes);
      var cache = self.episodeQueueCache[season] = { choices: built.choices, queue: built.queue, progressLoaded: false };
      self.episodeMenuChoices = cache.choices; self.episodeMenuQueue = cache.queue; self.episodeMenuError = '';
      if (Number(context.season) === season) { self.queue = cache.queue; self.updateNextButton(); }
      if (self.menu === 'episodes' && self.episodeMenuSeason === season) self.showMenu('episodes', true);
      self.loadEpisodeProgress(season, cache, owner, session, revision);
      self.advanceAfterEpisodeLoad(season, owner);
      self.checkEpisodeTrim(self.model && self.model.position);
    });
  };
  Player.prototype.loadEpisodeProgress = function (season, cache, owner, session, revision) {
    if (!this.options.request || !this.isOnlineEpisodePlayback() && !this.isEpisodePlayback()) {
      cache.progressLoading = false; cache.progressLoaded = true;
      this.advanceAfterEpisodeLoad(season, owner);
      return;
    }
    var context = owner.subtitleContext || {}, path = '/api/catalog/tv/' + encodeURIComponent(context.tmdbId) + '/progress?season=' + season;
    if (context.imdbId) path += '&imdbId=' + encodeURIComponent(context.imdbId);
    var self = this;
    cache.progressLoading = true;
    this.episodeProgressRequest = this.options.request(path, 'GET', null, function (error, result) {
      if (self.session !== session || self.item !== owner || revision !== self.episodeListRevision || self.episodeQueueCache[season] !== cache) return;
      self.episodeProgressRequest = null;
      // Progress is optional: a failed read must not leave autoplay waiting forever.
      cache.progressLoading = false; cache.progressLoaded = true;
      var episodes = !error && result && result.episodes || {};
      cache.choices.forEach(function (item) {
        var progress = episodes[item.onlineEpisodeNumber];
        if (!progress) return;
        item.position = Number(progress.position) || 0; item.duration = Number(progress.duration) || 0; item.completed = !!progress.completed;
      });
      if (Number((self.item.subtitleContext || {}).season) === season && self.queue.onlineEpisodeQueue) self.queue = cache.queue;
      if (self.episodeMenuSeason === season) { self.episodeMenuChoices = cache.choices; self.episodeMenuQueue = cache.queue; }
      self.updateNextButton();
      if (self.menu === 'episodes' && self.episodeMenuSeason === season) self.showMenu('episodes', true);
      self.advanceAfterEpisodeLoad(season, owner);
    });
  };
  Player.prototype.selectQueueItem = function (item, queue, automatic) {
    if (!item || !this.item || item.id === this.item.id) return false;
    queue = queue || this.queue || [];
    if (item.upcoming) { if (this.options.toast) this.options.toast(flickText('该集尚未播出')); return false; }
    this.episodeAdvancePending = null;
    if (item.torrentEpisodeTarget && this.isEpisodePlayback()) return this.advanceTorrentEpisode(!!automatic, item);
    if (item.onlinePlayback && !item.source) { this.resolveOnlineEpisode(item, queue, !!automatic); return true; }
    this.open(item, queue); return true;
  };
  Player.prototype.resolveOnlineEpisode = function (item, queue, automatic) {
    var route = item && item.onlinePlayback, context = item && item.subtitleContext || {};
    if (!route || !this.options.request || !context.tmdbId || context.season == null || !context.episode) {
      if (this.options.toast) this.options.toast(flickText('缺少这集的播放来源信息'));
      return;
    }
    if (!route.providerId || !route.lineId) {
      if (this.options.toast) this.options.toast(flickText('当前来源没有可确认的线路标识，无法安全切换剧集'));
      return;
    }
    var previousResolve = this.episodeResolveRequest;
    if (previousResolve && previousResolve.abort) previousResolve.abort();
    var self = this, owner = this.item, session = this.session, revision = this.episodeResolveRevision = (this.episodeResolveRevision || 0) + 1;
    var wasPlaying = previousResolve ? !!previousResolve.wasPlaying : !!(owner && !this.model.paused && (this.model.phase === 'playing' || this.model.phase === 'buffering'));
    var pending = { abort: function () {}, wasPlaying: wasPlaying, item: item };
    this.episodeResolveRequest = pending; this.episodeResolvePending = true;
    if (!automatic && wasPlaying) this.pause();
    this.render();
    var body = { kind: 'tv', tmdbId: Number(context.tmdbId), season: Number(context.season), episode: Number(context.episode), provider: route.providerId, vodId: route.candidateId || '', lineId: route.lineId || '' };
    var regionalRoute=route.providerGroup ? route.providerGroup==='regional' : !!route.candidateId;
    var candidateSeason=route.candidateSeason == null ? Number((owner && owner.subtitleContext || context).season) : Number(route.candidateSeason);
    var newRegionalSeason=regionalRoute && candidateSeason!==Number(context.season);
    if(route.lineName)body.lineName=route.lineName;
    if(newRegionalSeason){
      if(!route.lineName){
        this.episodeResolveRequest=null;this.episodeResolvePending=false;this.render();
        if(this.options.toast)this.options.toast(flickText('跨季前需要确认原线路，请从详情页选择这一季'));
        if(pending.wasPlaying && this.model.phase==='paused')this.toggle();
        return;
      }
      body.vodId='';body.lineId='';
    }
    var xhr = null, retryTimer = null, deadlineTimer = null, retried = false;
    var budgetGroup=regionalRoute?'regional':'online',lookupStarted=Date.now();
    function complete(error, result) {
      if (self.session !== session || self.item !== owner || self.episodeResolveRequest !== pending || revision !== self.episodeResolveRevision) return;
      if (!regionalRoute && RequestPolicy.retry(error,retried?1:0,Date.now()-lookupStarted,budgetGroup)) {
        retried = true;
        retryTimer = (window.setTimeout||setTimeout)(function () { retryTimer = null; dispatch(); }, 300);
        return;
      }
      if(deadlineTimer!==null){(window.clearTimeout||clearTimeout)(deadlineTimer);deadlineTimer=null;}
      self.episodeResolveRequest = null;
      var selected = result && Array.isArray(result.items) && result.items[0];
      var problem = error ? RequestPolicy.message(error) : '';
      if (!problem && (!selected || !selected.source)) problem = result && result.candidates && result.candidates.length ? flickText('这一季需要确认播放版本，请从详情页选片') : flickText('当前线路没有返回可播放内容');
      if (!problem && result.providerId && result.providerId !== route.providerId) problem = flickText('播放网站与当前选择不一致');
      var actualLine = result && result.lineId || selected && selected.lineId || '';
      if (!problem && newRegionalSeason && !actualLine) problem=flickText('这一季没有返回可确认的线路，请重新选择');
      if (!problem && !newRegionalSeason && route.lineId && actualLine !== route.lineId) problem = flickText('当前线路没有这一集，已停止切换，避免跳到其他线路');
      if (!problem && newRegionalSeason && String(selected.lineName || '').trim().toLowerCase()!==String(route.lineName).trim().toLowerCase()) problem=flickText('这一季的线路与当前选择不一致，请重新选择');
      if (!problem && !newRegionalSeason && route.candidateId && result.candidateId && result.candidateId !== route.candidateId) problem = flickText('片名版本与当前选择不一致');
      var actualLanguage = selected && { lang_bcp47: selected.lang_bcp47, language: selected.language };
      var expectedLanguage = { lang_bcp47: route.languageCode, language: route.language };
      if (!problem && !Model.sameLanguage(expectedLanguage, actualLanguage)) problem = flickText('这一集的音频语言与当前线路不同，已阻止自动切换');
      self.episodeResolvePending = false;
      if (problem) {
        self.render();
        if (self.menu === 'episodes') self.showMenu('episodes', true);
        if (self.options.toast) self.options.toast((automatic ? flickText('下一集未能播放：') : flickText('切集失败：')) + problem);
        if (pending.wasPlaying && self.model.phase === 'paused') self.toggle();
        return;
      }
      var resolved = {};
      Object.keys(item).forEach(function (key) { resolved[key] = item[key]; });
      resolved.source = selected.source; resolved.headers = selected.headers || {}; resolved.format = selected.format || '';
      resolved.hdr = !!selected.hdr; resolved.player = selected.player || 'media3';
      resolved.onlinePlayback={};
      Object.keys(route).forEach(function(key){resolved.onlinePlayback[key]=route[key];});
      resolved.onlinePlayback.candidateId=result.candidateId || '';
      resolved.onlinePlayback.candidateSeason=Number(context.season);
      resolved.onlinePlayback.lineId=actualLine;
      resolved.onlinePlayback.lineName=selected.lineName || route.lineName || '';
      resolved.meta = (result.provider || route.providerName || flickText('在线视频')) + ' · ' + (selected.lineName || route.lineName || selected.name || route.lineId || flickText('当前线路'));
      var nextQueue = (queue || []).slice(), index = -1;
      for (var i = 0; i < nextQueue.length; i += 1) if (nextQueue[i].id === resolved.id) { index = i; break; }
      if (index >= 0) nextQueue[index] = resolved; else nextQueue.push(resolved);
      function updateSeasonRoute(row){
        if(row===resolved || !row.onlinePlayback || Number((row.subtitleContext || {}).season)!==Number(context.season))return row;
        var copy={};Object.keys(row).forEach(function(key){copy[key]=row[key];});copy.onlinePlayback=resolved.onlinePlayback;return copy;
      }
      nextQueue=nextQueue.map(updateSeasonRoute);
      nextQueue.onlineEpisodeQueue = true; nextQueue.onlineEpisodeSeason = Number(context.season);
      nextQueue.onlineEpisodeChoices = queue && queue.onlineEpisodeChoices ? queue.onlineEpisodeChoices.map(updateSeasonRoute) : nextQueue;
      self.episodeResolvePending = false;
      self.open(resolved, nextQueue);
    }
    function dispatch() {
      if (self.session !== session || self.item !== owner || self.episodeResolveRequest !== pending || revision !== self.episodeResolveRevision) return;
      var remaining=RequestPolicy.remaining(budgetGroup,lookupStarted,Date.now());
      if(remaining<100){var error=new Error(flickText('取源等待已达上限，请重试或切换视频源'));error.code='budget_exhausted';complete(error);return;}
      var payload={};Object.keys(body).forEach(function(key){payload[key]=body[key];});
      payload.budgetMs=remaining;if(retried)payload.refresh=true;
      xhr = self.options.request('/api/player/online', 'POST', payload, complete);
    }
    pending.abort = function () {
      if (retryTimer !== null) { clearTimeout(retryTimer); retryTimer = null; }
      if (deadlineTimer !== null) { (window.clearTimeout||clearTimeout)(deadlineTimer);deadlineTimer = null; }
      if (xhr && xhr.abort) xhr.abort();
    };
    deadlineTimer=(window.setTimeout||setTimeout)(function(){
      deadlineTimer=null;
      if(self.episodeResolveRequest!==pending)return;
      if(xhr&&xhr.abort)xhr.abort();
      var error=new Error(flickText('取源等待已达上限，请重试或切换视频源'));error.code='budget_exhausted';complete(error);
    },RequestPolicy.budget(budgetGroup)+500);
    dispatch();
  };
  Player.prototype.attachVideo = function (source, at) {
    var self = this, session = this.session, video = this.root.querySelector('video'); this.video = video;
    function on(name, callback) { video.addEventListener(name, function () { if (self.session === session && self.video === video) callback(); }); }
    function frame() {
      if (self.session !== session || self.video !== video || video.readyState < 2) return;
      self.event('first-frame');
    }
    on('loadedmetadata', function () {
      self.event('duration', video.duration);
      self.updateVideoResolution(video.videoWidth, video.videoHeight);
      self.overlay.videoAspect = video.videoWidth / video.videoHeight || 16 / 9; self.overlay.resize();
      if (at > 0 && at < video.duration - 1) video.currentTime = at;
      self.playHTML();
    });
    on('playing', function () {
      self.event('cache-ready'); self.event('playing');
      if (!self.model.firstFrame) {
        if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(frame); else frame();
      }
    });
    on('loadeddata', function () { if (!video.paused && !video.requestVideoFrameCallback) frame(); });
    on('timeupdate', function () { self.event('time', video.currentTime); });
    on('pause', function () { if (!video.ended) self.event('paused'); });
    on('waiting', function () { self.event('buffering'); });
    on('seeking', function () { self.event('seeking'); });
    on('seeked', function () { self.event('time', video.currentTime); self.event('cache-ready'); });
    on('ended', function () { self.event('ended'); });
    on('ratechange', function () { self.event('speed', video.playbackRate); });
    on('volumechange', function () { self.event('volume', video.volume * 100); self.event('muted', video.muted); });
    on('error', function () {
      var codes = { 2: flickText('视频网络读取失败，请检查连接后重试'), 3: flickText('浏览器无法解码此视频，可在 Android 上使用 libmpv 播放'), 4: flickText('浏览器不支持此视频格式，可在 Android 上使用 libmpv 播放') };
      self.event('failed', codes[video.error && video.error.code] || flickText('无法打开视频'));
    });
    video.playbackRate = this.runtime.speed; video.volume = this.runtime.volume / 100; video.muted = this.runtime.muted;
    if (this.desktop && window.Hls && window.Hls.isSupported() && (this.item.format === 'hls' || /\.m3u8(?:$|[?#])/i.test(source))) {
      this.hls = new window.Hls({ enableWorker: true, lowLatencyMode: false });
      this.hls.attachMedia(video);
      this.hls.on(window.Hls.Events.MEDIA_ATTACHED, function () { if (self.session === session) self.hls.loadSource(source); });
      this.hls.on(window.Hls.Events.MANIFEST_PARSED, function () {
        if (self.session !== session || !self.hls) return;
        self.videoTracks = (self.hls.levels || []).map(function (level, id) { return { id:id, type:'video', width:Number(level.width)||0, height:Number(level.height)||0, bitrate:Number(level.bitrate)||0 }; });
        self.qualitySelection = -1;
        self.refreshQualityMenu();
      });
      this.hls.on(window.Hls.Events.ERROR, function (_event, data) { if (self.session === session && data && data.fatal) self.event('failed',flickText('在线视频读取失败：') + (data.details || data.type || flickText('HLS 错误'))); });
    } else { video.src = source; video.load(); }
  };
  Player.prototype.playHTML = function () {
    var self = this, session = this.session, promise = this.video.play();
    if (promise && promise.catch) promise.catch(function (error) {
      if (self.session !== session || error.name === 'AbortError') return;
      if (error.name === 'NotAllowedError') { self.event('paused'); self.options.toast(flickText('按播放键开始观看')); }
      else self.event('failed', flickText('无法开始播放：') + flickText(error.message));
    });
  };
  Player.prototype.setDesktopQuality = function (value) {
    if (!this.desktop || !this.hls) return false;
    this.hls.currentLevel = value;
    this.qualitySelection = value;
    this.refreshQualityMenu();
    return true;
  };
  Player.prototype.event = function (event, detail) {
    if (!this.item) return;
    if (event === 'buffer-status') {
      try {
        var sample = JSON.parse(detail || '{}'), stats = this.streamStats;
        if (stats && !this.scrub && !this.seekPending && typeof sample.positionSeconds === 'number' && Math.abs(sample.positionSeconds - this.model.position) < 3) {
          stats.buffer = typeof sample.bufferSeconds === 'number' && isFinite(sample.bufferSeconds) && sample.bufferSeconds >= 0 ? sample.bufferSeconds : null;
          stats.bufferAt = Date.now();
          this.paintStreamStats();
        }
      } catch (_) {}
      return;
    }
    if (event === 'seeking' || event === 'paused' || event === 'ended' || event === 'failed') this.resetStreamStats();
    if (event === 'poster') {
      try { var poster = JSON.parse(detail); this.posterSaved = true; this.item.posterUrl = poster.posterUrl; this.options.poster(this.item.id, poster.posterUrl); } catch (_) {}
      return;
    }
    if (event === 'command-error') { this.seekPending = null; this.seekFeedback = null; this.paintTimeline(); this.options.toast(detail); return; }
    if (event === 'quality') {
      var quality = Number(detail);
      if (this.qualitySelection !== quality) { this.qualitySelection = quality; this.refreshQualityMenu(); }
      return;
    }
    if (event === 'tracks' || event === 'chapters') {
      try {
        if (event === 'tracks') {
          if (this.nativeTracksSnapshot === detail) return;
          var tracks = JSON.parse(detail);
          this.nativeTracksSnapshot = detail;
          this.videoTracks = tracks.filter(function (track) { return track.type === 'video'; });
          this.refreshQualityMenu();
          this.audioTracks = tracks.filter(function (track) { return track.type === 'audio' || !track.type; });
          this.rawNativeSubtitles = tracks.filter(function (track) { return track.type === 'sub'; });
          this.nativeSubtitleTracks = this.rawNativeSubtitles;
          this.mergeSubtitleTracks();
          this.normalizeNativeTracks();
          if (!this.options.request) this.autoSelectPreferredSubtitle();
          this.syncNativeSubtitleFallback();
        } else {
          if (this.chaptersSnapshot === detail) return;
          var chapters = JSON.parse(detail);
          this.chaptersSnapshot = detail; this.chapters = chapters;
        }
      } catch (_) {}
      if (this.menu === 'audio' || this.menu === 'chapters' || this.menu === 'subtitles') this.showMenu(this.menu);
      return;
    }
    if (event === 'subtitle-cue') {
      try {
        var cue = JSON.parse(detail || '{}');
        if (this.cachedSubtitleTrack != null) this.acceptNativeSubtitleFallback(cue, [cue]);
        else if (!this.externalSubtitleActive && this.overlay && (this.nativeSubtitleSelection == null || Number(cue.trackId) === Number(this.nativeSubtitleSelection))) {
          this.overlay.setLiveText(cue.text || '', cue.secondary || '', cue.start, cue.end);
          if (this.translator && this.translator.document && this.translator.document === 'embedded:' + cue.trackId && cue.text && cue.end > cue.start) this.translator.append([cue], !!this.item.torrentId);
        }
      } catch (_) {}
      return;
    }
    if (event === 'subtitle-buffer') {
      try {
        var buffer = JSON.parse(detail || '{}');
        if (this.cachedSubtitleTrack != null) this.acceptNativeSubtitleFallback(buffer, buffer.cues || []);
        else if (!this.externalSubtitleActive && this.translator && this.translator.document === 'embedded:' + buffer.trackId) {
          this.translator.append(buffer.cues || [], !!this.item.torrentId); this.translator.tick(this.model.position - this.overlay.delay);
        }
      } catch (_) {}
      return;
    }
    if (event === 'video-size') {
      try {
        var size = JSON.parse(detail);
        this.updateVideoResolution(size.width, size.height);
        this.overlay.videoAspect = size.width / size.height || 16 / 9; this.overlay.resize();
      } catch (_) {}
      return;
    }
    if (event === 'volume-key') {
      try {
        var volumeState=JSON.parse(detail), nextVolume=Math.max(0,Math.min(100,Math.round(Number(volumeState.volume))));
        this.model.volume=nextVolume;this.model.muted=!!volumeState.muted;
        this.runtime.volume=nextVolume;this.runtime.muted=this.model.muted;
        if(this.menu==='audio'){
          var volumeInput=this.root.querySelector('#menu-volume');
          if(volumeInput){if(Number(volumeInput.value)!==nextVolume)volumeInput.value=nextVolume;this.paintVolume(volumeInput);}
        }
        this.render();this.showControls();
        if(this.options.toast)this.options.toast(this.model.muted?flickText('已静音'):flickText('音量 ')+nextVolume+'%');
      } catch (_) {}
      return;
    }
    if (event === 'time' && this.seekPending) {
      // Already queued native time-pos events can still describe the old
      // position. Keep the target visible until the player actually reaches it.
      if (!isFinite(Number(detail)) || (!this.seekPending.restarted && Math.abs(Number(detail) - this.seekPending.position) > 1.5)) return;
      this.seekPending = null;
      if (this.seekFeedback) this.seekFeedback.until = Date.now() + 1200;
    }
    if (event === 'seeking' && this.seekPending) this.seekPending.restarted = false;
    // A completed seek can land on a different timestamp in an irregular file.
    // Its next reported clock is authoritative even when outside the target.
    if (event === 'cache-ready' && this.seekPending) this.seekPending.restarted = true;
    if (event === 'first-frame' || event === 'failed') this.setFrameCover(false);
    if (event === 'failed' || event === 'ended') { this.seekPending = null; this.seekFeedback = null; this.clearScrub(); }
    var previous = this.model.phase, previousPosition = this.model.position;
    Model.reduce(this.model, event, detail);
    this.runtime = { speed: this.model.speed, volume: this.model.volume, muted: this.model.muted };
    if (this.checkEpisodeTrim(previousPosition)) return;
    if (event === 'volume' && this.menu === 'audio') {
      var volume = this.root.querySelector('#menu-volume');
      if (volume) { if(Number(volume.value)!==this.model.volume)volume.value=this.model.volume;this.paintVolume(volume); }
    }
    if (event === 'time') {
      this.overlay.update(this.model.position);
      if (this.loopB != null && this.model.position >= this.loopB && !this.native && this.model.phase !== 'failed') this.seek(this.loopA);
    }
    if (event === 'paused' || event === 'first-frame') this.save();
    this.render();
    if (event === 'failed' && previous !== 'failed') {
      this.showControls();
      this.options.focus('player-retry');
    }
    if (event === 'ended' && this.model.phase === 'ended' && previous !== 'ended') {
      if (this.episodeResolvePending) { this.showControls(); return; }
      if (this.repeat) { this.seek(0); this.toggle(); return; }
      this.save(true);
      if (this.prefs().autoNext && this.advanceEpisode(true)) this.showControls();
      else { this.showControls(); this.options.focus('player-toggle'); }
    }
  };
  Player.prototype.render = function () {
    if (!this.item) return;
    var m = this.model, loading = m.phase === 'preparing' || m.phase === 'buffering' || !!this.seekPending || !!this.episodeResolvePending;
    paintAttribute(this.root,'data-state',m.phase);
    paintClass(this.root.querySelector('.player-loading'),'is-visible',loading);
    paintProperty(this.root.querySelector('[data-loading-text]'),'textContent',this.episodeResolvePending ? flickText('正在获取所选剧集的播放内容') : this.seekPending ? flickText('正在跳转到 ') + formatTime(this.seekPending.position) : m.phase === 'buffering' ? (this.item.torrentId ? flickText('正在等待种子分片') : flickText('正在缓冲')) : (this.item.torrentId ? flickText('等待首个已验证片段') : flickText('正在准备播放')));
    paintProperty(this.root.querySelector('.player-error'),'hidden',m.phase !== 'failed');
    paintProperty(this.root.querySelector('[data-player-error]'),'textContent',m.error);
    var names = { preparing: flickText('准备中'), playing: flickText('正在播放'), paused: flickText('已暂停'), buffering: flickText('缓冲中'), ended: flickText('播放结束'), failed: flickText('播放失败') };
    paintProperty(this.root.querySelector('[data-player-state]'),'textContent',names[m.phase] || '');
    var toggleLabel = m.phase === 'ended' ? flickText('重播') : m.paused ? flickText('播放') : flickText('暂停');
    this.paintButton(this.root.querySelector('[data-player-action="toggle"]'), toggleLabel, m.phase === 'ended' || m.paused ? 'play' : 'pause');
    paintProperty(this.root.querySelector('.mini-volume'),'value',String(Math.round(m.volume)));
    this.paintButton(this.root.querySelector('[data-player-action="speed"]'), flickText('播放速度 ') + m.speed + flickText(' 倍'), 'speed');
    if (!this.hiddenControls || this.scrub || this.seekPending) this.paintTimeline();
    paintProperty(this.root.querySelector('[data-loop-label]'),'textContent',this.loopA == null ? (this.repeat ? flickText('单集循环') : '') : this.loopB == null ? flickText('A 点 ') + formatTime(this.loopA) : 'A–B ' + formatTime(this.loopA) + ' — ' + formatTime(this.loopB));
    paintProperty(this.root.querySelector('[data-subtitle-name]'),'textContent',this.subtitleName);
    this.paintStreamStats();
    this.updateSmartSkip();
    if (m.phase === 'failed' || m.phase === 'ended' || m.paused) this.showControls();
  };
  Player.prototype.updateVideoResolution = function (width, height) {
    this.videoResolution = Model.formatResolution(width, height);
    var subheading = this.root.querySelector('[data-player-subheading]');
    var current = this.root.querySelector('[data-quality-current]');
    paintProperty(current,'textContent',this.videoResolution || flickText('等待画面'));
    paintProperty(subheading,'textContent',Model.videoSubheading(this.item && this.item.meta, this.videoResolution));
  };
  Player.prototype.resetStreamStats = function () {
    var stats = this.streamStats;
    this.streamStats = null;
    if (stats && stats.request && stats.request.abort) stats.request.abort();
    this.paintStreamStats();
  };
  Player.prototype.paintStreamStats = function () {
    if (!this.root || !this.root.querySelector) return;
    var node = this.root.querySelector('[data-player-stream-stats]');
    if (!node) return;
    var stats = this.streamStats, now = Date.now(), model = this.model;
    var speedKnown = stats && stats.speed != null && now - stats.speedAt < 3000;
    var bufferKnown = stats && stats.buffer != null && now - stats.bufferAt < 3000;
    paintProperty(node,'hidden',!this.item || !this.item.torrentId || !!model.paused || model.phase === 'failed' || model.phase === 'ended' || !!this.scrub || !!this.seekPending || !speedKnown && !bufferKnown);
    if (node.hidden) return;
    var speed = speedKnown ? formatRate(stats.speed) : '—';
    var text = flickText(' · 下载 ') + speed + flickText(' · 缓冲 ') + (bufferKnown ? formatTime(stats.buffer) : '—');
    if (node.textContent !== text) node.textContent = text;
    // Zero download speed can mean the cache is full. Only the actual playback
    // state and measured forward buffer determine the colour.
    var tone = model.firstFrame && model.phase === 'buffering' ? 'stalled' : !bufferKnown ? '' : stats.buffer >= 15 ? 'good' : 'low';
    if (node.getAttribute('data-tone') !== tone) node.setAttribute('data-tone', tone);
  };
  Player.prototype.pollStreamStats = function (now) {
    var item = this.item, model = this.model;
    if (!item || !item.torrentId || model.paused || model.phase === 'failed' || model.phase === 'ended' || this.scrub || this.seekPending || this.hiddenControls || document.hidden) {
      if (this.streamStats) this.resetStreamStats();
      return;
    }
    var stats = this.streamStats;
    if (!stats) stats = this.streamStats = { speed: null, buffer: null, lastPoll: 0, speedAt: 0, bufferAt: 0, request: null };
    if (stats.lastPoll && now - stats.lastPoll < 1000) return;
    stats.lastPoll = now;
    if (this.native) this.command('buffer-status', {});
    else if (this.video) {
      stats.buffer = null;
      var ranges = this.video.buffered, position = this.video.currentTime;
      if (ranges && this.video.readyState >= 1) {
        stats.buffer = 0;
        for (var i = 0; i < ranges.length; i += 1) {
          if (position >= ranges.start(i) && position < ranges.end(i)) { stats.buffer = ranges.end(i) - position; break; }
        }
      }
      stats.bufferAt = now;
    }
    this.paintStreamStats();
    if (stats.request || !this.options.request) return;
    var self = this, session = this.session, pending = { abort: function () {} };
    stats.request = pending;
    var xhr = this.options.request('/api/torrent/' + encodeURIComponent(item.torrentId) + '/stats?index=' + encodeURIComponent(item.index), 'GET', null, function (error, value) {
      if (self.session !== session || self.item !== item || self.streamStats !== stats || stats.request !== pending) return;
      stats.request = null;
      if (!error && value && value.torrentId === item.torrentId && Number(value.fileIndex) === Number(item.index) && typeof value.downloadBytesPerSecond === 'number' && isFinite(value.downloadBytesPerSecond) && value.downloadBytesPerSecond >= 0) {
        stats.speed = value.downloadBytesPerSecond;
        stats.speedAt = Date.now();
      } else stats.speed = null;
      self.paintStreamStats();
    });
    if (xhr) xhr.timeout = 2000;
    pending.abort = function () { if (xhr && xhr.abort) xhr.abort(); };
  };
  Player.prototype.seekPosition = function () { return this.seekPending ? this.seekPending.position : this.model.position; };
  Player.prototype.paintTimeline = function () {
    var seek = this.root.querySelector('.player-seek');
    if (!seek) return;
    var duration = this.model.duration, position = this.scrub ? this.scrub.position : this.seekPosition();
    position = Math.max(0, Math.min(duration || 0, position));
    paintProperty(seek,'disabled',duration <= 0);
    var value = duration > 0 ? Math.round(position / duration * 1000) : 0;
    if (Number(seek.value) !== value) seek.value = value;
    paintAttribute(seek,'aria-valuetext',formatTime(position) + ' / ' + formatTime(duration));
    var fill = this.root.querySelector('[data-seek-fill]');
    paintStyle(fill,'width',(duration > 0 ? position / duration * 100 : 0) + '%');
    this.paintEpisodeTrimMarkers();
    paintProperty(this.root.querySelector('[data-position]'),'textContent',formatTime(position));
    paintProperty(this.root.querySelector('[data-duration]'),'textContent',formatTime(duration));
    var preview = this.root.querySelector('[data-seek-preview]'), feedback = this.seekFeedback;
    if (preview) {
      paintProperty(preview,'hidden',!this.scrub && !this.seekPending && !(feedback && feedback.until > Date.now()));
      if (!preview.hidden) {
        var at = this.scrub ? this.scrub.position : feedback ? feedback.position : position;
        var delta = feedback ? feedback.position - feedback.from : 0;
        paintProperty(preview,'textContent',(this.scrub ? flickText('跳转到 ') : Math.abs(delta) >= 1 ? (delta > 0 ? flickText('快进 ') : flickText('快退 ')) + Math.round(Math.abs(delta)) + flickText(' 秒 · ') : flickText('跳转到 ')) + formatTime(at));
        var width = seek.parentNode.clientWidth || 1, margin = Math.min(50, 120 / width * 100);
        paintStyle(preview,'left',Math.max(margin, Math.min(100 - margin, duration > 0 ? at / duration * 100 : 0)) + '%');
      }
    }
  };
  Player.prototype.startScrub = function (mode, pointerHeld) {
    if (!(this.model.duration > 0)) return null;
    if (this.scrub) return this.scrub;
    var now=Date.now();
    this.scrub={mode:mode||'pointer',position:this.seekPosition(),changed:false,startedAt:now,lastInputAt:now,pointerHeld:!!pointerHeld};
    if(this.translator&&this.translator.suspend)this.translator.suspend();
    this.armScrubWatchdog();
    return this.scrub;
  };
  Player.prototype.armScrubWatchdog = function () {
    var self=this,scrub=this.scrub;
    if(!scrub)return;
    if(scrub.watchdog)clearTimeout(scrub.watchdog);
    scrub.watchdog=setTimeout(function(){
      if(self.scrub!==scrub)return;
      var idle=Date.now()-scrub.lastInputAt,age=Date.now()-scrub.startedAt;
      // Remote seeks already have a short settle timer. A pointer drag without
      // an observed release is ambiguous, so recover at the actual playhead.
      if(age>=30000||(scrub.mode==='pointer'&&!scrub.pointerHeld&&idle>=1800)){
        self.finishScrub(scrub.mode==='pointer');return;
      }
      self.armScrubWatchdog();
    },1800);
  };
  Player.prototype.updateScrub = function (seconds, mode) {
    var scrub=this.scrub||this.startScrub(mode||'remote',false);
    if(!scrub)return;
    scrub.position=Math.max(0,Math.min(this.model.duration,Number(seconds)||0));
    scrub.changed=true;scrub.lastInputAt=Date.now();
    if(mode==='remote')scrub.mode='remote';
    this.showControls();this.paintTimeline();this.armScrubWatchdog();
    if(scrub.mode==='remote'){
      if(scrub.commitTimer)clearTimeout(scrub.commitTimer);
      var self=this;
      scrub.commitTimer=setTimeout(function(){if(self.scrub===scrub)self.finishScrub(false);},280);
    }
  };
  Player.prototype.resumeScrubAt = function (seconds) {
    var at=Math.max(0,Number(seconds)||0);
    if(this.translator&&this.translator.resume)this.translator.resume(at-(this.overlay?this.overlay.delay:0));
    this.passivePollAt=0;
    this.pollEmbedded(true,true);
  };
  Player.prototype.clearScrub = function (resume) {
    var scrub=this.scrub;
    this.scrub=null;
    if(scrub){
      if(scrub.watchdog)clearTimeout(scrub.watchdog);
      if(scrub.commitTimer)clearTimeout(scrub.commitTimer);
    }
    var stop=this.stopScrub;this.stopScrub=null;
    if (stop) stop();
    if(scrub&&resume!==false)this.resumeScrubAt(this.model.position);
    return scrub;
  };
  Player.prototype.finishScrub = function (cancelled) {
    var scrub=this.clearScrub(false);
    if(!scrub)return;
    if(scrub.changed&&!cancelled)this.seek(scrub.position);
    else {this.resumeScrubAt(this.model.position);this.paintTimeline();}
  };
  Player.prototype.queueRemoteSeek = function (direction) {
    if (!(this.model.duration > 0)) return false;
    var target=this.scrub?this.scrub.position:this.seekPosition();
    if(!this.startScrub('remote',false))return false;
    this.updateScrub(target+(direction<0?-1:1)*this.prefs().seekStep,'remote');
    return true;
  };
  Player.prototype.bindSeek = function () {
    var self = this, seek = this.root.querySelector('.player-seek');
    function begin(event) {
      if (seek.disabled || event.isPrimary === false || (event.button != null && event.button !== 0)) return;
      if(self.scrub)return;
      self.startScrub('pointer',true);self.showControls();
      var pointer = event.type === 'pointerdown', touch = event.type === 'touchstart';
      var up = pointer ? 'pointerup' : touch ? 'touchend' : 'mouseup', cancel = pointer ? 'pointercancel' : 'touchcancel';
      function released() { self.finishScrub(false); }
      function cancelled() { self.finishScrub(true); }
      function moved(moveEvent) {
        if(!self.scrub||self.scrub.mode!=='pointer')return;
        if(pointer&&moveEvent.pointerId!==event.pointerId)return;
        if(touch&&moveEvent.touches&&moveEvent.touches.length===0){self.scrub.pointerHeld=false;self.finishScrub(false);return;}
        if(pointer||!touch){if(moveEvent.buttons!=null)self.scrub.pointerHeld=moveEvent.buttons!==0;}
        else if(moveEvent.touches)self.scrub.pointerHeld=moveEvent.touches.length>0;
        self.scrub.lastInputAt=Date.now();self.armScrubWatchdog();
        if(!self.scrub.pointerHeld)self.finishScrub(false);
      }
      document.addEventListener(up, released); document.addEventListener(cancel, cancelled);
      if(pointer)document.addEventListener('pointermove',moved);
      else document.addEventListener(touch?'touchmove':'mousemove',moved);
      var lostCapture = null;
      if(pointer&&seek.setPointerCapture&&event.pointerId!=null){
        try{seek.setPointerCapture(event.pointerId);}catch(_){/* Document listeners remain the fallback. */}
        lostCapture=cancelled;seek.addEventListener('lostpointercapture',lostCapture);
      }
      window.addEventListener('blur', cancelled);
      self.stopScrub = function () {
        document.removeEventListener(up, released); document.removeEventListener(cancel, cancelled);
        document.removeEventListener(pointer?'pointermove':touch?'touchmove':'mousemove',moved);
        window.removeEventListener('blur', cancelled);
        if(lostCapture)seek.removeEventListener('lostpointercapture',lostCapture);
        if(pointer&&seek.releasePointerCapture&&event.pointerId!=null){
          try{if(!seek.hasPointerCapture||seek.hasPointerCapture(event.pointerId))seek.releasePointerCapture(event.pointerId);}catch(_){/* Capture may already be gone. */}
        }
      };
    }
    seek.addEventListener('focus', function () { self.root.querySelector('.player-timeline').classList.add('is-seek-focused'); });
    seek.addEventListener('blur', function () { self.root.querySelector('.player-timeline').classList.remove('is-seek-focused'); if (!self.stopScrub) self.finishScrub(true); });
    if (window.PointerEvent) seek.addEventListener('pointerdown', begin);
    else { seek.addEventListener('mousedown', begin); seek.addEventListener('touchstart', begin); }
    seek.addEventListener('input', function () {
      if (!(self.model.duration > 0)) return;
      var mode=self.scrub&&self.scrub.mode==='pointer'?'pointer':'remote';
      self.updateScrub(Math.max(0, Math.min(1000, Number(this.value) || 0)) / 1000 * self.model.duration,mode);
    });
    seek.addEventListener('change', function () { self.finishScrub(false); });
  };
  Player.prototype.seek = function (seconds, smartAutomatic) {
    if (!isFinite(seconds) || this.model.duration <= 0) return;
    var to = Math.max(0, Math.min(this.model.duration, seconds)), from = this.seekPosition();
    var wasSuspended=!!(this.translator&&this.translator.suspended);
    this.clearScrub(false);
    if (!this.seekPending && Math.abs(to - this.model.position) < 0.05) {
      if(wasSuspended)this.resumeScrubAt(this.model.position);
      this.paintTimeline(); return;
    }
    if (!smartAutomatic && SmartSkip && this.smartSkipState) SmartSkip.recordSeek(this.smartSkipState,from,to);
    this.seekPending = { position: to };
    this.seekFeedback = { position: to, from: from, until: Date.now() + 1200 };
    this.event('seeking');
    if (this.video) this.video.currentTime = to; else this.command('seek', to);
    this.overlay.update(to); this.render(); if (!smartAutomatic) this.showControls();
    if (this.translator) this.translator.seek(to - this.overlay.delay);
    this.passivePollAt=0;
    this.pollEmbedded(true,true);
    this.subtitlePollAt = 0;
  };
  Player.prototype.toggle = function () {
    if (this.model.phase === 'failed') { this.action('retry'); return; }
    if (this.model.phase === 'ended') { this.trimIntroPending = !!(this.isTMDBSeries() && this.episodeTrimSettings().skipIntro && this.episodeTrimSettings().introEndSeconds > 0); this.trimIntroHandled = !this.trimIntroPending; this.trimOutroHandled = false; this.trimOutroArmed = !!(this.isTMDBSeries() && this.episodeTrimSettings().skipOutro && this.model.duration > this.episodeTrimSettings().outroStartSeconds); this.seek(0); if (this.video) this.playHTML(); else this.command('pause', false); return; }
    if (this.video) { if (this.video.paused) this.playHTML(); else this.video.pause(); }
    else this.call('toggleSource');
    this.showControls();
  };
  Player.prototype.pause = function () { if (this.video) this.video.pause(); else this.command('pause', true); };
  Player.prototype.action = function (action) {
    this.showControls();
    if (action === 'smart-skip') this.applySmartSkip();
    else if (action === 'toggle') this.toggle();
    else if (action === 'rewind') this.queueRemoteSeek(-1);
    else if (action === 'forward') this.queueRemoteSeek(1);
    else if (action === 'close' || action === 'mini-stop') this.close();
    else if (action === 'fullscreen') { if (!this.desktop) this.setFullscreen(!this.fullscreen); }
    else if (action === 'next') this.advanceEpisode(false);
    else if (action === 'previous') this.selectQueueItem(this.previousQueueItem(),this.queue,false);
    else if (action === 'mini') this.toggleDesktopMini();
    else if (action === 'pip') this.pip();
    else if (action === 'episodes') this.openEpisodeMenu();
    else if (action === 'subtitle-download') { this.subtitleLanguageReturn='subtitle-download'; this.showMenu('subtitle-language'); }
    else if (action === 'retry') { var item = this.item; item.position = this.model.position; this.open(item, this.queue); }
    else this.showMenu(action);
  };
  Player.prototype.showControls = function () {
    var wasHidden = this.hiddenControls;
    this.controlsAt = Date.now(); this.hiddenControls = false; paintClass(this.root,'controls-hidden',false);
    if (wasHidden) this.paintTimeline();
    if (this.overlay) this.overlay.configure(true, this.miniSubtitleSize());
  };
  Player.prototype.hideControls = function () {
    if (this.hiddenControls) return;
    if (document.activeElement && document.activeElement.getAttribute && document.activeElement.getAttribute('data-focus') === 'player-smart-skip' && this.smartSkipActive()) return;
    this.hiddenControls = true; this.root.classList.add('controls-hidden');
    if (this.overlay) this.overlay.configure(false, this.miniSubtitleSize());
    var focused = document.activeElement;
    if (focused && this.root.contains(focused)) {
      focused.classList.remove('is-focused');
      this.root.querySelector('.player-timeline').classList.remove('is-seek-focused');
      try { this.root.querySelector('.player-panel').focus({ preventScroll: true }); }
      catch (_) { this.root.querySelector('.player-panel').focus(); }
    }
  };
  Player.prototype.tick = function () {
    if (!this.item) return;
    var now = Date.now(), m = this.model;
    this.pollStreamStats(now);
    if (this.smartSkipState) this.updateSmartSkip();
    if (this.trackLocale !== this.uiLocale()) { this.trackLocale = this.uiLocale(); this.passivePollAt = 0; this.normalizeNativeTracks(); this.refreshSubtitleMenu(); }
    if(!this.scrub)this.pollEmbedded();
    if (this.seekFeedback && !this.seekPending && this.seekFeedback.until <= now) { this.seekFeedback = null; this.paintTimeline(); }
    if (this.translator) {
      this.translator.tick(m.position - this.overlay.delay);
      if(!this.scrub)this.updateTranslationStatus();
      var nativeText = this.fallbackToken || !this.externalSubtitleActive && this.translator.mode !== 'off' && this.translator.rolling;
      if (!this.scrub && this.native && nativeText && now - this.subtitlePollAt > 2000) { this.subtitlePollAt = now; this.command('subtitle-buffer', {}); }
    }
    if (this.item.torrentId && m.firstFrame && !m.paused && m.phase === 'playing' && now - m.lastMoveAt > 1200) this.event('stalled');
    if ((this.prefs().autohide || this.desktopMini) && m.firstFrame && !m.paused && (m.phase === 'playing' || m.phase === 'buffering') && !this.menu && !this.scrub && now - this.controlsAt > 3000) this.hideControls();
    if (!this.posterSaved && this.posterAttempts < 6 && m.firstFrame && m.position > 3 && m.phase === 'playing' && now - this.posterAttemptAt > 5000) { this.capturePoster(); }
    if (now - this.historyAt > 5000 && m.firstFrame && m.phase === 'playing') this.save();
  };
  Player.prototype.capturePoster = function () {
    var self = this, session = this.session;
    this.posterAttemptAt = Date.now(); this.posterAttempts += 1;
    if (this.native) {
      var bridge=this.getNativeBridge();if (bridge&&bridge.capturePoster) bridge.capturePoster(this.item.id, String(session));
      return;
    }
    if (!this.video || this.video.readyState < 2) return;
    try {
      var canvas = document.createElement('canvas');
      canvas.width = 400; canvas.height = Math.max(1, Math.min(400, Math.round(400 * this.video.videoHeight / this.video.videoWidth)));
      var context = canvas.getContext('2d'); context.drawImage(this.video, 0, 0, canvas.width, canvas.height);
      var pixels = context.getImageData(0, 0, canvas.width, canvas.height).data, light = 0, count = 0;
      for (var i = 0; i < pixels.length; i += 64) { light += (pixels[i] + pixels[i + 1] + pixels[i + 2]) / 3; count += 1; }
      if (light / count < 12) return;
      canvas.toBlob(function (blob) {
        if (!blob || session !== self.session) return;
        var xhr = new XMLHttpRequest(); xhr.open('POST', '/api/posters?id=' + encodeURIComponent(self.item.id), true); xhr.setRequestHeader('Content-Type', 'image/jpeg');
        xhr.onload = function () { if (session === self.session && xhr.status === 200) self.event('poster', xhr.responseText); };
        xhr.send(blob);
      }, 'image/jpeg', 0.85);
    } catch (_) { /* Cross-origin browser sources may disallow pixel access. */ }
  };
  Player.prototype.save = function (completed) {
    if (!this.item || !this.model.firstFrame || !(this.model.duration > 0)) return;
    this.historyAt = Date.now();
    this.item.position = this.model.position; this.item.duration = this.model.duration;
    this.item.completed = !!completed || this.model.phase === 'ended';
    (this.queue || []).forEach(function (queued) {
      if (queued.id === this.item.id) { queued.position = this.item.position; queued.duration = this.item.duration; queued.completed = this.item.completed; }
    }, this);
    (this.episodeMenuChoices || []).forEach(function (choice) {
      if (choice.id === this.item.id) { choice.position = this.item.position; choice.duration = this.item.duration; choice.completed = this.item.completed; }
    }, this);
    var title = window.FlickMediaPresentation ? window.FlickMediaPresentation.displayTitle(this.item) : this.item.title;
    var source = window.FlickMediaPresentation ? window.FlickMediaPresentation.playbackSource(this.item) : null;
    if (source) this.item.playbackSource = source;
    this.options.save({ id: this.item.id, title: title, position: this.model.position, duration: this.model.duration, completed: this.item.completed, started:true, subtitleContext: this.item.subtitleContext, playbackSource:source });
  };
  Player.prototype.miniSubtitleSize = function(){
    var size=this.prefs().subtitleSize;
    return this.desktopMini?Math.max(12,Math.round(size*Math.min(1,Math.max(.45,this.root.clientWidth/900)))):size;
  };
  Player.prototype.applyMiniUI = function(enabled){
    this.desktopMini=!!enabled;
    paintClass(this.root,'desktop-mini-player',this.desktopMini);
    paintClass(document.documentElement,'desktop-mini-playing',this.desktopMini);
    var button=this.root.querySelector('[data-player-action="mini"]');
    this.paintButton(button,this.desktopMini?flickText('恢复全屏'):flickText('小窗播放'),this.desktopMini?'fullscreen':'mini');
    if(this.overlay){this.overlay.compact=this.desktopMini;this.overlay.configure(!this.hiddenControls,this.miniSubtitleSize());this.overlay.layoutStyles();}
  };
  Player.prototype.toggleDesktopMini = function(){
    if(!this.item||!this.miniAvailable||!this.desktopPlaybackWindow||this.miniPending)return;
    var self=this,windowLease=this.desktopPlaybackWindow,lease=windowLease.lease,enabled=!this.desktopMini;
    this.miniPending=true;if(this.menu)this.closeMenu();
    var aspect=this.overlay&&this.overlay.videoAspect||(this.video&&this.video.videoWidth/this.video.videoHeight)||16/9;
    return windowLease.setMini(enabled,aspect).then(function(ok){
      if(windowLease.lease!==lease)return;
      self.miniPending=false;
      if(!self.item)return;
      self.applyMiniUI(windowLease.miniActive());self.resize();self.showControls();
      if(ok)self.options.focus('player-mini');
      else if(self.options.toast)self.options.toast(flickText('暂时无法切换小窗，请重试'));
      return ok;
    },function(){if(windowLease.lease!==lease)return;self.miniPending=false;if(self.item&&self.options.toast)self.options.toast(flickText('暂时无法切换小窗，请重试'));});
  };
  Player.prototype.setFullscreen = function (value) {
    this.fullscreen = value; this.root.classList.toggle('is-fullscreen', value);
    document.documentElement.classList.toggle('native-player-fullscreen', !!(value && this.native));
    this.paintButton(this.root.querySelector('[data-player-action="fullscreen"]'), value ? flickText('退出全屏') : flickText('全屏'), value ? 'exitFullscreen' : 'fullscreen');
    if (this.desktop && value && window.runtime && window.FlickDesktopLayout && !this.desktopMini) {
      if (!this.desktopPlaybackWindow) this.desktopPlaybackWindow = new window.FlickDesktopLayout.PlaybackWindow(window.runtime);
      this.desktopPlaybackWindow.enter();
    }
    this.resize(); this.showControls();
  };
  Player.prototype.endDesktopPlaybackWindow = function () {
    this.desktopMini=false;this.miniPending=false;
    paintClass(this.root,'desktop-mini-player',false);
    paintClass(document.documentElement,'desktop-mini-playing',false);
    if (this.desktopPlaybackWindow) return this.desktopPlaybackWindow.exit();
  };
  Player.prototype.resize = function () {
    if (!this.item) return;
    if (this.overlay) { if(this.desktopMini)this.overlay.configure(!this.hiddenControls,this.miniSubtitleSize());this.overlay.resize(); }
    var bridge=this.getNativeBridge();
    if (this.native && bridge && bridge.setVideoBounds) {
      var rect = this.root.getBoundingClientRect(), width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
      bridge.setVideoBounds(rect.left / width, rect.top / height, rect.width / width, rect.height / height);
    }
  };
  Player.prototype.close = function (switching, nextItem) {
    var previous = this.item;
    this.cancelSmartSkip();
    this.smartSkipButton=null;this.smartSkipLabel=null;
    this.resetStreamStats();
    this.cancelSubtitleDownload();
    if (this.episodeResolveRequest && this.episodeResolveRequest.abort) this.episodeResolveRequest.abort(); this.episodeResolveRequest = null;
    if (this.episodeListRequest && this.episodeListRequest.abort) this.episodeListRequest.abort(); this.episodeListRequest = null;
    if (this.episodeProgressRequest && this.episodeProgressRequest.abort) this.episodeProgressRequest.abort(); this.episodeProgressRequest = null;
    if (this.torrentSeriesRequest && this.torrentSeriesRequest.abort) this.torrentSeriesRequest.abort(); this.torrentSeriesRequest = null;
    this.episodeListRevision = (this.episodeListRevision || 0) + 1; this.episodeResolveRevision = (this.episodeResolveRevision || 0) + 1;
    this.torrentSeriesRevision = (this.torrentSeriesRevision || 0) + 1;
    this.episodeResolvePending = false; this.episodeMenuLoading = false; this.episodeAdvancePending = null;
    this.clearScrub(false); this.seekPending = null; this.seekFeedback = null;
    if(this.desktopMediaRequest&&this.desktopMediaRequest.abort)this.desktopMediaRequest.abort();this.desktopMediaRequest=null;
    if(this.hls){try{this.hls.destroy();}catch(_){}this.hls=null;}
    if(this.desktop&&this.desktopMediaLease&&this.options.request){this.options.request('/desktop/media/'+encodeURIComponent(this.desktopMediaLease)+'/0','DELETE',null,function(){});this.desktopMediaLease='';}
    this.save(); this.session += 1; this.menuGeneration += 1;
    if (this.passiveRequest && this.passiveRequest.abort) this.passiveRequest.abort(); this.passiveRequest = null;
    if (this.trackRequest && this.trackRequest.abort) this.trackRequest.abort(); this.trackRequest = null; this.nativeTrackGeneration = (this.nativeTrackGeneration || 0) + 1;
    if (this.journalRequest && this.journalRequest.abort) this.journalRequest.abort(); this.journalRequest=null;
    if ((this.passiveDocument || this.subtitleOwner) && this.options.request) this.options.request('/api/subtitles/embedded?documentId=' + encodeURIComponent(this.passiveDocument || '') + '&owner=' + encodeURIComponent(this.subtitleOwner || ''), 'DELETE', null, function () {});
    this.passiveDocument = '';
    this.subtitleOwner = '';
    if (this.translator) { this.translator.close(); this.translator = null; }
    if (this.video) { this.video.pause(); this.video.removeAttribute('src'); this.video.load(); this.video = null; }
    var releaseTorrent = previous && previous.torrentId && (!switching || !nextItem || nextItem.torrentId !== previous.torrentId);
    var bridge=this.getNativeBridge();
    if (this.native && releaseTorrent && bridge && bridge.closeSourceAndRelease) {
      bridge.closeSourceAndRelease(String(previous.torrentId));
    } else if (this.native) this.call('closeSource');
    if (releaseTorrent && (!this.native || this.desktop&&!this.nativeBridge)) {
      this.options.request('/api/torrent/' + encodeURIComponent(previous.torrentId) + '/release', 'POST', {}, function () {});
    }
    if (this.overlay) { this.overlay.clear(); this.overlay = null; }
    this.passiveTracks=[];this.journalTracks=[];this.passiveUnsupported=[];this.rawNativeSubtitles=[];this.nativeSubtitleTracks=[];this.subtitleTracks=[];this.downloadedSubtitles=[];this.audioTracks=[];this.videoTracks=[];this.qualitySelection=-1;this.chapters=[];this.cachedSubtitleTrack=null;this.fallbackNativeId=null;this.fallbackToken='';
    this.nativeTracksSnapshot = null; this.chaptersSnapshot = null;
    this.item = null; this.queue = []; this.episodeQueueCache = {}; this.episodeMenuChoices = []; this.episodeMenuQueue = []; this.torrentSeasons = []; this.source = ''; this.subtitleQuery = ''; this.menu = ''; this.fullscreen = false;this.desktop=false;
    this.nativeBridge=null;this.native=false;
    this.root.hidden = true; this.root.classList.remove('native-player-active', 'is-fullscreen', 'controls-hidden', 'has-smart-skip');
    document.documentElement.classList.remove('native-playing', 'native-player-fullscreen'); this.root.innerHTML = '';
    if (!switching) { this.endDesktopPlaybackWindow(); this.options.closed(); this.options.focus(this.returnFocus || 'nav-library'); }
  };
  Player.prototype.episodeMenuBody = function () {
    var self = this, b = this.button.bind(this), e = this.options.escape, context = this.item.subtitleContext || {}, body = '';
    if (context.kind === 'tv') {
      var torrentMode = this.isEpisodePlayback() && !this.isOnlineEpisodePlayback();
      var seasons = torrentMode
        ? (this.torrentSeasons || []).slice()
        : (this.item.onlinePlayback && this.item.onlinePlayback.seasons || []).filter(function (season) { return Number(season.episode_count) > 0; });
      if (!seasons.some(function (season) { return Number(season.season_number) === Number(self.episodeMenuSeason); })) {
        seasons.push({ season_number: Number(self.episodeMenuSeason) || 0, name: '', episode_count: 1 });
      }
      seasons.sort(function (a, b) { return Number(a.season_number) - Number(b.season_number); });
      if (seasons.length > 1) {
        body += flickText('<div class="episode-season-row" aria-label="选择季">') + seasons.map(function (season) {
          var number = Number(season.season_number) || 0, label = number === 0 ? flickText('特别篇') : flickText('第 ') + number + flickText(' 季');
          return b('episode-season-' + number, Selection.label(e(label), number === Number(self.episodeMenuSeason)), 'episode-season-' + number, 'aria-pressed="' + (number === Number(self.episodeMenuSeason)) + '" data-episode-season="' + number + '"');
        }).join('') + '</div>';
      } else body += '<strong class="episode-season-heading">' + e(Number(this.episodeMenuSeason) === 0 ? flickText('特别篇') : flickText('第 ') + (Number(this.episodeMenuSeason) || 0) + flickText(' 季')) + '</strong>';
      if (this.episodeMenuLoading) body += '<p class="menu-note" role="status">' + Loading.inline(flickText('正在加载本季集数…')) + '</p>';
      else if (this.episodeMenuError) body += '<p class="menu-error" role="status">' + e(this.episodeMenuError) + '</p>' + b('episode-retry', flickText('重新加载选集'), 'episode-retry');
      else if (!this.episodeMenuChoices.length) body += '<p class="menu-note">' + (this.isEpisodePlayback() && !this.isOnlineEpisodePlayback() ? flickText('当前种子没有识别到这一季的其他视频文件。') : flickText('本季没有可播放的集数。')) + '</p>';
    }
    var choices = context.kind === 'tv' ? this.episodeMenuChoices : [this.item];
    if (choices.length) {
      body += flickText('<div class="episode-choice-list" aria-label="剧集列表">') + choices.map(function (item, index) {
        var number = Number(item.onlineEpisodeNumber || (item.subtitleContext || {}).episode) || 0;
        var episodeName = item.onlineEpisodeName || (item.subtitleContext || {}).episodeName || '';
        var current = item.id === self.item.id, disabled = !!item.upcoming;
        var label = context.kind === 'tv' ? flickText('第 ') + number + flickText(' 集') + (episodeName ? ' · ' + episodeName : '') : (self.item.subtitleContext.displayTitle || self.item.title || flickText('当前影片'));
        var position = current ? Number(self.model.position) || 0 : Number(item.position) || 0;
        var duration = current ? Number(self.model.duration) || Number(item.duration) || 0 : Number(item.duration) || 0;
        var status = disabled ? flickText('尚未播出') : current ? self.model.phase === 'ended' ? flickText('本集已看完') : self.model.phase === 'failed' ? flickText('当前集') : flickText('正在播放') : item.completed ? flickText('已看完') : position > 0 ? flickText('继续观看 ') + formatTime(position) + (duration > 0 ? ' / ' + formatTime(duration) : '') : '';
        var percent = item.completed ? 100 : duration > 0 ? Math.max(0, Math.min(100, position / duration * 100)) : 0;
        var progress = !disabled && (current && position > 0 || item.completed || position > 0) ? '<span class="episode-menu-progress"><span class="progress-track"><span class="progress-value" style="width:' + percent + '%"></span></span><small>' + e(status) + '</small></span>' : '';
        return b('episode-pick-' + index, '<span class="episode-menu-copy"><strong>' + e(label) + '</strong>' + (status && !progress ? '<small>' + e(status) + '</small>' : '') + progress + '</span>', 'episode-pick-' + index, (disabled ? 'disabled aria-disabled="true"' : '') + (current ? ' aria-current="true"' : '') + ' data-episode-choice="' + index + '"');
      }).join('') + '</div>';
    } else if (context.kind !== 'tv') {
      body = b('episode-pick-0', '<span class="episode-menu-copy"><strong>' + e((this.item.subtitleContext || {}).displayTitle || this.item.title || flickText('当前影片')) + flickText('</strong><small>正在播放</small></span>'), 'episode-pick-0', 'aria-current="true" data-episode-choice="0"');
    }
    return '<div class="episode-menu">' + body + '</div>';
  };
  Player.prototype.menuHTML = function (title, body) {
    var trim = this.menu === 'episode-trim';
    return '<div class="menu-heading' + (trim ? ' episode-trim-heading' : '') + '"><strong>' + title + '</strong>' + (this.android ? '' : this.subtitleSettingsParent() ? this.button('menu-back',flickText('返回'),'subtitle-settings-back') : this.button('menu-back', flickText('关闭'), 'menu-close')) + '</div><div class="menu-body' + (trim ? ' episode-trim-scroll' : '') + '">' + body + '</div>' + (trim ? flickText('<p class="episode-trim-footer">有下一集时自动切换，最后一集正常播完。</p>') : '');
  };
  Player.prototype.subtitleSettingsParent = function () {
    if(this.menu==='subtitle-language')return this.subtitleLanguageReturn==='subtitle-settings' ? 'subtitle-setting-language' : '';
    return {'subtitle-size':'subtitle-setting-size','subtitle-translation':'subtitle-setting-translation','translation-language':'translation-language','translation-order':'subtitle-setting-order','subtitle-delay':'subtitle-setting-delay'}[this.menu] || '';
  };
  Player.prototype.returnToSubtitleSettings = function (focus) {
    this.showMenu('subtitle-settings'); this.options.focus(focus);
  };
  // An embedded track extracted to our WebView cache still is an embedded
  // subtitle. externalSubtitleActive describes the renderer, not its identity.
  Player.prototype.isEmbeddedTrackSelected = function (track) {
    if (this.cachedSubtitleTrack != null) return !!track.cached && Number(track.id) === Number(this.cachedSubtitleTrack);
    if (this.externalSubtitleActive) return false;
    return !!track.selected;
  };
  Player.prototype.isDownloadedTrackSelected = function (track) {
    return this.cachedSubtitleTrack == null && this.externalSubtitleActive && this.activeDownloadId != null && this.activeDownloadId === track.id;
  };
  Player.prototype.subtitleMenuEntry = function () {
    var downloaded = -1, rows = this.downloadedSubtitles || [];
    for (var i = 0; i < rows.length; i += 1) if (this.isDownloadedTrackSelected(rows[i])) { downloaded = i; break; }
    if (downloaded >= 0) return 'downloaded-subtitle-' + downloaded;
    var embedded = (this.subtitleTracks || []).filter(this.isEmbeddedTrackSelected.bind(this))[0];
    return embedded ? (embedded.cached ? 'cached-subtitle-' : 'embedded-subtitle-') + embedded.id : 'embedded-subtitle-off';
  };
  Player.prototype.showMenu = function (name, refreshing) {
    this.cancelSubtitleDownload();
    var self = this, b = this.button.bind(this), e = this.options.escape, body = '', title = '';
    var previousMenuFocus = this.options.currentFocus && this.options.currentFocus();
    function choice(id, label, action, selected) {
      return b(id, Selection.label(label,selected), action, 'aria-pressed="' + !!selected + '"');
    }
    function menuGroup(label, content) {
      return '<section class="player-menu-group" aria-label="' + e(label) + '"><h3 class="player-menu-group-heading">' + e(label) + '</h3>' + content + '</section>';
    }
    if (!this.menu) this.menuReturnFocus = document.activeElement && document.activeElement.getAttribute('data-focus') || ({ subtitles: 'player-subtitles', 'subtitle-download': 'player-subtitle-download', 'subtitle-language': 'player-subtitle-download', 'subtitle-settings': 'player-subtitle-settings', quality: 'player-quality', episodes: 'player-episodes' }[name] || 'player-more');
    if (name === 'episodes' && !refreshing) this.episodeMenuFocusCurrent = true;
    this.menu = name; this.menuGeneration += 1; this.paintSmartSkip();
    if (name === 'speed') {
      title = flickText('播放速度');
      body = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(function (rate) { return choice('speed-' + rate, rate + '×', 'rate-' + rate, self.model.speed === rate); }).join('');
    } else if (name === 'quality') {
      title = flickText('清晰度');
      var qualities = (this.videoTracks || []).slice().sort(function (a,b) { return b.width * b.height - a.width * a.height || b.bitrate - a.bitrate; });
      body = flickText('<p class="menu-note">当前画面：<span data-quality-current>') + e(this.videoResolution || flickText('等待画面')) + '</span></p>';
      if (this.native && qualities.length > 1) {
        body += choice('quality-auto',flickText('自动'),'quality-auto',this.qualitySelection < 0);
        body += qualities.map(function (track) { var selected = Number(self.qualitySelection) === Number(track.id); return choice('quality-' + track.id,Model.qualityLabel(track) + ' · ' + e(Model.formatResolution(track.width,track.height)),'quality-' + track.id,selected); }).join('');
        body += flickText('<p class="menu-note">选择固定画质后，缓冲时也不会自动降低清晰度。</p>');
      } else body += '<p class="menu-note">' + (qualities.length === 1 || this.videoResolution ? flickText('当前线路仅提供这一种画质，可返回资源列表更换线路。') : this.native ? Loading.inline(flickText('正在读取可用画质…')) : flickText('浏览器预览暂不支持切换画质。')) + '</p>';
    } else if (name === 'more') {
      title = flickText('播放选项');
      var queueAction = this.item.onlinePlayback ? '' : b('menu-queue', flickText('播放列表 · ') + this.queue.length + flickText(' 个视频'), 'menu-queue');
      body = b('menu-audio', flickText('音轨与音量'), 'menu-audio') + b('menu-chapters', flickText('章节'), 'menu-chapters') + queueAction +
        (this.native && this.item.player === 'media3' ? b('menu-playback-diagnostics', flickText('播放诊断'), 'menu-playback-diagnostics') : '') +
        b('menu-ab', this.loopA == null ? flickText('设置 A 点') : this.loopB == null ? flickText('设置 B 点') : flickText('清除 A–B 循环'), 'loop-ab') + b('menu-repeat', switchRow(flickText('单集循环'), !!this.repeat), 'repeat', 'aria-pressed="' + !!this.repeat + '"') + (!this.desktop && !this.android && this.video && this.video.requestPictureInPicture ? b('menu-pip', flickText('画中画'), 'pip') : '');
    } else if (name === 'episodes') {
      title = this.item.subtitleContext && this.item.subtitleContext.kind === 'tv' ? flickText('选集') : flickText('当前影片');
      body = this.episodeMenuBody();
    } else if (name === 'episode-trim') {
      if (!this.isTMDBSeries()) return;
      title = flickText('跳过片头片尾');
      body = this.episodeTrimMenuBody();
    } else if (name === 'playback-diagnostics') {
      title = flickText('播放诊断');
      body = this.diagnosticMarkup() + b('diagnostics-copy', flickText('复制诊断信息'), 'diagnostics-copy');
    } else if (name === 'audio') {
      title = flickText('音轨与音量');
      body = flickText('<section class="volume-setting"><label class="volume-heading" for="menu-volume">音量<output data-volume-value for="menu-volume">') + Math.round(this.model.volume) + '%</output></label>' +
        flickText('<div class="volume-control" data-volume-control><span aria-hidden="true">0</span><div class="volume-slider"><div class="volume-track" aria-hidden="true"><div data-volume-fill></div></div><input class="volume-range focusable" data-focus="menu-volume" id="menu-volume" type="range" min="0" max="100" step="1" aria-label="音量" value="') + this.model.volume + '"></div><span aria-hidden="true">100</span></div></section>' + b('menu-mute', switchRow(flickText('静音'), !!this.model.muted), 'mute', 'aria-pressed="' + !!this.model.muted + '"');
      var tracks = this.audioTracks;
      if (!this.native && this.video && this.video.audioTracks) {
        tracks = []; for (var i = 0; i < this.video.audioTracks.length; i += 1) { var track = this.video.audioTracks[i]; tracks.push({ id: i, title: track.label || track.language || flickText('音轨 ') + (i + 1), selected: track.enabled }); }
      }
      body += tracks.length ? tracks.map(function (track) { return choice('audio-' + track.id, e(track.title || track.language || flickText('音轨 ') + track.id), 'audio-' + track.id,track.selected); }).join('') : flickText('<p class="menu-note">当前播放器未提供可切换音轨。</p>');
    } else if (name === 'chapters') {
      title = flickText('章节');
      body = this.chapters.length ? this.chapters.map(function (chapter, i) { return b('chapter-' + i, formatTime(chapter.time) + ' · ' + e(chapter.title || flickText('章节 ') + (i + 1)), 'chapter-' + i); }).join('') : flickText('<p class="menu-note">此视频没有章节信息。</p>');
    } else if (name === 'queue') {
      title = flickText('播放列表'); body = this.queue.map(function (item, i) { var label = window.FlickMediaPresentation ? window.FlickMediaPresentation.displayTitle(item) : item.title; return b('queue-' + i, e(label) + (item.id === self.item.id ? flickText(' · 正在播放') : ''), 'queue-' + i); }).join('');
    } else if (name === 'subtitles') {
      title = flickText('选择字幕');
      var embedded = this.subtitleTracks || [], downloaded = this.downloadedSubtitles || [];
      var embeddedBody = embedded.map(function (track) {
        var label = self.trackLabel(track);
        var action = (track.cached ? 'cached-subtitle-' : 'embedded-subtitle-') + track.id;
        var preview = window.FlickTrackLabels && window.FlickTrackLabels.preview ? window.FlickTrackLabels.preview(track,self.uiLocale()) : '';
        return choice(action, '<span class="subtitle-track-label">' + e(label) + '</span>' + (preview ? '<span class="subtitle-track-preview" dir="auto">' + e(preview) + '</span>' : ''), action,self.isEmbeddedTrackSelected(track));
      }).join('');
      var downloadedBody = downloaded.map(function (sub,i) {
        return choice('downloaded-subtitle-' + i,e(sub.track ? self.trackLabel(sub.track) + (sub.release ? ' · ' + sub.release : '') : sub.name),'downloaded-subtitle-' + i,self.isDownloadedTrackSelected(sub));
      }).join('');
      body = choice('embedded-subtitle-off', flickText('<span class="subtitle-track-label">关闭字幕</span><span class="subtitle-action-note">取消当前字幕选择</span>'), 'embedded-subtitle-off', this.subtitleMenuEntry() === 'embedded-subtitle-off' && !this.externalSubtitleActive && !this.subtitleName);
      if (embeddedBody) body += menuGroup(flickText('内置字幕'), embeddedBody);
      if (downloadedBody) body += menuGroup(flickText('已下载字幕'), downloadedBody);
      var readingEmbedded = !embedded.length && this.item.torrentId && this.passiveState !== 'unsupported-container' && this.passiveState !== 'ready';
      if (readingEmbedded) body += '<p class="menu-note" role="status">' + Loading.inline(flickText('正在读取内置字幕…')) + '</p>';
      else if (!embedded.length && !downloaded.length) body += flickText('<p class="menu-note">暂无可选字幕，可从控制栏的下载图标查找。</p>');
      if (this.passiveState === 'unsupported-container') body += flickText('<p class="menu-note">此容器暂不支持缓存字幕抽取，可搜索在线字幕。</p>');
      if ((this.passiveUnsupported || []).length) body += '<p class="menu-note">' + this.passiveUnsupported.map(function (track) { return e((track.title || track.language || track.codec) + '：' + track.reason); }).join('；') + '</p>';
      body += '<div class="menu-divider"></div>' + b('subtitle-toggle', switchRow(flickText('字幕显示'), !!this.overlay.visible, this.overlay.visible ? flickText('暂时不显示，保留已选字幕') : flickText('恢复显示已选字幕')), 'subtitle-toggle', 'aria-pressed="' + !!this.overlay.visible + '"');
    } else if (name === 'subtitle-settings') {
      title = flickText('字幕设置');
      var translation=this.translator,modeLabel={off:flickText('关闭'),bilingual:flickText('双语字幕'),translated:flickText('仅显示译文')}[translation.mode] || flickText('关闭');
      var targetLabel=(window.FlickTranslation.targets.filter(function(item){return item[0]===translation.target;})[0] || [0,flickText('简体中文')])[1];
      body = menuGroup(flickText('字幕显示'),
        b('subtitle-setting-language',subtitleSettingLabel('subtitleLanguage',flickText('字幕语言：')+e(window.FlickSubtitles.language(this.prefs().subtitleLanguages).name)),'subtitle-setting-language') +
        b('subtitle-setting-size',subtitleSettingLabel('subtitleSize',flickText('字幕大小：')+this.prefs().subtitleSize),'menu-subtitle-size') +
        b('subtitle-setting-delay',subtitleDelayRow(this.overlay.delay),'menu-subtitle-delay')) +
        menuGroup(flickText('字幕翻译'),
        b('subtitle-setting-translation',subtitleSettingLabel('subtitleTranslate',flickText('字幕翻译：')+modeLabel),'menu-subtitle-translation') +
        b('translation-language',subtitleSettingLabel('subtitleTarget',flickText('翻译为：')+e(targetLabel)),'translation-language') +
        b('subtitle-setting-order',subtitleSettingLabel('subtitleOrder',flickText('双语排列：')+((this.prefs().subtitleOrder || 'original-first')==='original-first'?flickText('原文在上 · 译文在下'):flickText('译文在上 · 原文在下'))),'menu-translation-order') +
        '<p class="menu-note" role="status" data-translation-status></p>' + (translation.mode==='off' ? '' : b('translation-retry',subtitleSettingLabel('retry',flickText('重新尝试翻译')),'translation-retry')));
    } else if (name === 'subtitle-size') {
      title = flickText('字幕大小');
      body = flickText('<section class="subtitle-size-setting"><label class="subtitle-size-heading" for="subtitle-size">字幕字号<output data-subtitle-size-value for="subtitle-size">') + this.prefs().subtitleSize + '</output></label>' +
        flickText('<div class="subtitle-size-control" data-subtitle-size-control><span aria-hidden="true">小</span><div class="subtitle-size-slider"><div class="subtitle-size-track" aria-hidden="true"><div data-subtitle-size-fill></div></div><input class="subtitle-size-range focusable" id="subtitle-size" data-focus="subtitle-size" type="range" min="16" max="56" step="1" aria-label="字幕字号" value="') + this.prefs().subtitleSize + flickText('"></div><span aria-hidden="true">大</span></div>') +
        '<div class="subtitle-size-reset">' + b('subtitle-size-reset', flickText('恢复默认字号（28）'), 'subtitle-size-reset') + '</div>' +
        flickText('<div class="subtitle-size-preview" aria-label="字幕字号预览"><span data-subtitle-size-preview>字幕预览 Aa</span></div><p class="menu-note">') + (this.android ? flickText('左右键调整字号') : flickText('拖动或用左右键调整字号')) + '</p></section>';
    } else if (name === 'subtitle-delay') {
      title = flickText('字幕延迟');
      body = '<div class="subtitle-delay">'+b('subtitle-earlier',flickText('提前 0.1 秒'),'subtitle-earlier')+b('subtitle-later',flickText('延后 0.1 秒'),'subtitle-later')+flickText('</div><p class="menu-note" data-subtitle-delay>字幕延迟 ')+this.overlay.delay.toFixed(1)+flickText(' 秒</p>');
    } else if (name === 'subtitle-translation') {
      title = flickText('字幕翻译');
      body = flickText('<p class="menu-note">开启后将发送字幕文本进行翻译。</p>') +
        [['off',flickText('关闭')],['bilingual',flickText('双语字幕')],['translated',flickText('仅显示译文')]].map(function(item){return choice('translation-mode-'+item[0],item[1],'translation-mode-'+item[0],self.translator.mode===item[0]);}).join('');
    } else if (name === 'translation-order') {
      title = flickText('双语排列');
      body = [['original-first',flickText('原文在上 · 译文在下')],['translation-first',flickText('译文在上 · 原文在下')]].map(function(item){return choice('translation-order-'+item[0],item[1],'translation-order-'+item[0],(self.prefs().subtitleOrder || 'original-first')===item[0]);}).join('');
    } else if (name === 'translation-language') {
      title = flickText('选择翻译语言');
      body = window.FlickTranslation.targets.map(function (item) { return choice('translation-target-' + item[0],subtitleLanguageLabel(item[0],e(item[1])),'translation-target-' + item[0],self.translator.target === item[0]); }).join('');
    } else if (name === 'subtitle-language') {
      title = this.subtitleLanguageReturn==='subtitle-settings' ? flickText('优先字幕语言') : flickText('选择下载语言');
      var preferred = window.FlickSubtitles.language(this.downloadLanguage || this.prefs().subtitleLanguages).code;
      body = window.FlickSubtitles.languages.map(function (item) { return choice('subtitle-language-' + item[0],subtitleLanguageLabel(item[0],e(item[1])),'subtitle-language-' + item[0],item[0] === preferred); }).join('');
    } else if (name === 'subtitle-download') {
      title = flickText('下载字幕');
      var identity = this.item.subtitleContext || {}, identified = /^tt\d{5,12}$/i.test(identity.imdbId || '');
      body = b('subtitle-language-change',flickText('语言：') + window.FlickSubtitles.language(this.downloadLanguage || this.prefs().subtitleLanguages).name + ' ▾','subtitle-language-change') +
        (identified ? '<p class="menu-note">' + e(identity.title || this.item.title) + (identity.kind === 'tv' && identity.episode ? ' · S' + identity.season + 'E' + identity.episode : '') + '</p>' : flickText('<label class="menu-label">搜索片名<input class="focusable" id="subtitle-query" data-focus="subtitle-query" value="') + e(this.subtitleQuery || identity.title || this.item.query || this.item.title) + '"></label>') +
        b('subtitle-run-search', flickText('搜索在线字幕'), 'subtitle-run-search') + '<div class="subtitle-results" role="status"></div>';
    } else return;
    if(name==='subtitle-settings' || this.subtitleSettingsParent())body+='<p class="menu-note" role="status" aria-live="polite" data-subtitle-preferences-status></p>'+b('subtitle-preferences-retry',flickText('重试保存'),'subtitle-preferences-retry','hidden data-subtitle-preferences-retry');
    var panel = this.root.querySelector('.player-menu'); panel.hidden = false;
    if (panel.classList) panel.classList.toggle('episode-trim-panel', name === 'episode-trim');
    var markup = this.menuHTML(title, body);
    if (name === 'subtitles' && refreshing && this.subtitleMenuMarkup === markup) return false;
    this.subtitleMenuMarkup = name === 'subtitles' ? markup : '';
    panel.innerHTML = markup;
    this.bindMenu();
    var entry = 'menu-back';
    if (name === 'subtitles') entry = this.subtitleMenuEntry();
    else if (name === 'subtitle-settings') entry = 'subtitle-setting-language';
    else if (name === 'subtitle-language') entry = 'subtitle-language-' + preferred;
    else if(name==='subtitle-size')entry='subtitle-size';
    else if(name==='subtitle-translation')entry='translation-mode-'+this.translator.mode;
    else if(name==='translation-language')entry='translation-target-'+this.translator.target;
    else if(name==='translation-order')entry='translation-order-'+(this.prefs().subtitleOrder || 'original-first');
    else if(name==='subtitle-delay')entry='subtitle-earlier';
    else if (name === 'episodes') {
      var currentEpisodeFocus = this.currentEpisodeMenuFocus(panel);
      if (currentEpisodeFocus) entry = currentEpisodeFocus;
      else if (this.android) {
        var episodeFallback = panel.querySelector('.focusable:not([disabled])');
        if (!episodeFallback) {
          episodeFallback = panel.querySelector('.menu-body'); episodeFallback.classList.add('focusable'); episodeFallback.setAttribute('data-focus', 'menu-content'); episodeFallback.setAttribute('tabindex', '-1');
        }
        entry = episodeFallback.getAttribute('data-focus');
      }
    }
    else if (name === 'playback-diagnostics') {
      var diagnosticsBody = panel.querySelector('.menu-body');
      diagnosticsBody.classList.add('focusable');
      diagnosticsBody.setAttribute('data-focus', 'menu-content');
      diagnosticsBody.setAttribute('tabindex', '-1');
      entry = 'menu-content';
    }
    else if (this.android) {
      var first = panel.querySelector('.focusable:not([disabled])');
      if (!first) {
        first = panel.querySelector('.menu-body'); first.classList.add('focusable'); first.setAttribute('data-focus', 'menu-content'); first.setAttribute('tabindex', '-1');
      }
      entry = first.getAttribute('data-focus');
    }
    if (!refreshing) { this.options.focus(entry); if (name === 'episodes' && entry.indexOf('episode-pick-') === 0) this.episodeMenuFocusCurrent = false; this.showControls(); }
    else if (name === 'episodes' || name === 'episode-trim') {
      var currentEpisodeFocus = name === 'episodes' && this.episodeMenuFocusCurrent ? this.currentEpisodeMenuFocus(panel) : '';
      if (currentEpisodeFocus) { this.options.focus(currentEpisodeFocus); this.episodeMenuFocusCurrent = false; }
      else if (previousMenuFocus && panel.querySelector('[data-focus="' + previousMenuFocus + '"]')) this.options.focus(previousMenuFocus);
      else { var firstMenuFocus = panel.querySelector('.focusable:not([disabled])'); if (firstMenuFocus) this.options.focus(firstMenuFocus.getAttribute('data-focus')); }
    }
    if (name === 'subtitle-download') this.searchSubtitles();
    this.updateTranslationStatus(); this.updateSubtitlePreferencesStatus();
  };
  Player.prototype.refreshQualityMenu = function () {
    if (this.menu !== 'quality') return;
    var active = document.activeElement && document.activeElement.getAttribute('data-focus');
    this.showMenu('quality');
    if (active) this.options.focus(active);
  };
  Player.prototype.bindMenu = function () {
    var self = this, panel = this.root.querySelector('.player-menu');
    Array.prototype.forEach.call(panel.querySelectorAll('[data-player-action]'), function (button) { button.addEventListener('click', function () { self.menuAction(this.getAttribute('data-player-action')); }); });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-subtitle-delay-step]'), function (arrow) {
      arrow.addEventListener('click', function (event) {
        event.stopPropagation();
        self.adjustSubtitleDelay(Number(arrow.getAttribute('data-subtitle-delay-step')));
      });
    });
    var volume = panel.querySelector('#menu-volume');
    if (volume) {
      var volumeControl = panel.querySelector('[data-volume-control]');
      volume.addEventListener('focus', function () { volumeControl.classList.add('is-volume-focused'); });
      volume.addEventListener('blur', function () { volumeControl.classList.remove('is-volume-focused'); });
      volume.addEventListener('input', function () {
        var value = self.paintVolume(this);
        self.model.volume = value; self.runtime.volume = value;
        if (self.video) self.video.volume = value / 100; else self.command('volume', value);
      });
      self.paintVolume(volume);
    }
    var size = panel.querySelector('#subtitle-size');
    if (size) {
      var sizeControl = panel.querySelector('[data-subtitle-size-control]');
      size.addEventListener('focus', function () {
        sizeControl.classList.add('is-size-focused');
        var scroller = panel.querySelector('.menu-body'), sample = panel.querySelector('.subtitle-size-setting');
        var bounds = scroller.getBoundingClientRect(), rect = sample.getBoundingClientRect(), scale = bounds.height / scroller.offsetHeight || 1;
        if (rect.bottom > bounds.bottom) scroller.scrollTop += (rect.bottom - bounds.bottom) / scale + 10;
        rect = sample.getBoundingClientRect();
        if (rect.height <= bounds.height && rect.top < bounds.top) scroller.scrollTop -= (bounds.top - rect.top) / scale + 10;
      });
      size.addEventListener('blur', function () { sizeControl.classList.remove('is-size-focused'); });
      size.addEventListener('input', function () { self.updateSubtitleSize(this); });
      self.updateSubtitleSize(size);
    }
  };
  Player.prototype.paintVolume = function (input) {
    var value = Math.max(0, Math.min(100, Math.round(Number(input.value) || 0)));
    if(Number(input.value)!==value)input.value=value;
    paintAttribute(input,'aria-valuetext',value + '%');
    paintProperty(this.root.querySelector('[data-volume-value]'),'textContent',value + '%');
    paintStyle(this.root.querySelector('[data-volume-fill]'),'width',value + '%');
    return value;
  };
  Player.prototype.updateSubtitleSize = function (input) {
    var size = Math.max(16, Math.min(56, Number(input.value) || 28));
    var changed=this.prefs().subtitleSize!==size;
    this.prefs().subtitleSize = size; input.setAttribute('aria-valuetext', String(size));
    this.root.querySelector('[data-subtitle-size-value]').textContent = size;
    this.root.querySelector('[data-subtitle-size-preview]').style.fontSize = size + 'px';
    this.root.querySelector('[data-subtitle-size-fill]').style.width = ((size - 16) / 40 * 100) + '%';
    this.overlay.configure(true, size); this.overlay.update(this.model.position);
    if(changed)this.persistSubtitlePreferences();
  };
  Player.prototype.adjustSubtitleDelay = function (delta) {
    var previous = Number(this.overlay.delay) || 0;
    var next = Math.max(-60, Math.min(60, Math.round((previous + delta) * 10) / 10));
    if (next === previous) return;
    this.overlay.delay = next;
    this.prefs().subtitleDelay = next;
    this.overlay.update(this.model.position);
    this.persistSubtitlePreferences();
    paintProperty(this.root.querySelector('[data-subtitle-delay]'), 'textContent', flickText('字幕延迟 ') + next.toFixed(1) + flickText(' 秒'));
    paintProperty(this.root.querySelector('[data-inline-subtitle-delay]'), 'textContent', subtitleDelayValue(next));
    paintAttribute(this.root.querySelector('[data-focus="subtitle-setting-delay"]'), 'aria-label', flickText('字幕延迟') + ' ' + subtitleDelayValue(next) + '，' + flickText('左右键 ±0.1 秒') + '，' + flickText('正数延后，负数提前'));
  };
  Player.prototype.menuAction = function (action) {
    var value;
    if (action === 'menu-close') this.closeMenu();
    else if (action === 'subtitle-settings-back') this.back();
    else if (action === 'subtitle-preferences-retry') { if(this.options.retryPreferences && !(this.options.preferenceStatus && this.options.preferenceStatus().saving))this.options.retryPreferences(); }
    else if (action === 'subtitle-setting-language') { this.subtitleLanguageReturn='subtitle-settings';this.showMenu('subtitle-language'); }
    else if (action === 'diagnostics-copy') {
      var bridge = window.FlickTVApp, text = this.diagnosticText();
      if (bridge && typeof bridge.copyText === 'function') bridge.copyText(text);
      else if (window.navigator && window.navigator.clipboard && window.navigator.clipboard.writeText) window.navigator.clipboard.writeText(text);
      else if (this.options.toast) this.options.toast(flickText('当前环境不支持复制'));
    }
    else if (action.indexOf('quality-') === 0) {
      value = action === 'quality-auto' ? -1 : Number(action.slice(8));
      if (value < 0 || (this.videoTracks || []).some(function (t) { return Number(t.id) === value; })) { if (!this.setDesktopQuality(value)) this.command('quality',value); this.closeMenu(); }
    }
    else if (action === 'subtitle-size-reset') {
      var size = this.root.querySelector('#subtitle-size'); size.value = 28; this.updateSubtitleSize(size);
    }
    else if (action === 'translation-language') this.showMenu('translation-language');
    else if (action.indexOf('translation-order-') === 0) {
      this.prefs().subtitleOrder = action.slice('translation-order-'.length);
      this.overlay.setOrder(this.prefs().subtitleOrder); this.persistSubtitlePreferences(); this.returnToSubtitleSettings('subtitle-setting-order');
    }
    else if (action.indexOf('translation-mode-') === 0) {
      this.translationMode = action.slice('translation-mode-'.length); this.prefs().subtitleTranslationMode=this.translationMode;
      this.translator.configure(this.translationMode, this.translator.target); this.subtitlePollAt = 0; this.persistSubtitlePreferences(); this.returnToSubtitleSettings('subtitle-setting-translation');
    } else if (action.indexOf('translation-target-') === 0) {
      this.translationTarget = action.slice('translation-target-'.length); this.prefs().subtitleTranslationTarget=this.translationTarget;
      this.translator.configure(this.translator.mode, this.translationTarget); this.restoreCachedTracks(); this.persistSubtitlePreferences(); this.returnToSubtitleSettings('translation-language');
    } else if (action === 'translation-retry') this.translator.retry();
    else if (action === 'episodes') this.openEpisodeMenu();
    else if (action === 'episode-trim') { if (this.isTMDBSeries()) this.showMenu('episode-trim'); }
    else if (action === 'episode-trim-smart-auto') {
      if (!this.isTMDBSeries()) return;
      var smartPrefs=this.prefs(),enableSmart=smartPrefs.smartAutoSkip!==true;
      smartPrefs.smartAutoSkip=enableSmart;
      if(enableSmart&&this.smartSkipState)this.smartSkipState.autoEnableAt=Number(this.model.position)||0;
      if(this.options.persistPreferences)this.options.persistPreferences();
      this.paintEpisodeTrimMarkers();this.paintSmartSkip();
      this.showMenu('episode-trim',true);
    }
    else if (action === 'episode-trim-intro-toggle' || action === 'episode-trim-outro-toggle') {
      if (!this.isTMDBSeries()) return;
      var trimToggle = this.episodeTrimSettings(), toggleField = action === 'episode-trim-intro-toggle' ? 'skipIntro' : 'skipOutro';
      trimToggle[toggleField] = !trimToggle[toggleField];
      if (this.saveEpisodeTrim(trimToggle, toggleField === 'skipIntro' ? 'introEndSeconds' : 'outroStartSeconds')) {
        var savedTrimToggle = this.episodeTrimSettings();
        if (toggleField === 'skipIntro') { this.trimIntroPending = !!(savedTrimToggle.skipIntro && savedTrimToggle.introEndSeconds > this.model.position); this.trimIntroHandled = !this.trimIntroPending; }
        else { this.trimOutroArmed = !!(savedTrimToggle.skipOutro && this.model.position < savedTrimToggle.outroStartSeconds); this.trimOutroHandled = false; }
        this.showMenu('episode-trim', true);
        if (toggleField === 'skipIntro' && this.trimIntroPending) this.checkEpisodeTrim(this.model.position);
      }
    }
    else if (action === 'episode-trim-mark-intro' || action === 'episode-trim-mark-outro') {
      if (!this.isTMDBSeries() || this.scrub || !(this.model.duration > 0)) return;
      var trimMark = this.episodeTrimSettings(), introMark = action === 'episode-trim-mark-intro';
      var markedAt = Math.max(0, Math.min(this.model.duration - 1, Math.round(this.model.position)));
      if (markedAt <= 0) { if (this.options.toast) this.options.toast(flickText('请先播放到需要标记的位置')); return; }
      var pointField = introMark ? 'introEndSeconds' : 'outroStartSeconds';
      trimMark[pointField] = markedAt;
      if (introMark) trimMark.skipIntro = true;
      else trimMark.skipOutro = true;
      if (this.saveEpisodeTrim(trimMark, pointField)) {
        var savedTrimMark = this.episodeTrimSettings();
        if (introMark) { this.trimIntroPending = false; this.trimIntroHandled = true; }
        else { this.trimOutroHandled = false; this.trimOutroArmed = !!(savedTrimMark.skipOutro && this.model.position < savedTrimMark.outroStartSeconds); }
        this.showMenu('episode-trim', true);
      }
    }
    else if (action === 'episode-retry') this.loadEpisodeSeason(this.episodeMenuSeason, true);
    else if (action.indexOf('episode-season-') === 0) { this.episodeMenuFocusCurrent = false; this.loadEpisodeSeason(Number(action.slice('episode-season-'.length)), true); }
    else if (action.indexOf('episode-pick-') === 0) {
      var episode = this.episodeMenuChoices[Number(action.slice('episode-pick-'.length))];
      if (episode && !episode.upcoming) {
        if (episode.id === this.item.id) this.closeMenu();
        else this.selectQueueItem(episode, this.episodeMenuQueue, false);
      }
    }
    else if (action === 'subtitle-language-change') {
      var queryInput = this.root.querySelector('#subtitle-query');
      if (queryInput) this.subtitleQuery = queryInput.value;
      this.subtitleLanguageReturn='subtitle-download';this.showMenu('subtitle-language');
    } else if (action.indexOf('subtitle-language-') === 0) {
      this.downloadLanguage = window.FlickSubtitles.language(action.slice('subtitle-language-'.length)).code;
      this.prefs().subtitleLanguages = this.downloadLanguage;
      this.persistSubtitlePreferences();
      if(this.subtitleLanguageReturn==='subtitle-settings') { this.autoSelectPreferredSubtitle();this.returnToSubtitleSettings('subtitle-setting-language'); }
      else this.showMenu('subtitle-download');
    }
    else if (action.indexOf('menu-') === 0) this.showMenu(action.slice(5));
    else if (action.indexOf('rate-') === 0) { value = Number(action.slice(5)); if (this.video) this.video.playbackRate = value; else this.command('speed', value); this.closeMenu(); }
    else if (action === 'mute') { if (this.video) this.video.muted = !this.video.muted; else this.command('mute', !this.model.muted); this.closeMenu(); }
    else if (action.indexOf('audio-') === 0) {
      value = Number(action.slice(6));
      if (this.video && this.video.audioTracks) { for (var i = 0; i < this.video.audioTracks.length; i += 1) this.video.audioTracks[i].enabled = i === value; }
      else this.command('audio', value); this.closeMenu();
    } else if (action.indexOf('cached-subtitle-') === 0) {
      this.selectCachedSubtitle(Number(action.slice('cached-subtitle-'.length)), true); this.closeMenu(); this.render();
    } else if (action.indexOf('embedded-subtitle-') === 0) {
      var embeddedId = action.slice('embedded-subtitle-'.length);
      this.selectEmbeddedSubtitle(embeddedId === 'off' ? 'off' : Number(embeddedId), true);
      this.closeMenu(); this.render();
    } else if (action.indexOf('downloaded-subtitle-') === 0) {
      var sub = this.downloadedSubtitles[Number(action.slice('downloaded-subtitle-'.length))];
      if (sub && this.useDownloadedSubtitle(sub)) { this.closeMenu(); this.render(); }
    } else if (action.indexOf('chapter-') === 0) { this.seek(this.chapters[Number(action.slice(8))].time); this.closeMenu(); }
    else if (action.indexOf('queue-') === 0) { this.selectQueueItem(this.queue[Number(action.slice(6))], this.queue, false); }
    else if (action === 'loop-ab') {
      if (this.loopA == null) this.loopA = this.model.position;
      else if (this.loopB == null) { if (this.model.position <= this.loopA + 0.2) { this.options.toast(flickText('B 点必须晚于 A 点')); return; } this.loopB = this.model.position; }
      else { this.loopA = null; this.loopB = null; }
      this.command('ab-loop', { a: this.loopA, b: this.loopB }); this.closeMenu(); this.render();
    } else if (action === 'repeat') { this.repeat = !this.repeat; this.command('repeat', this.repeat); this.closeMenu(); this.render(); }
    else if (action === 'pip') this.pip();
    else if (action === 'subtitle-run-search') this.searchSubtitles();
    else if (action === 'subtitle-toggle') {
      this.overlay.visible = !this.overlay.visible;
      if (this.activeImageSubtitleId != null) this.command('subtitle', { id: this.activeImageSubtitleId, image: this.overlay.visible });
      this.overlay.update(this.model.position); this.closeMenu();
    }
    else if (action === 'subtitle-earlier' || action === 'subtitle-later') {
      this.adjustSubtitleDelay(action === 'subtitle-earlier' ? -0.1 : 0.1);
    }
  };
  Player.prototype.closeMenu = function () {
    if (!this.item) return;
    var canceledEpisodeResolve = this.menu === 'episodes' && !!this.episodeResolveRequest;
    var resumeAfterCancel = this.menu === 'episodes' ? this.cancelEpisodeResolve() : false;
    this.cancelSubtitleDownload();
    this.menu = ''; this.subtitleMenuMarkup = ''; this.menuGeneration += 1; this.root.querySelector('.player-menu').hidden = true;
    this.options.persistPreferences(); this.options.focus(this.menuReturnFocus || 'player-toggle'); this.menuReturnFocus = ''; this.showControls(); this.paintSmartSkip();
    if (resumeAfterCancel && this.model.phase === 'paused') this.toggle();
    else if (canceledEpisodeResolve) this.render();
  };
  Player.prototype.searchSubtitles = function () {
    this.cancelSubtitleDownload();
    this.subtitleSearchFingerprint = '';
    var self = this, session = this.session, generation = ++this.menuGeneration;
    var panel = this.root.querySelector('.player-menu'), results = panel.querySelector('.subtitle-results');
    if (!results) return;
    var queryInput = panel.querySelector('#subtitle-query');
    var query = queryInput ? queryInput.value : (this.item.subtitleContext || {}).title || this.item.query || this.item.title;
    var languages = this.downloadLanguage || window.FlickSubtitles.language(this.prefs().subtitleLanguages).code;
    this.subtitleQuery = query;
    results.innerHTML = '<p class="menu-note" data-subtitle-summary>'+Loading.inline(flickText('正在搜索字幕…'))+'</p><div class="subtitle-result-items" data-subtitle-items></div>';
    results.setAttribute('aria-busy','true');
    var identity = this.item.subtitleContext || { kind: this.item.kind, season: this.item.season || 0, episode: this.item.episode || 0 };
    var providers = ['opensubtitles-public'];
    if (/^tt\d{5,12}$/i.test(identity.imdbId || '') && (!identity.title || String(query).trim().toLowerCase() === String(identity.title).trim().toLowerCase())) providers.push('subtitledb');
    if (this.supplementalSubtitleAllowed(identity, languages)) providers.push('xunlei', 'shooter');
    var pending={xhrs:[],results:results,choices:[],seen:{},remaining:providers.length,errors:[],response:null,partial:false};this.subtitleSearchRequest=pending;
    var summary=results.querySelector('[data-subtitle-summary]'),list=results.querySelector('[data-subtitle-items]');
    function received(provider,error,response) {
      if (self.session !== session || self.menuGeneration !== generation || self.menu !== 'subtitle-download' || self.subtitleSearchRequest!==pending) return;
      pending.remaining--;
      if (error) pending.errors.push(error);
      else {
        response=response||{};
        if (!pending.response || provider==='opensubtitles-public') pending.response=response;
        pending.partial=pending.partial||!!response.partial;
        if (response.torrentFingerprint) self.subtitleSearchFingerprint=response.torrentFingerprint;
        var markup='';
        (response.items||[]).slice(0,30).forEach(function(choice) {
          var key=provider+':'+choice.fileId;
          if (pending.seen[key] || pending.choices.length>=60) return;
          pending.seen[key]=true;choice.provider=provider;
          var i=pending.choices.length;pending.choices.push(choice);
          var sourceName={subtitledb:'SubtitleDB',xunlei:flickText('迅雷'),shooter:flickText('射手')}[provider] || 'OpenSubtitles';
          markup+='<button class="subtitle-choice focusable" data-focus="subtitle-choice-' + i + '" data-choice="' + i + '"><strong>' + self.options.escape(choice.release || choice.fileName) + '</strong><span>' + self.options.escape(choice.track ? self.trackLabel(choice.track) : (choice.languageLabel || window.FlickSubtitles.language(choice.language).name)) + ' · ' + sourceName + (choice.previousTorrentChoice ? flickText(' · 此文件上次选择') : '') + (choice.hashMatch ? (response.matchMode === 'fingerprint' ? flickText(' · 文件指纹一致') : flickText(' · 服务标记匹配')) : '') + (!choice.track && choice.hearingImpaired ? ' · SDH' : '') + (choice.downloadsKnown===false?'':' · ' + (choice.downloads||0) + flickText(' 次下载')) + '</span></button>';
        });
        // Keep the original source first without rebuilding or renumbering rows.
        // If its response arrives late, keep the focused supplementary row visible.
        if(markup){
          var anchor=list.querySelector('.is-focused'),scrollBody=panel.querySelector('.menu-body');
          var anchorTop=anchor?anchor.getBoundingClientRect().top:0;
          list.insertAdjacentHTML(provider==='opensubtitles-public'?'afterbegin':'beforeend',markup);
          if(anchor&&scrollBody){
            var scale=scrollBody.getBoundingClientRect().height/scrollBody.offsetHeight||1;
            scrollBody.scrollTop+=(anchor.getBoundingClientRect().top-anchorTop)/scale;
          }
        }
        Array.prototype.forEach.call(list.querySelectorAll('[data-choice]'),function(button){
          if(button.flickSubtitleBound)return;
          button.flickSubtitleBound=true;
          button.addEventListener('click',function(){self.downloadSubtitle(pending.choices[Number(this.getAttribute('data-choice'))],this);});
        });
      }
      var choices=pending.choices;
      response=pending.response||{};
      var fallbackNote = {
        'hash-unavailable': flickText('视频文件指纹暂不可用，以下为片名/IMDb结果'),
        'sidecar-unavailable': flickText('指纹服务暂不可用，以下为片名/IMDb结果')
      }[response.hashFallbackReason];
      if (!fallbackNote && response.fingerprintMode === 'no-match') fallbackNote = flickText('未找到指纹一致字幕，以下为片名/IMDb结果');
      var previousChoiceNote = choices.some(function (choice) { return choice.previousTorrentChoice; }) ? flickText(' · 已标记此文件上次选择') : '';
      var note=(response.fixture ? flickText('预览字幕 · ') : response.matchMode === 'fingerprint' ? (providers.length>1?flickText('原来源已按文件指纹筛选 · '):flickText('已按当前视频文件指纹筛选 · ')) : response.matchMode === 'imdb' ? flickText('已按 IMDb 匹配 · ') : flickText('按片名搜索 · ')) + choices.length + flickText(' 个结果') + previousChoiceNote + (fallbackNote ? ' · ' + fallbackNote : '') + (pending.errors.length ? flickText(' · 部分来源暂不可用') : '') + (pending.partial ? flickText(' · 部分语言暂不可用') : '');
      if(pending.remaining)summary.innerHTML=Loading.inline(note+flickText(' · 其他来源搜索中…'));
      else{
        self.subtitleSearchRequest=null;results.removeAttribute('aria-busy');
        if(pending.errors.length===providers.length){summary.className='menu-error';summary.textContent=pending.errors[0].message;return;}
        summary.textContent=note;
        if(!choices.length)list.innerHTML=flickText('<p class="menu-note">该语言没有匹配字幕，可切换语言后重试。</p>');
      }
    }
    providers.forEach(function(provider){
      var body={query:query,title:self.item.title,languages:languages,locale:self.uiLocale(),subtitleContext:identity};
      if(provider==='opensubtitles-public'){body.torrentId=self.item.torrentId||null;body.index=self.item.index||0;}
      else body.provider=provider;
      pending.xhrs.push(self.options.request('/api/subtitles/search','POST',body,function(error,response){received(provider,error,response);}));
    });
  };
  Player.prototype.supplementalSubtitleAllowed = function (identity, languages) {
    identity=identity || {};
    var kind=String(identity.kind || '').toLowerCase();
    if (kind === 'tv' || kind === 'show' || kind === 'series') {
      var season=Number(identity.season), episode=Number(identity.episode);
      if (!Number.isInteger(season) || season < 0 || !Number.isInteger(episode) || episode < 1) return false;
    } else if (kind !== 'movie') return false;
    var original=String(identity.originalLanguage || '').toLowerCase().split('-')[0];
    if (!original || ['zh','zho','chi','cmn','yue','wuu','nan','hak','gan','hsn','cdo','cjy','cpx','czh','czo','mnp','lzh','och','ltc'].indexOf(original)>=0) return false;
    var code=window.FlickSubtitles.language(languages).code;
    return code === 'chi' || code === 'zht';
  };
  Player.prototype.downloadSubtitle = function (choice, button) {
    if(this.subtitleDownloadRequest)return;
    this.cancelSubtitleSearch(false);
    var self = this, session = this.session, generation = ++this.menuGeneration;
    var label=button.querySelector('span');
    var pending={xhr:null,button:button,label:label,html:label.innerHTML};this.subtitleDownloadRequest=pending;
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-choice]'), function (item) { item.disabled = item!==button; });
    button.setAttribute('aria-busy','true');
    Loading.set(label,flickText('正在下载字幕…'),true);
    pending.xhr=this.options.request('/api/subtitles/download', 'POST', {
      fileId: choice.fileId, provider: choice.provider || 'opensubtitles-public', fileName: choice.fileName, language: choice.language, release: choice.release,
      downloads: choice.downloads, hashMatch: choice.hashMatch, hearingImpaired: choice.hearingImpaired, videoStem: this.item.title, torrentFingerprint: this.subtitleSearchFingerprint || ''
    }, function (error, result) {
      if (self.session !== session || self.menuGeneration !== generation || self.menu !== 'subtitle-download' || self.subtitleDownloadRequest!==pending) return;
      self.subtitleDownloadRequest=null;button.removeAttribute('aria-busy');label.removeAttribute('aria-busy');
      Array.prototype.forEach.call(self.root.querySelectorAll('[data-choice]'), function (item) { item.disabled = false; });
      if (error) { button.querySelector('span').textContent = flickText('下载失败，点击重试：') + flickText(error.message); return; }
      var release = choice.release || choice.fileName;
      var sub = { id: String(choice.provider || '') + ':' + choice.fileId, name: (choice.track ? self.trackLabel(choice.track) : window.FlickSubtitles.language(choice.language).name) + ' · ' + release, release:release, track:choice.track, language:choice.track ? choice.track.lang_bcp47 : choice.language, text: result.text, extension: result.extension };
      if (!self.useDownloadedSubtitle(sub)) { button.querySelector('span').textContent = flickText('未识别到字幕时间轴，请选择其他版本'); return; }
      self.downloadedSubtitles = self.downloadedSubtitles.filter(function (item) { return item.id !== sub.id; }).slice(-9).concat([sub]);
      self.closeMenu(); self.render(); self.options.toast(result.cached ? flickText('已加载缓存字幕') : flickText('字幕已载入'));
    });
  };
  Player.prototype.cancelSubtitleSearch = function(clear){
    var search=this.subtitleSearchRequest;this.subtitleSearchRequest=null;
    if(search){
      (search.xhrs||[]).forEach(function(xhr){if(xhr&&xhr.abort)xhr.abort();});
      search.results.removeAttribute('aria-busy');
      if(clear)search.results.innerHTML='';
      else{var summary=search.results.querySelector('[data-subtitle-summary]');if(summary)summary.textContent=search.choices.length+flickText(' 个结果');}
    }
  };
  Player.prototype.cancelSubtitleDownload = function(){
    this.cancelSubtitleSearch(true);
    var pending=this.subtitleDownloadRequest;this.subtitleDownloadRequest=null;
    if(pending&&pending.xhr&&pending.xhr.abort)pending.xhr.abort();
    if(pending&&pending.button){
      pending.button.removeAttribute('aria-busy');pending.label.removeAttribute('aria-busy');pending.label.innerHTML=pending.html;
      Array.prototype.forEach.call(this.root.querySelectorAll('[data-choice]'),function(item){item.disabled=false;});
    }
  };
  Player.prototype.mergeSubtitleTracks = function () {
    var self = this, nativeTracks = this.nativeSubtitleTracks || [];
    var passive=(this.passiveTracks || []).slice();
    (this.journalTracks||[]).forEach(function(track){if(!passive.some(function(current){return current.id===track.id;}))passive.push(track);});
    this.subtitleTracks = passive.map(function (track) {
      var copy = {}; Object.keys(track).forEach(function (key) { copy[key] = track[key]; });
      var native = self.nativeForCachedSubtitle(track);
      copy.cached = true;
      copy.selected = self.cachedSubtitleTrack != null
        ? Number(self.cachedSubtitleTrack) === Number(track.id)
        : !self.externalSubtitleActive && !!native && (self.nativeSubtitleSelection != null
          ? Number(self.nativeSubtitleSelection) === Number(native.id)
          : !!native.selected);
      return copy;
    }).concat(nativeTracks.filter(function (track) {
      return !(self.item && self.item.torrentId) || track.image || !passive.some(function(cached) { var native = self.nativeForCachedSubtitle(cached); return native && native.id === track.id; });
    }).map(function (track) {
      var copy = {}; Object.keys(track).forEach(function (key) { copy[key] = track[key]; });
      if (self.cachedSubtitleTrack != null || self.externalSubtitleActive) copy.selected = false;
      else if (self.nativeSubtitleSelection != null) copy.selected = copy.id === self.nativeSubtitleSelection;
      return copy;
    }));
    if (window.FlickTrackLabels) this.subtitleTracks = window.FlickTrackLabels.ordered(this.subtitleTracks);
    if (this.item && this.subtitleName) {
      var selected = this.subtitleTracks.filter(function (track) { return track.selected; })[0];
      if (selected) this.subtitleName = this.trackLabel(selected);
    }
  };
  Player.prototype.restoreCachedTracks = function () {
    if(!this.item || !this.item.torrentId || !this.options.request) return;
    if(this.journalRequest&&this.journalRequest.abort)this.journalRequest.abort();
    var self=this,item=this.item,session=this.session,generation=(this.journalGeneration||0)+1;this.journalGeneration=generation;
    this.journalRequest=this.options.request('/api/subtitles/translation-cache','POST',{source:{hash:item.torrentId,fileId:item.index,track:{id:0}},targetLanguage:this.translationTarget || 'zh',position:this.model.position,locale:this.uiLocale()},function(error,data){
      if(self.item!==item || self.session!==session || generation!==self.journalGeneration)return;self.journalRequest=null;
      if(error || !data || !Array.isArray(data.tracks))return;
      self.journalTracks=data.tracks;self.mergeSubtitleTracks();self.autoSelectPreferredSubtitle();self.refreshSubtitleMenu();
    });
  };
  Player.prototype.refreshSubtitleMenu = function () {
    if (this.menu !== 'subtitles') return;
    var active = document.activeElement, focus = active && active.getAttribute && active.getAttribute('data-focus');
    var panel = this.root.querySelector('.player-menu'), body = panel && panel.querySelector('.menu-body');
    var scroll = body ? body.scrollTop : 0;
    // The same container track may move from the native list to the passive
    // list when metadata arrives. Preserve its identity across that handoff.
    if (/^embedded-subtitle-\d+$/.test(focus || '')) {
      var nativeId = Number(focus.slice('embedded-subtitle-'.length));
      var native = (this.nativeSubtitleTracks || []).filter(function (t) { return Number(t.id) === nativeId; })[0];
      if (native) {
        var cached = Number(native.sourceId) ? (this.passiveTracks || []).filter(function (t) { return Number(t.id) === Number(native.sourceId); })[0] : null;
        cached = cached || this.cachedForNativeSubtitle(native);
        if (cached) focus = 'cached-subtitle-' + cached.id;
      }
    }
    if (this.showMenu('subtitles',true) === false) return;
    body = panel && panel.querySelector('.menu-body'); if (body) body.scrollTop = scroll;
    if (!focus || this.options.focus(focus) === false) this.options.focus(this.subtitleMenuEntry());
  };
  Player.prototype.normalizeNativeTracks = function () {
    if (!this.item || !this.options.request) return;
    if (this.trackRequest && this.trackRequest.abort) this.trackRequest.abort();
    var self = this, session = this.session, generation = (this.nativeTrackGeneration || 0) + 1;
    this.nativeTrackGeneration = generation;
    if (!(this.rawNativeSubtitles || []).length) { this.trackRequest = null; this.autoSubtitleMetadataReady = true; this.autoSelectPreferredSubtitle(); return; }
    var pending = {abort:function(){}}; this.trackRequest = pending;
    var xhr = this.options.request('/api/subtitles/tracks','POST',{locale:this.uiLocale(),tracks:this.rawNativeSubtitles},function (error,result) {
      if (session !== self.session || generation !== self.nativeTrackGeneration || !self.item) return;
      self.trackRequest = null;
      self.autoSubtitleMetadataReady = true;
      if (error || !result || !Array.isArray(result.tracks)) {
        // A failed enrichment may retry on the next native snapshot.
        self.nativeTracksSnapshot = null; self.autoSelectPreferredSubtitle(); return;
      }
      self.nativeSubtitleTracks = result.tracks; self.mergeSubtitleTracks(); self.autoSelectPreferredSubtitle(); self.refreshSubtitleMenu();
    });
    pending.abort = function () { if (xhr && xhr.abort) xhr.abort(); };
  };
  Player.prototype.cachedForNativeSubtitle = function (native) {
    if (!native || native.image || !this.item || !this.item.torrentId) return null;
    var self = this, matches = [], seen = {};
    (this.passiveTracks || []).concat(this.journalTracks || []).forEach(function (track) {
      if (track.supported === false || seen['$' + track.id]) return;
      seen['$' + track.id] = true;
      var match = self.nativeForCachedSubtitle(track);
      if (match && Number(match.id) === Number(native.id)) matches.push(track);
    });
    return matches.length === 1 ? matches[0] : null;
  };
  Player.prototype.autoSelectPreferredSubtitle = function () {
    var autoCached = this.autoSubtitleSelection && this.autoSubtitleSelection.kind === 'cached' && this.cachedSubtitleTrack != null;
    if (!this.item) return false;
    if (this.subtitleChosen) {
      // A manual choice locks the container track, not its acquisition adapter.
      // Once its cached text arrives, keep that choice and adopt the main path.
      if (this.cachedSubtitleTrack != null || this.externalSubtitleActive || this.nativeSubtitleSelection == null || this.nativeSubtitleSelection < 0) return false;
      var manualNative = (this.nativeSubtitleTracks || []).filter(function (track) { return Number(track.id) === Number(this.nativeSubtitleSelection); },this)[0];
      var manualCached = this.cachedForNativeSubtitle(manualNative);
      if (!manualCached) return false;
      this.selectCachedSubtitle(manualCached.id, true);
      return true;
    }
    if (this.externalSubtitleActive && !autoCached) return false;
    var language = window.FlickSubtitleLanguage;
    if (!language || typeof language.preferred !== 'function') return false;
    var cached = (this.passiveTracks || []).concat(this.journalTracks || []).filter(function (track) { return track.supported !== false; });
    var preferredLanguages=this.prefs().subtitleLanguages;
    var cachedChoice = language.preferred(cached,preferredLanguages);
    var nativeChoice = language.preferred(this.nativeSubtitleTracks || [],preferredLanguages);
    var choice = null, kind = '';
    if (cachedChoice && nativeChoice) {
      // IDs are only a stable tie-break within one inventory. MPV sid=1 and
      // Matroska TrackNumber=3 may denote the very same subtitle.
      var order = language.comparePreference(cachedChoice,nativeChoice,preferredLanguages);
      if (order <= 0) { choice = cachedChoice; kind = 'cached'; }
      else { choice = nativeChoice; kind = 'native'; }
    } else if (cachedChoice) { choice = cachedChoice; kind = 'cached'; }
    else if (nativeChoice) { choice = nativeChoice; kind = 'native'; }
    if (!choice) {
      var resolved = this.autoSubtitleMetadataReady || this.passiveState === 'ready' || this.passiveState === 'unsupported-container';
      var hasTracks = (this.nativeSubtitleTracks || []).length > 0 || (this.passiveTracks || []).length > 0 || (this.journalTracks || []).length > 0;
      if (resolved && hasTracks && (!this.autoSubtitleSelection || this.autoSubtitleSelection.kind !== 'off')) this.selectEmbeddedSubtitle('off', false);
      return false;
    }
    var rankedChoice = choice;
    if (kind === 'native') {
      var sameCached = this.cachedForNativeSubtitle(choice);
      if (sameCached) { choice = sameCached; kind = 'cached'; }
    }
    if (this.autoSubtitleSelection && this.autoSubtitleSelection.kind === kind &&
        Number(this.autoSubtitleSelection.id) === Number(choice.id)) return false;
    if (this.autoSubtitleSelection && this.autoSubtitleSelection.kind !== 'off') {
      var current = this.autoSubtitleSelection.kind === 'cached'
        ? (this.passiveTracks || []).concat(this.journalTracks || []).filter(function (track) { return Number(track.id) === Number(this.autoSubtitleSelection.id); },this)[0]
        : (this.nativeSubtitleTracks || []).filter(function (track) { return Number(track.id) === Number(this.autoSubtitleSelection.id); },this)[0];
      if (current) {
        var sameCurrent = this.autoSubtitleSelection.kind === 'native' && kind === 'cached' && this.cachedForNativeSubtitle(current);
        var comparison = language.comparePreference(rankedChoice,current,preferredLanguages);
        if (!(sameCurrent && Number(sameCurrent.id) === Number(choice.id)) &&
            (comparison > 0 || (comparison === 0 && this.autoSubtitleSelection.kind === 'cached'))) return false;
      }
    } else if (!this.autoSubtitleSelection && (this.nativeSubtitleSelection != null || this.cachedSubtitleTrack != null)) return false;
    if (kind === 'cached') this.selectCachedSubtitle(choice.id, false);
    else this.selectEmbeddedSubtitle(choice.id, false);
    this.autoSubtitleSelection = {kind:kind,id:choice.id};
    return true;
  };
  Player.prototype.selectEmbeddedSubtitle = function (id, manual) {
    if (!this.overlay) return false;
    var off = id === 'off' || Number(id) < 0;
    var selected = off ? null : (this.nativeSubtitleTracks || []).filter(function (track) { return Number(track.id) === Number(id); })[0] ||
      (this.subtitleTracks || []).filter(function (track) { return !track.cached && Number(track.id) === Number(id); })[0];
    if (!off && !selected) return false;
    var cached = !off && this.cachedForNativeSubtitle(selected);
    if (cached) { this.selectCachedSubtitle(cached.id, manual); return true; }
    if (this.cachedSubtitleTrack == null && !this.externalSubtitleActive &&
        this.nativeSubtitleSelection === (off ? -1 : Number(id))) {
      if (!off && this.overlay.visible === false) { this.overlay.visible = true; this.overlay.configure(true, this.miniSubtitleSize()); this.overlay.update(this.model.position); }
      this.subtitleChosen = manual === true;
      this.autoSubtitleSelection = manual === true ? null : {kind:off ? 'off' : 'native',id:off ? -1 : Number(id)};
      return true;
    }
    this.nativeSubtitleSelection = off ? -1 : Number(id);
    this.cachedSubtitleTrack = null;
    this.fallbackNativeId = null; this.fallbackToken = '';
    this.externalSubtitleActive = false; this.activeDownloadId = null;
    this.activeImageSubtitleId = !off && selected.image ? Number(id) : null;
    this.overlay.clear(); this.overlay.visible = true; this.overlay.configure(true, this.miniSubtitleSize());
    if (this.translator) {
      if (!off && !selected.image) this.translator.reset('embedded:' + id, [], selected.lang_bcp47 || selected.language || 'auto', true);
      else this.translator.reset('',[]);
      this.translator.preferCached = !!(this.item && this.item.torrentId) && this.passiveState !== 'ready' && this.passiveState !== 'unsupported-container';
    }
    if (off) {
      this.command('subtitle', {id:-1,image:false}); this.subtitleName = '';
    } else {
      this.command('subtitle', {id:Number(id),image:!!selected.image});
      this.subtitleName = this.trackLabel(selected);
      if (!window.FlickTrackLabels && selected.image) this.subtitleName += ' · PGS';
    }
    this.subtitleTracks.forEach(function (track) { track.selected = !off && !track.cached && Number(track.id) === Number(id); });
    this.subtitleChosen = manual === true;
    this.autoSubtitleSelection = manual === true ? null : {kind:off ? 'off' : 'native',id:off ? -1 : Number(id)};
    this.subtitlePollAt = 0;
    return true;
  };
  Player.prototype.selectCachedSubtitle = function (id, manual) {
    var selected = (this.passiveTracks || []).concat(this.journalTracks || []).filter(function (track) { return Number(track.id) === Number(id); })[0];
    if (!selected || !this.overlay) return;
    id = selected.id;
    if (this.cachedSubtitleTrack != null && Number(this.cachedSubtitleTrack) === Number(id) && this.externalSubtitleActive && this.activeDownloadId == null) {
      if (this.overlay.visible === false) { this.overlay.visible = true; this.overlay.configure(true, this.miniSubtitleSize()); this.overlay.update(this.model.position); }
      this.subtitleChosen = manual === true;
      this.autoSubtitleSelection = manual === true ? null : {kind:'cached',id:id};
      this.syncNativeSubtitleFallback();
      return;
    }
    var previousNative = this.nativeForCachedSubtitle(selected);
    var sameTrack = this.cachedSubtitleTrack == null && !this.externalSubtitleActive && previousNative &&
      Number(this.nativeSubtitleSelection) === Number(previousNative.id);
    var previousCues = sameTrack && this.translator ? (this.translator.cues || []).map(function (cue) {
      var copy = {}; Object.keys(cue).forEach(function (key) { copy[key] = cue[key]; });
      copy.fallback = true; return copy;
    }) : [];
    var previousResults = sameTrack && this.translator ? this.translator.results || {} : {};
    this.cachedSubtitleTrack = id; this.nativeSubtitleSelection = null; this.externalSubtitleActive = true; this.activeDownloadId = null; this.activeImageSubtitleId = null;
    this.fallbackNativeId = null; this.fallbackToken = '';
    this.syncNativeSubtitleFallback();
    this.overlay.clear(); this.overlay.visible = true; this.overlay.configure(true, this.miniSubtitleSize());
    this.subtitleName = this.trackLabel(selected);
    this.translator.position=Math.max(0,this.model.position-this.overlay.delay);
    var stable='torrent:' + this.item.torrentId + ':' + this.item.index + ':' + id;
    var cacheSource={hash:this.item.torrentId,fileId:this.item.index,track:selected};
    if(sameTrack&&this.translator.options&&this.translator.options.stream)this.translator.adoptCachedSource(stable,previousCues,selected.lang_bcp47||selected.language||'auto',cacheSource);
    else this.translator.reset(stable, previousCues, selected.lang_bcp47 || selected.language || 'auto', true, cacheSource);
    // Keep already-visible text/results during a same-track adapter handoff.
    // They remain gap fillers and cached cues replace their rounded timing.
    if (previousCues.length) {
      var translator = this.translator;
      (translator.cues || []).forEach(function (cue) { if (previousResults[cue.id]) translator.results[cue.id] = previousResults[cue.id]; });
      translator.publish();
      this.overlay.setEmbedded(translator.cues, selected); this.overlay.update(this.model.position);
    }
    this.mergeSubtitleTracks(); this.passivePollAt = 0; this.passiveRevision = -1;
    this.subtitleChosen = manual === true;
    this.autoSubtitleSelection = manual === true ? null : {kind:'cached',id:id};
  };
  Player.prototype.nativeForCachedSubtitle = function (track) {
    var tracks = (this.rawNativeSubtitles && this.rawNativeSubtitles.length ? this.rawNativeSubtitles : this.nativeSubtitleTracks || []).filter(function(t) { return !t.image; });
    var exact = tracks.filter(function(t) { return Number(t.sourceId) > 0 && Number(t.sourceId) === Number(track.id); });
    if (exact.length === 1) return exact[0];
    // Older adapters lack container IDs. Match all distinguishing metadata,
    // and refuse an ambiguous match instead of choosing another English track.
    function codec(t) {
      var c = String(t.codec || '').toUpperCase();
      return /^(S_TEXT\/UTF8|SUBRIP|SRT)$/.test(c) ? 'srt' : /^(S_TEXT\/ASS|ASS)$/.test(c) ? 'ass' : /^(S_TEXT\/SSA|SSA)$/.test(c) ? 'ssa' : c;
    }
    function lang(t) { var c=t.lang_bcp47 || t.language || ''; return window.FlickSubtitleLanguage ? window.FlickSubtitleLanguage.family(c) : String(c).toLowerCase(); }
    var matches = tracks.filter(function(t) {
      return !Number(t.sourceId) && codec(t) === codec(track) && lang(t) === lang(track) && String(t.title || '').trim().toLowerCase() === String(track.title || '').trim().toLowerCase() && !!(t.is_forced || t.forced) === !!(track.is_forced || track.forced) && !!(t.is_sdh || t.hearingImpaired) === !!(track.is_sdh || track.hearingImpaired);
    });
    return matches.length === 1 ? matches[0] : null;
  };
  Player.prototype.syncNativeSubtitleFallback = function () {
    if (this.cachedSubtitleTrack == null) return;
    var selected=(this.passiveTracks || []).concat(this.journalTracks || []).filter(function(t) { return t.id === this.cachedSubtitleTrack; }, this)[0];
    if (!selected) return;
    var native=this.nativeForCachedSubtitle(selected), id=this.native && native ? native.id : -1;
    if (this.fallbackNativeId === id) return;
    this.fallbackSerial=(this.fallbackSerial || 0)+1;
    this.fallbackNativeId=id;this.fallbackToken=id < 0 ? '' : (this.subtitleOwner || String(this.session)) + ':' + this.fallbackSerial;
    var selection={id:id,image:false};if(this.fallbackToken)selection.token=this.fallbackToken;
    this.command('subtitle',selection);
  };
  Player.prototype.acceptNativeSubtitleFallback = function (event, cues) {
    if (!this.overlay || !this.translator || this.fallbackNativeId == null || this.fallbackNativeId < 0 || Number(event.trackId) !== Number(this.fallbackNativeId) || event.token !== this.fallbackToken) return;
    var at=this.seekPending ? this.seekPending.position : this.model.position;
    cues=cues.filter(function(c) { return typeof c.start === 'number' && typeof c.end === 'number' && isFinite(c.start) && isFinite(c.end) && c.end > c.start && c.end >= at-15 && c.start <= at+90 && c.text && c.text.length <= 2200; }).slice(0,256);
    if (!cues.length) return;
    var track=(this.passiveTracks || []).concat(this.journalTracks || []).filter(function(t) { return t.id === this.cachedSubtitleTrack; },this)[0];
    if (!track) return;
    this.translator.append(cues,true);
    this.overlay.setEmbedded(this.translator.cues,track);this.overlay.update(at);
    this.translator.tick(at-this.overlay.delay);
  };
  Player.prototype.pollEmbedded = function (force, urgent) {
    if(this.scrub)return;
    if(urgent&&this.passiveRequest){this.passiveUrgentQueued=true;return;}
    if(urgent&&Date.now()-(this.passiveUrgentAt||0)<250)return;
    if(urgent)this.passiveUrgentAt=Date.now();
    if (!this.item || !this.item.torrentId || !this.options.request || this.passiveRequest || (!force && Date.now() - (this.passivePollAt || 0) < 1000)) return;
    var self = this, session = this.session, item = this.item, selected = this.cachedSubtitleTrack;
    this.passivePollAt = Date.now();
    if(this.translator)this.translator.scanStatus={inFlight:true};
    var pending = { abort: function () {} }; this.passiveRequest = pending;
    var xhr = this.options.request('/api/subtitles/embedded?hash=' + encodeURIComponent(item.torrentId) + '&id=' + item.index + '&track=' + (selected || 0) + '&position=' + (Number(this.model.position) || 0) + '&locale=' + encodeURIComponent(this.uiLocale()) + '&owner=' + encodeURIComponent(this.subtitleOwner || '') + (urgent ? '&urgent=1' : '') + '&documentId=' + encodeURIComponent(this.passiveDocument || '') + '&revision=' + this.passiveRevision, 'GET', null, function (error, result) {
      if (self.session !== session || self.item !== item || self.passiveRequest !== pending) return;
      self.passiveRequest = null;
      if(self.translator)self.translator.scanStatus={inFlight:false,state:result&&result.state,scan:result&&result.scan};
      if(self.passiveUrgentQueued){self.passiveUrgentQueued=false;window.setTimeout(function(){if(self.session===session&&self.item===item)self.pollEmbedded(true,true);},0);}
      if (error || !result || !result.documentId) return;
      var before = JSON.stringify(self.passiveTracks || []);
      self.passiveTracks = (result.tracks || []).filter(function (track) { return track.supported; });
      self.passiveUnsupported = (result.tracks || []).filter(function (track) { return !track.supported && track.codec !== 'S_HDMV/PGS'; }); self.passiveState = result.state;
      self.passiveDocument = result.documentId;
      self.mergeSubtitleTracks();
      self.autoSubtitleMetadataReady = true;
      self.autoSelectPreferredSubtitle();
      if (self.cachedSubtitleTrack == null) self.translator.preferCached = result.state !== 'ready' && result.state !== 'unsupported-container';
      if (selected != null && self.cachedSubtitleTrack === selected && !result.unchanged) {
        var cues = result.cues || [];
        var track = self.passiveTracks.filter(function (track) { return track.id === selected; })[0];
        self.translator.append(cues);
        var combined=self.translator.cues || cues;
        if (self.overlay.setEmbedded && track) self.overlay.setEmbedded(combined, track);
        else { self.overlay.original = window.FlickSubtitles.index(combined); self.overlay.clearLiveText(); }
        self.overlay.update(self.model.position);
        self.translator.tick(self.model.position - self.overlay.delay);
        self.passiveRevision = result.revision;
      }
      if (before !== JSON.stringify(self.passiveTracks)) self.refreshSubtitleMenu();
    });
    pending.abort = function () { if (xhr && xhr.abort) xhr.abort(); };
  };
  Player.prototype.useDownloadedSubtitle = function (sub) {
    var count = this.setSubtitleDocument(sub.text, sub.extension, sub.language, sub.id);
    if (!count && !/^(ass|ssa)$/i.test(sub.extension)) return false;
    this.cachedSubtitleTrack = null; this.subtitleChosen = true;
    this.fallbackNativeId = null; this.fallbackToken = '';
    this.command('subtitle', { id: -1, image: false }); this.activeImageSubtitleId = null;
    this.subtitleTracks.forEach(function (track) { track.selected = false; });
    this.externalSubtitleActive = true; this.activeDownloadId = sub.id; this.subtitleName = sub.track ? this.trackLabel(sub.track) : sub.name;
    this.overlay.visible = true; this.overlay.configure(true, this.miniSubtitleSize()); this.overlay.update(this.model.position);
    return true;
  };
  Player.prototype.setSubtitleDocument = function (text, extension, language, id) {
    if (!this.overlay) return 0;
    var count = this.overlay.set(text, extension, false);
    if (!count) return 0;
    this.externalSubtitleActive = true;
    if (this.translator) {
      this.translator.reset(id || 'external', this.overlay.original.cues, language || 'auto', false);
      this.translator.tick(this.model.position - this.overlay.delay);
    }
    return count;
  };
  Player.prototype.updateTranslationStatus = function () {
    if (!this.translator || !this.item) return;
    var node = this.root.querySelector('[data-translation-status]');
    if (node) { var text = this.translator.status(); if (node.textContent !== text) node.textContent = text; }
  };
  Player.prototype.pip = function () {
    // Android TV PiP shrinks the whole app and has no usable D-pad controls.
    // Desktop has its own independent in-app mini window, not system PiP.
    if (this.android || this.native || this.desktop) return false;
    var self = this;
    this.closeMenu();
    if (this.video && this.video.requestPictureInPicture) {
      this.video.requestPictureInPicture().catch(function () { self.options.toast(flickText('当前浏览器暂时无法进入画中画')); });
      if (this.subtitleName) this.options.toast(flickText('浏览器画中画仅显示视频，字幕保留在主窗口'));
    } else this.options.toast(flickText('当前播放器不支持画中画'));
  };
  Player.prototype.key = function (code) {
    if (!this.item) return false;
    if ((code === 24 || code === 25) && this.native && this.item.player === 'media3') {
      this.adjustVolume(code === 24 ? 1 : -1);
      return true;
    }
    if ([85, 126, 127, 32].indexOf(code) >= 0) { if (code === 127) this.pause(); else this.toggle(); return true; }
    if (code === 89 || code === 90) { this.queueRemoteSeek(code === 89 ? -1 : 1); return true; }
    if (this.hiddenControls && [19, 20, 21, 22, 23, 66].indexOf(code) >= 0) { this.showControls(); this.options.focus(code === 19 && this.smartSkipActive() ? 'player-smart-skip' : 'player-toggle'); return true; }
    this.showControls();
    var active = document.activeElement;
    if (active === this.root.querySelector('.player-seek')) {
      if (code === 21 || code === 22) { this.queueRemoteSeek(code === 21 ? -1 : 1); return true; }
      if (code === 23 || code === 66) { this.toggle(); return true; }
    }
    if (this.menu && active && active.tagName === 'INPUT' && active.type === 'range' && (code === 21 || code === 22)) {
      var min = Number(active.min) || 0, max = Number(active.max) || 100, step = Number(active.step) || 1;
      active.value = Math.max(min, Math.min(max, Number(active.value) + (code === 21 ? -step : step)));
      var change = document.createEvent('Event'); change.initEvent('input', true, true); active.dispatchEvent(change); return true;
    }
    return false;
  };
  Player.prototype.adjustVolume = function (direction) {
    var next = Math.max(0, Math.min(100, Math.round(Number(this.model.volume) || 0) + (direction < 0 ? -10 : 10)));
    if (direction > 0 && this.model.muted) {
      this.model.muted = false;
      this.runtime.muted = false;
      this.command('mute', false);
    }
    this.model.volume = next;
    this.runtime.volume = next;
    this.command('volume', next);
    this.render();
    this.showControls();
    if (this.options.toast) this.options.toast(flickText('音量 ') + next + '%');
    return next;
  };
  Player.prototype.moveFocus = function (current, direction) {
    var self = this;
    function moveTo(node) { return !!(node && !node.disabled && self.options.focus(node.getAttribute('data-focus'))); }
    function moveId(id) { return self.options.focus(id); }
    if (!current) return true;
    if (this.menu) {
      var panel = this.root.querySelector('.player-menu');
      if (this.menu === 'subtitle-settings' && current.getAttribute('data-focus') === 'subtitle-setting-delay' && (direction === 'left' || direction === 'right')) {
        this.adjustSubtitleDelay(direction === 'left' ? -0.1 : 0.1);
        return true;
      }
      if (this.menu === 'episode-trim' && (direction === 'left' || direction === 'right')) {
        var trimField = current.getAttribute('data-trim-field');
        if (trimField === 'introEndSeconds' || trimField === 'outroStartSeconds') {
          var trim = this.episodeTrimSettings(), delta = direction === 'left' ? -5 : 5, minimum = trimField === 'outroStartSeconds' && trim.introEndSeconds ? trim.introEndSeconds + 1 : 0;
          var maximum = trimField === 'introEndSeconds' && trim.outroStartSeconds ? trim.outroStartSeconds - 1 : 14400;
          trim[trimField] = Math.max(minimum, Math.min(maximum, trim[trimField] + delta));
          if (this.saveEpisodeTrim(trim, trimField)) {
            var savedTrim = this.episodeTrimSettings();
            this.trimIntroPending = !!(savedTrim.skipIntro && savedTrim.introEndSeconds > this.model.position && !this.trimIntroHandled);
            this.trimOutroArmed = !!(savedTrim.skipOutro && this.model.position < savedTrim.outroStartSeconds);
            this.showMenu('episode-trim', true);
            if (this.trimIntroPending) this.checkEpisodeTrim(this.model.position);
          }
          return true;
        }
      }
      if (this.menu === 'episodes') {
        var seasonNodes = panel.querySelectorAll('[data-episode-season]'), episodeNodes = Array.prototype.filter.call(panel.querySelectorAll('[data-episode-choice]'), function (node) { return !node.disabled; });
        var seasonIndex = Array.prototype.indexOf.call(seasonNodes, current), episodeIndex = Array.prototype.indexOf.call(episodeNodes, current);
        if (seasonIndex >= 0) {
          if (direction === 'left' || direction === 'right') moveTo(seasonNodes[seasonIndex + (direction === 'left' ? -1 : 1)]);
          else if (direction === 'down') moveTo(episodeNodes[0] || panel.querySelector('[data-focus="episode-retry"]'));
          else if (direction === 'up') {
            var seasonBack = panel.querySelector('[data-focus="menu-back"]');
            if (seasonBack) moveTo(seasonBack); else this.closeMenu();
          }
          return true;
        }
        if (episodeIndex >= 0) {
          if (direction === 'up') {
            if (episodeIndex > 0) moveTo(episodeNodes[episodeIndex - 1]);
            else {
              var activeSeason = panel.querySelector('[data-episode-season][aria-pressed="true"]');
              if (activeSeason) moveTo(activeSeason);
              else if (panel.querySelector('[data-focus="menu-back"]')) moveTo(panel.querySelector('[data-focus="menu-back"]'));
              else this.closeMenu();
            }
          } else if (direction === 'down' && episodeIndex + 1 < episodeNodes.length) moveTo(episodeNodes[episodeIndex + 1]);
          else if (direction === 'down') moveTo(panel.querySelector('[data-focus="episode-retry"]'));
          return true;
        }
        if (current.getAttribute('data-focus') === 'menu-back' && direction === 'down') {
          moveTo(seasonNodes[0] || episodeNodes[0] || panel.querySelector('[data-focus="episode-retry"]')); return true;
        }
        if (current.getAttribute('data-focus') === 'episode-retry' && direction === 'up') {
          moveTo(episodeNodes[episodeNodes.length - 1] || seasonNodes[0]); return true;
        }
      }
      if (current.getAttribute('data-focus') === 'menu-content') {
        if (direction === 'up' || direction === 'down') {
          var contentTop = Number(current.scrollTop) || 0, contentMax = Number(current.scrollHeight) - Number(current.clientHeight);
          if (direction === 'down' && contentMax >= 0 && contentTop >= contentMax - 4) {
            var copyAction = panel.querySelector('[data-focus="diagnostics-copy"]');
            if (copyAction) { moveTo(copyAction); return true; }
          }
          var menuBack = direction === 'up' && contentTop <= 0 ? panel.querySelector('[data-focus="menu-back"]') : null;
          if (menuBack) { moveTo(menuBack); return true; }
          current.scrollTop = Math.max(0, contentTop + Math.max(40, current.clientHeight * .6) * (direction === 'up' ? -1 : 1));
        }
        return true;
      }
      if ((direction === 'left' || direction === 'right') && current.parentNode && current.parentNode.classList && current.parentNode.classList.contains('subtitle-delay')) {
        var pair = current.parentNode.querySelectorAll('.focusable');
        moveTo(pair[direction === 'left' ? 0 : 1]); return true;
      }
      if (direction === 'left' || direction === 'right') return true;
      var items = Array.prototype.filter.call(panel.querySelectorAll('.focusable'), function (node) { return !node.disabled && node.offsetWidth + node.offsetHeight > 0; });
      var index = Array.prototype.indexOf.call(items, current), next = index + (direction === 'up' ? -1 : 1);
      if (next >= 0 && next < items.length) moveTo(items[next]);
      // The grouped subtitle pages contain non-focusable headings and a
      // persistence/status footer. Expose the scrollport edges too.
      if (this.menu === 'subtitles' || this.menu === 'subtitle-settings') {
        var subtitleBody = panel.querySelector('.menu-body');
        if (subtitleBody && (next < 0 || next === 0 && !subtitleBody.contains(items[0]))) subtitleBody.scrollTop = 0;
        else if (subtitleBody && next === items.length) subtitleBody.scrollTop = Math.max(0, subtitleBody.scrollHeight - subtitleBody.clientHeight);
      }
      return true;
    }
    var seek = this.root.querySelector('.player-seek'), controls = this.root.querySelector('.player-controls');
    var smartSkip = this.root.querySelector('[data-focus="player-smart-skip"]');
    if (current === smartSkip) { if (direction === 'down' || direction === 'right') moveTo(seek) || moveId('player-toggle'); else if (direction === 'up') moveTo(this.root.querySelector('[data-focus="player-close"]')); return true; }
    if (current === seek) {
      if (direction === 'down') moveId('player-toggle');
      else if (direction === 'up') { if (!smartSkip || smartSkip.hidden || !moveTo(smartSkip)) moveTo(this.root.querySelector('[data-focus="player-close"]')); }
      return true;
    }
    if (controls && controls.contains(current)) {
      if(current.classList && current.classList.contains('mini-volume')&&(direction==='left'||direction==='right')){
        var value=Math.max(0,Math.min(100,Number(current.value)+(direction==='right'?5:-5)));
        current.value=String(value);this.model.volume=value;this.runtime.volume=value;
        if(this.video)this.video.volume=value/100;else this.command('volume',value);
        return true;
      }
      if (direction === 'up') {
        if (seek && !seek.disabled) moveTo(seek); else moveTo(this.root.querySelector('[data-focus="player-close"]')) || moveId('player-toggle');
        return true;
      }
      if (direction === 'left' || direction === 'right') {
        var buttons = Array.prototype.filter.call(controls.querySelectorAll('.player-button,.mini-volume'), function (node) { return !node.disabled && node.offsetWidth+node.offsetHeight>0; });
        var buttonIndex = Array.prototype.indexOf.call(buttons, current), buttonNext = buttonIndex + (direction === 'left' ? -1 : 1);
        if (buttonNext >= 0 && buttonNext < buttons.length) moveTo(buttons[buttonNext]);
      }
      return true;
    }
    var close = this.root.querySelector('[data-focus="player-close"]');
    if (current === close && direction === 'down') {
      if (seek && !seek.disabled) moveTo(seek); else moveId('player-toggle');
      return true;
    }
    var error = this.root.querySelector('.player-error');
    if (error && error.contains(current) && (direction === 'left' || direction === 'right')) {
      var errorButtons = error.querySelectorAll('.player-button'), errorIndex = Array.prototype.indexOf.call(errorButtons, current);
      var errorNext = errorIndex + (direction === 'left' ? -1 : 1);
      if (errorNext >= 0 && errorNext < errorButtons.length) moveTo(errorButtons[errorNext]);
    }
    return true;
  };
  Player.prototype.back = function () {
    if (!this.item) return false;
    var subtitleParent=this.subtitleSettingsParent();
    if(subtitleParent)this.returnToSubtitleSettings(subtitleParent);
    else if (this.menu) this.closeMenu(); else if(this.desktopMini)this.toggleDesktopMini();else this.close();
    return true;
  };
  function formatTime(seconds) {
    var n = Math.max(0, Math.floor(Number(seconds) || 0)), h = Math.floor(n / 3600), m = Math.floor(n % 3600 / 60), s = n % 60;
    return (h ? h + ':' : '') + (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
  }
  function formatRate(bytes) {
    var value = Math.max(0, Number(bytes) || 0), units = ['B/s', 'KB/s', 'MB/s', 'GB/s'], index = 0;
    while (value >= 1000 && index < units.length - 1) { value /= 1000; index += 1; }
    return (index ? value.toFixed(1) : Math.round(value)) + ' ' + units[index];
  }
  window.FlickPlayer = Player;
}());

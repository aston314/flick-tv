(function () {
  'use strict';

  var SINTEL_MAGNET = 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel';
  var SAMPLE_SRT = '1\n00:00:00,000 --> 00:00:02,500\nWeb 播放链路已启动\n\n2\n00:00:02,500 --> 00:00:06,000\n字幕由 WebView 覆盖层渲染';
  var state = {
    page: 'continue',
    library: [],
    transfers: [],
    focused: 'nav-continue',
    previousFocus: null,
    subtitleChoices: [],
    subtitleCues: [],
    translatedSubtitleCues: [],
    subtitleTimer: null,
    playerItem: null,
    htmlVideo: null,
    playerMode: null,
    playerStreaming: false,
    lastNativeTime: 0,
    lastNativeTimeAt: 0,
    nativeBufferTimer: null,
    torrentSidecar: false,
    loading: true
  };
  var stage = document.getElementById('stage');
  var startup = document.getElementById('startup');
  var app = document.getElementById('app');
  var content = document.getElementById('page-content');
  var playerLayer = document.getElementById('player-layer');
  var subtitleOverlay = document.getElementById('subtitle-overlay');
  var subtitlePrimary = document.getElementById('subtitle-primary');
  var subtitleSecondary = document.getElementById('subtitle-secondary');
  var toast = document.getElementById('toast');

  function fitCanvas() {
    var root = document.documentElement;
    var width = root.clientWidth || window.innerWidth;
    var height = root.clientHeight || window.innerHeight;
    if (!(width > 0 && height > 0)) return;
    var scale = Math.min(width / 1280, height / 720);
    stage.style.width = (width / scale) + 'px';
    stage.style.height = (height / scale) + 'px';
    stage.style.transform = 'scale(' + scale + ')';
  }

  function escapeHTML(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[ch];
    });
  }

  function request(path, done) {
    var xhr = new XMLHttpRequest();
    xhr.open('GET', path, true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status >= 200 && xhr.status < 300) {
        try { done(null, JSON.parse(xhr.responseText)); }
        catch (error) { done(error); }
      } else done(new Error('HTTP ' + xhr.status));
    };
    xhr.onerror = function () { done(new Error('network')); };
    xhr.send();
  }

  function requestJSON(path, method, payload, done) {
    var xhr = new XMLHttpRequest();
    xhr.open(method || 'GET', path, true);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      var value = null;
      try { value = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch (_) {}
      if (xhr.status >= 200 && xhr.status < 300) done(null, value);
      else done(new Error((value && value.error) || ('HTTP ' + xhr.status)));
    };
    xhr.onerror = function () { done(new Error('network')); };
    xhr.send(payload == null ? null : JSON.stringify(payload));
  }

  function focusById(id) {
    var target = document.querySelector('[data-focus="' + id + '"]');
    if (!target) target = document.querySelector('.focusable');
    if (!target) return false;
    state.focused = target.getAttribute('data-focus') || id;
    var old = document.querySelectorAll('.is-focused');
    for (var i = 0; i < old.length; i += 1) old[i].classList.remove('is-focused');
    target.classList.add('is-focused');
    target.focus();
    if (target.scrollIntoView) target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    return true;
  }

  function showToast(message) {
    toast.textContent = message;
    toast.classList.add('is-visible');
    window.setTimeout(function () { toast.classList.remove('is-visible'); }, 2200);
  }

  function card(item) {
    var percent = Math.round((Number(item.progress) || 0) * 100);
    return '<button class="media-card focusable" data-action="play" data-id="' + escapeHTML(item.id) + '" data-focus="card-' + escapeHTML(item.id) + '">' +
      '<div class="poster" data-poster="' + escapeHTML(item.poster) + '"><span class="poster-title">' + escapeHTML(item.title) + '</span></div>' +
      '<div class="card-body"><div class="card-title">' + escapeHTML(item.title) + '</div><div class="card-meta">' + escapeHTML(item.meta) + '</div>' +
      '<div class="progress-track"><div class="progress-value" style="width:' + percent + '%"></div></div></div></button>';
  }

  function renderLibrary() {
    var items = state.page === 'continue' ? state.library.filter(function (item) { return item.progress > 0; }) : state.library;
    if (!items.length) {
      content.innerHTML = '<div class="empty-state">还没有正在观看的内容。打开“我的媒体库”开始播放。</div>';
      return;
    }
    var heading = state.page === 'continue' ? '继续观看' : '全部视频';
    content.innerHTML = (state.page === 'continue' ? '<section class="hero"><div class="hero-copy"><div class="hero-kicker">LOCAL MEDIA · READY WHEN YOU ARE</div><h2>把观看留在你的屏幕里。</h2><p>本地媒体库、Torrent 边下边播和稳定的播放进度，都在一个遥控器可用的空间里。</p></div></section>' : '') +
      '<div class="section-heading"><h2>' + heading + '</h2><span>' + items.length + ' 个项目</span></div>' +
      '<div class="card-grid">' + items.map(card).join('') + '</div>';
    bindContent();
  }

  function renderTransfers() {
    content.innerHTML = '<div class="section-heading"><h2>Torrent 任务</h2><span>本地传输</span></div><div class="torrent-input"><input id="torrent-input" class="focusable" data-focus="torrent-input" placeholder="粘贴 magnet 或 HTTPS .torrent 地址"><button class="player-button focusable" data-focus="torrent-sintel" data-action="sample-torrent">Sintel 测试</button><button class="player-button focusable" data-focus="torrent-start" data-action="start-torrent">添加 Torrent</button></div><div class="transfer-list">' +
      state.transfers.map(function (item) {
        var percent = Math.round((Number(item.progress) || 0) * 100);
      return '<div class="transfer-row focusable" tabindex="0" data-action="play-transfer" data-id="' + escapeHTML(item.id) + '" data-file-index="' + escapeHTML(item.fileIndex == null ? 0 : item.fileIndex) + '" data-title="' + escapeHTML(item.name) + '" data-focus="transfer-' + escapeHTML(item.id) + '">' +
          '<div class="transfer-icon">↓</div><div class="transfer-main"><div class="transfer-name">' + escapeHTML(item.name) + '</div><div class="transfer-sub">' + escapeHTML(item.state) + ' · ' + item.peers + ' 个连接</div></div>' +
          '<div class="transfer-progress"><div class="transfer-sub">' + percent + '% · ' + formatBytes(item.verifiedBytes) + ' / ' + formatBytes(item.totalBytes) + '</div><div class="progress-track"><div class="progress-value" style="width:' + percent + '%"></div></div></div>' +
          '</div>';
      }).join('') + '</div>';
    bindContent();
  }

  function renderSettings() {
    content.innerHTML = '<div class="section-heading"><h2>设置</h2><span>Flick TV 0.1.0</span></div><div class="settings-grid">' +
      '<div class="settings-card"><div class="settings-row"><span>播放器</span><span class="settings-value">libmpv Android</span></div><div class="settings-row"><span>Torrent 引擎</span><span class="settings-value">Flick Rust core</span></div><div class="settings-row"><span>远程媒体库</span><span class="settings-value">关闭</span></div><div class="settings-row"><span>链接下载</span><span class="settings-value">关闭</span></div></div>' +
      '<div class="settings-card"><div class="settings-row"><span>设计画布</span><span class="settings-value">1280 × 720</span></div><div class="settings-row"><span>应用模式</span><span class="settings-value">本地媒体</span></div><div class="settings-row"><span>版本</span><span class="settings-value">0.1.0</span></div></div></div>';
    bindContent();
  }

  function renderPage() {
    var navItems = document.querySelectorAll('.nav-item');
    for (var n = 0; n < navItems.length; n += 1) {
      var item = navItems[n];
      item.classList.toggle('is-active', item.getAttribute('data-page') === state.page);
    }
    var titles = { continue: '继续观看', library: '我的媒体库', transfers: 'Torrent 任务', settings: '设置' };
    document.getElementById('page-title').textContent = titles[state.page] || 'Flick TV';
    if (state.page === 'transfers') renderTransfers();
    else if (state.page === 'settings') renderSettings();
    else renderLibrary();
    focusById(state.focused || 'nav-' + state.page);
  }

  function bindContent() {
    var cards = content.querySelectorAll('[data-action="play"]');
    for (var i = 0; i < cards.length; i += 1) {
      var item = cards[i];
      item.addEventListener('click', function () { openPlayer(this.getAttribute('data-id')); });
    }
    Array.prototype.forEach.call(content.querySelectorAll('[data-action="play-transfer"]'), function (item) {
      item.addEventListener('click', function () { openTransferPlayer(this.getAttribute('data-id'), this.getAttribute('data-title'), Number(this.getAttribute('data-file-index')) || 0); });
    });
    var sample = content.querySelector('[data-action="sample-torrent"]');
    if (sample) sample.addEventListener('click', function () {
      content.querySelector('#torrent-input').value = SINTEL_MAGNET;
      startTorrent(SINTEL_MAGNET);
    });
    var start = content.querySelector('[data-action="start-torrent"]');
    if (start) start.addEventListener('click', function () {
      var input = content.querySelector('#torrent-input');
      startTorrent(input && input.value);
    });
  }

  function startTorrent(value) {
    value = String(value || '').trim();
    if (!value) { showToast('请粘贴 magnet 或 HTTPS .torrent 地址'); return; }
    requestJSON('/api/torrent/resolve', 'POST', { input: value }, function (resolveError, resolved) {
      if (resolveError) { showToast('Torrent 元数据失败：' + resolveError.message); return; }
      var files = (resolved && resolved.files) || [];
      var selected = files.filter(function (file) { return /\.(mp4|mkv|webm|mov|avi)$/i.test(file.path || ''); });
      requestJSON('/api/torrent/start', 'POST', {
        input: value,
        files: selected.length ? [selected[0].index] : []
      }, function (startError, started) {
        if (startError) { showToast('Torrent 启动失败：' + startError.message); return; }
        showToast('已解析视频，正在准备首个已验证片段');
        request('/api/transfers', function (_, transfers) {
          state.transfers = transfers && transfers.items ? transfers.items : [];
          var startedID = started && (started.id || started.infohash || started.infoHash);
          var current = state.transfers.filter(function (item) { return item.id === startedID; })[0] || state.transfers[0];
          if (current) {
            openTransferPlayer(current.id, current.name || 'Torrent', current.fileIndex || 0);
          } else {
            renderPage();
          }
        });
      });
    });
  }

  function hasNativePlayer() {
    return !!(window.FlickTVApp && typeof window.FlickTVApp.openSource === 'function');
  }

  function playerSurface(title, native, source) {
    if (native) {
      return '<div class="player-surface player-surface-native"><div><strong>' + escapeHTML(title) + '</strong><span>Android 使用 libmpv 视频画面，字幕由 WebView 叠加</span></div></div>';
    }
    return '<div class="player-surface player-surface-html"><video id="html-player" class="html-video" controls playsinline preload="metadata" src="' + escapeHTML(source) + '"></video></div>';
  }

  function attachHtmlPlayer(startAt) {
    var video = document.getElementById('html-player');
    if (!video) return;
    state.htmlVideo = video;
    var seekAndPlay = function () {
      var position = Math.max(0, Number(startAt) || 0);
      if (video.duration && position >= video.duration) position = 0;
      try { video.currentTime = position; } catch (_) {}
      updateSubtitle(video.currentTime || 0);
      var promise = video.play();
      if (promise && promise.catch) promise.catch(function () {});
    };
    video.addEventListener('timeupdate', function () { updateSubtitle(video.currentTime || 0); });
    video.addEventListener('loadedmetadata', seekAndPlay);
    video.addEventListener('play', updatePlayerControls);
    video.addEventListener('pause', updatePlayerControls);
    video.addEventListener('ended', updatePlayerControls);
    video.addEventListener('loadedmetadata', function () {
      setPlayerLoading(false);
    });
    video.addEventListener('playing', function () {
      setPlayerLoading(false);
      updatePlayerControls();
    });
    video.addEventListener('waiting', function () {
      if (state.playerStreaming) setPlayerLoading(true, '正在等待种子分片');
    });
    video.addEventListener('stalled', function () {
      if (state.playerStreaming) setPlayerLoading(true, '正在等待种子分片');
    });
    video.addEventListener('error', function () { showToast('HTML 视频加载失败'); });
    if (video.readyState >= 1) seekAndPlay();
    updatePlayerControls();
  }

  function playerMarkup(item, native, source, status, streaming) {
    var loadingClass = streaming ? ' is-visible' : '';
    return '<div class="player-panel"><div class="player-header"><div class="player-kicker">NOW PLAYING</div><strong>' + escapeHTML(item.title) + '</strong></div>' + playerSurface(item.title, native, source) +
      '<div class="player-loading' + loadingClass + '" data-player-loading><div class="loading-spinner" aria-hidden="true"></div><span data-player-loading-label>' + (streaming ? '等待首个已验证片段' : '准备播放') + '</span></div>' +
      '<div class="player-actions"><div class="player-status"><span data-player-state>准备中</span><span class="card-meta">' + escapeHTML(status) + '</span></div><div class="player-controls"><button class="player-button focusable" data-focus="player-rewind" data-player-action="rewind">↶ 10 秒</button><button class="player-button focusable" data-focus="player-toggle" data-player-action="toggle">播放</button><button class="player-button focusable" data-focus="player-forward" data-player-action="forward">10 秒 ↷</button><button class="player-button focusable" data-focus="subtitle-search">在线字幕</button><button class="player-button focusable" data-focus="player-close">返回媒体库</button></div><input id="player-seek" class="player-seek focusable" data-focus="player-seek" type="range" min="0" max="1000" value="0" aria-label="播放进度"></div><div class="subtitle-menu" id="subtitle-menu"></div></div>';
  }

  function setPlayerLoading(visible, label) {
    var loading = playerLayer.querySelector('[data-player-loading]');
    if (!loading) return;
    loading.classList.toggle('is-visible', !!visible);
    if (label) {
      var text = loading.querySelector('[data-player-loading-label]');
      if (text) text.textContent = label;
    }
  }

  function stopNativeBufferTimer() {
    if (state.nativeBufferTimer) window.clearInterval(state.nativeBufferTimer);
    state.nativeBufferTimer = null;
  }

  function startNativeBufferTimer() {
    stopNativeBufferTimer();
    if (!state.playerStreaming || state.htmlVideo) return;
    state.lastNativeTime = 0;
    state.lastNativeTimeAt = Date.now();
    state.nativeBufferTimer = window.setInterval(function () {
      var label = playerLayer.querySelector('[data-player-state]');
      if (!label || label.textContent !== '正在播放') return;
      if (Date.now() - state.lastNativeTimeAt > 1200) {
        setPlayerLoading(true, '正在等待种子分片');
        label.textContent = '缓冲中';
      }
    }, 250);
  }

  function nativePlayerCall(method, value) {
    if (window.FlickTVApp && typeof window.FlickTVApp[method] === 'function') {
      if (value == null) window.FlickTVApp[method]();
      else window.FlickTVApp[method](value);
    }
  }

  function updatePlayerControls() {
    var video = state.htmlVideo;
    var toggle = playerLayer.querySelector('[data-player-action="toggle"]');
    var stateLabel = playerLayer.querySelector('[data-player-state]');
    var seek = playerLayer.querySelector('#player-seek');
    if (video) {
      if (toggle) toggle.textContent = video.paused ? '播放' : '暂停';
      if (stateLabel) stateLabel.textContent = video.paused ? '已暂停' : '正在播放';
      if (seek && video.duration) seek.value = String(Math.round((video.currentTime / video.duration) * 1000));
    } else if (stateLabel) {
      stateLabel.textContent = 'Native 播放器';
    }
  }

  function seekPlayback(delta) {
    if (state.htmlVideo) {
      state.htmlVideo.currentTime = Math.max(0, Math.min(state.htmlVideo.duration || Infinity, (state.htmlVideo.currentTime || 0) + delta));
      updateSubtitle(state.htmlVideo.currentTime || 0);
      updatePlayerControls();
    } else {
      nativePlayerCall('seekSource', delta);
    }
  }

  function togglePlayback() {
    if (state.htmlVideo) {
      var promise = state.htmlVideo.paused ? state.htmlVideo.play() : state.htmlVideo.pause();
      if (promise && promise.catch) promise.catch(function () {});
      updatePlayerControls();
    } else {
      nativePlayerCall('toggleSource');
    }
  }

  function bindPlayerControls() {
    var close = playerLayer.querySelector('[data-focus="player-close"]');
    var search = playerLayer.querySelector('[data-focus="subtitle-search"]');
    if (close) close.addEventListener('click', closePlayer);
    if (search) search.addEventListener('click', searchSubtitles);
    var rewind = playerLayer.querySelector('[data-player-action="rewind"]');
    var toggle = playerLayer.querySelector('[data-player-action="toggle"]');
    var forward = playerLayer.querySelector('[data-player-action="forward"]');
    if (rewind) rewind.addEventListener('click', function () { seekPlayback(-10); });
    if (toggle) toggle.addEventListener('click', togglePlayback);
    if (forward) forward.addEventListener('click', function () { seekPlayback(10); });
    var seek = playerLayer.querySelector('#player-seek');
    if (seek) seek.addEventListener('input', function () {
      if (state.htmlVideo && state.htmlVideo.duration) {
        state.htmlVideo.currentTime = (Number(this.value) / 1000) * state.htmlVideo.duration;
        updateSubtitle(state.htmlVideo.currentTime);
      } else {
        nativePlayerCall('seekPercentSource', Number(this.value) / 10);
      }
    });
    updatePlayerControls();
  }

  function openTransferPlayer(id, title, index) {
    state.playerItem = { id: id, title: title || 'Torrent', torrentId: id, index: index || 0, meta: 'Torrent · Verified Range' };
    state.playerStreaming = true;
    var native = hasNativePlayer();
    state.playerMode = native ? 'native' : 'html';
    if (native) {
      window.FlickTVApp.openSource('/api/torrent/media/' + encodeURIComponent(id) + '?index=' + encodeURIComponent(state.playerItem.index), state.playerItem.title);
    }
    state.previousFocus = state.focused;
    state.subtitleChoices = [];
    state.subtitleCues = [];
    state.translatedSubtitleCues = [];
    clearSubtitles();
    var source = state.torrentSidecar ? '/api/torrent/media/' + encodeURIComponent(id) + '?index=' + encodeURIComponent(state.playerItem.index) : '/ui/assets/fixture.mp4';
    playerLayer.innerHTML = playerMarkup(state.playerItem, native, source, native ? '字幕叠加：WebView · Native mpv' : '字幕叠加：WebView · HTML 预览', true);
    playerLayer.classList.toggle('native-player-active', native);
    playerLayer.hidden = false;
    bindPlayerControls();
    if (native) {
      applySubtitleText('', 'srt');
    } else {
      applySubtitleText(SAMPLE_SRT, 'srt');
      attachHtmlPlayer(0);
    }
    startNativeBufferTimer();
    focusById('player-toggle');
  }

  function openPlayer(id) {
    var item = state.library.filter(function (entry) { return entry.id === id; })[0];
    if (!item) return;
    state.previousFocus = state.focused;
    state.playerItem = item;
    state.playerStreaming = false;
    var native = hasNativePlayer();
    state.playerMode = native ? 'native' : 'html';
    state.subtitleChoices = [];
    state.subtitleCues = [];
    state.translatedSubtitleCues = [];
    clearSubtitles();
    playerLayer.innerHTML = playerMarkup(item, native, '/ui/assets/fixture.mp4', native ? '字幕叠加：WebView · Native mpv' : '字幕叠加：WebView · HTML 预览', false);
    playerLayer.classList.toggle('native-player-active', native);
    playerLayer.hidden = false;
    bindPlayerControls();
    if (native) {
      window.FlickTVApp.openSource('/api/player/source?id=' + encodeURIComponent(item.id), item.title);
    } else {
      applySubtitleText(SAMPLE_SRT, 'srt');
      attachHtmlPlayer(0);
    }
    stopNativeBufferTimer();
    focusById('player-toggle');
  }

  function closePlayer() {
    stopNativeBufferTimer();
    state.playerStreaming = false;
    if (state.htmlVideo) {
      state.htmlVideo.pause();
      state.htmlVideo.removeAttribute('src');
      state.htmlVideo.load();
      state.htmlVideo = null;
    }
    if (state.playerMode === 'native' && window.FlickTVApp && typeof window.FlickTVApp.closeSource === 'function') {
      window.FlickTVApp.closeSource();
    }
    playerLayer.hidden = true;
    playerLayer.classList.remove('native-player-active');
    playerLayer.innerHTML = '';
    state.playerItem = null;
    state.subtitleChoices = [];
    state.subtitleCues = [];
    state.translatedSubtitleCues = [];
    state.playerMode = null;
    clearSubtitles();
    focusById(state.previousFocus || 'nav-continue');
  }

  function parseTime(value) {
    var match = String(value || '').trim().replace(',', '.').match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
    if (!match) return 0;
    return (Number(match[1] || 0) * 3600) + (Number(match[2] || 0) * 60) + Number(match[3] || 0) + Number(('0.' + (match[4] || '0')).slice(0, 5));
  }

  function parseSubtitles(text, extension) {
    var source = String(text || '').replace(/\r/g, '');
    var cues = [];
    if (String(extension || '').toLowerCase() === 'ass' || String(extension || '').toLowerCase() === 'ssa') {
      source.split('\n').forEach(function (line) {
        if (line.indexOf('Dialogue:') !== 0) return;
        var fields = line.slice(9).split(',');
        if (fields.length < 10) return;
        cues.push({ start: parseTime(fields[1]), end: parseTime(fields[2]), text: fields.slice(9).join(',').replace(/\\N/g, '\n').replace(/\{[^}]*\}/g, '') });
      });
      return cues;
    }
    source.split(/\n{2,}/).forEach(function (block) {
      var lines = block.split('\n').filter(function (line) { return line.trim() !== ''; });
      var timing = lines.filter(function (line) { return line.indexOf('-->') >= 0; })[0];
      if (!timing) return;
      var parts = timing.split('-->');
      if (parts.length < 2) return;
      var textLines = lines.slice(lines.indexOf(timing) + 1);
      cues.push({ start: parseTime(parts[0]), end: parseTime(parts[1].split(/\s+/)[0]), text: textLines.join('\n').replace(/<[^>]+>/g, '') });
    });
    return cues.sort(function (a, b) { return a.start - b.start; });
  }

  function applySubtitleText(text, extension) {
    state.subtitleCues = parseSubtitles(text, extension);
    updateSubtitle(state.subtitleSeconds || 0);
    showToast(state.subtitleCues.length ? '字幕已载入' : '未识别到字幕');
  }

  function applyTranslatedSubtitleText(text, extension) {
    state.translatedSubtitleCues = parseSubtitles(text, extension);
    updateSubtitle(state.subtitleSeconds || 0);
  }

  function cueAt(cues, seconds) {
    var current = Number(seconds) || 0;
    return cues.filter(function (item) { return current >= item.start && current < item.end; })[0] || null;
  }

  function clearSubtitles() {
    state.subtitleSeconds = 0;
    if (subtitlePrimary) subtitlePrimary.textContent = '';
    if (subtitleSecondary) subtitleSecondary.textContent = '';
    if (subtitleOverlay) subtitleOverlay.classList.remove('is-visible');
  }

  function updateSubtitle(seconds) {
    state.subtitleSeconds = Number(seconds) || 0;
    var primary = cueAt(state.subtitleCues, state.subtitleSeconds);
    var secondary = cueAt(state.translatedSubtitleCues, state.subtitleSeconds);
    if (subtitlePrimary) subtitlePrimary.textContent = primary ? primary.text : '';
    if (subtitleSecondary) subtitleSecondary.textContent = secondary ? secondary.text : '';
    if (subtitleOverlay) subtitleOverlay.classList.toggle('is-visible', !!(primary || secondary));
  }

  function searchSubtitles() {
    if (!state.playerItem) return;
    requestJSON('/api/subtitles/search', 'POST', {
      query: state.playerItem.title,
      languages: 'en,zh'
    }, function (error, result) {
      var menu = document.getElementById('subtitle-menu');
      if (error) { showToast('在线字幕不可用：' + error.message); return; }
      state.subtitleChoices = (result && result.items) || [];
      menu.innerHTML = state.subtitleChoices.slice(0, 4).map(function (item, index) {
        return '<button class="subtitle-choice focusable" data-focus="subtitle-choice-' + index + '" data-subtitle-index="' + index + '">' + escapeHTML(item.language + ' · ' + (item.release || item.fileName) + (item.hashMatch ? ' · 精确匹配' : '')) + '</button>';
      }).join('');
      Array.prototype.forEach.call(menu.querySelectorAll('[data-subtitle-index]'), function (button) {
        button.addEventListener('click', function () { downloadSubtitle(state.subtitleChoices[Number(this.getAttribute('data-subtitle-index'))]); });
      });
      focusById('subtitle-choice-0');
      showToast(state.subtitleChoices.length ? '请选择字幕' : '没有找到字幕');
    });
  }

  function downloadSubtitle(choice) {
    if (!choice || !state.playerItem) return;
    requestJSON('/api/subtitles/download', 'POST', {
      fileId: choice.fileId,
      fileName: choice.fileName,
      language: choice.language,
      release: choice.release,
      downloads: choice.downloads,
      hashMatch: choice.hashMatch,
      hearingImpaired: choice.hearingImpaired,
      videoStem: state.playerItem.title
    }, function (error, result) {
      if (error) { showToast('字幕下载失败：' + error.message); return; }
      applySubtitleText(result.text, result.extension);
    });
  }

  // Called by the Android mpv bridge. Keeping the timing bridge in WebView
  // leaves room for translated, dual-language and restyled subtitles.
  window.FlickTVPlayerTime = updateSubtitle;
  window.FlickTVPlayerEvent = function (event, detail) {
    var label = playerLayer.querySelector('[data-player-state]');
    if (label) {
      if (event === 'preparing') {
        label.textContent = state.playerStreaming ? '等待种子分片' : '准备播放';
        setPlayerLoading(true, state.playerStreaming ? '等待首个已验证片段' : '准备播放');
      } else if (event === 'first-frame') {
        label.textContent = '正在播放';
        setPlayerLoading(false);
      } else if (event === 'playing') {
        label.textContent = '正在播放';
        setPlayerLoading(false);
      } else if (event === 'paused') {
        label.textContent = '已暂停';
        setPlayerLoading(false);
      } else if (event === 'buffering') {
        label.textContent = '缓冲中';
        setPlayerLoading(true, '正在等待种子分片');
      } else if (event === 'ended') {
        label.textContent = '播放结束';
        setPlayerLoading(false);
      } else if (event === 'failed') {
        label.textContent = '播放失败';
        setPlayerLoading(false);
      }
    }
    if (event === 'time') {
      var position = Number(detail) || 0;
      updateSubtitle(position);
      if (state.playerStreaming) {
        if (Math.abs(position - state.lastNativeTime) > 0.01) {
          state.lastNativeTime = position;
          state.lastNativeTimeAt = Date.now();
          setPlayerLoading(false);
          var stateLabel = playerLayer.querySelector('[data-player-state]');
          if (stateLabel && stateLabel.textContent === '缓冲中') stateLabel.textContent = '正在播放';
        }
      }
    }
  };
  window.FlickTVSetSubtitleText = applySubtitleText;
  window.FlickTVSetTranslatedSubtitleText = applyTranslatedSubtitleText;
  window.FlickTVClearSubtitles = clearSubtitles;

  function bindNav() {
    var navItems = document.querySelectorAll('.nav-item');
    for (var i = 0; i < navItems.length; i += 1) {
      var item = navItems[i];
      item.addEventListener('click', function () {
        state.page = this.getAttribute('data-page');
        state.focused = this.getAttribute('data-focus');
        renderPage();
      });
    }
  }

  function moveFocus(direction) {
    var current = document.activeElement;
    var targets = Array.prototype.slice.call(document.querySelectorAll('.focusable')).filter(function (item) {
      var parent = item;
      while (parent) {
        if (parent.hidden) return false;
        parent = parent.parentNode;
      }
      return true;
    });
    if (!current || targets.indexOf(current) < 0) return;
    if (current.classList.contains('nav-item')) {
      var nav = targets.filter(function (item) { return item.classList.contains('nav-item'); });
      var index = nav.indexOf(current);
      if (direction === 'up') index = index <= 0 ? nav.length - 1 : index - 1;
      if (direction === 'down') index = index >= nav.length - 1 ? index : index + 1;
      if (direction === 'right') {
        if (state.page === 'transfers') return focusById('torrent-input');
        return focusById('card-' + (state.library[0] || {}).id);
      }
      if (nav[index]) { nav[index].click(); return; }
    }
    var rect = current.getBoundingClientRect();
    var best = null, score = Infinity;
    targets.forEach(function (item) {
      if (item === current) return;
      var r = item.getBoundingClientRect();
      var dx = r.left + r.width / 2 - (rect.left + rect.width / 2);
      var dy = r.top + r.height / 2 - (rect.top + rect.height / 2);
      var primary = direction === 'left' ? -dx : direction === 'right' ? dx : direction === 'up' ? -dy : dy;
      var secondary = direction === 'left' || direction === 'right' ? Math.abs(dy) : Math.abs(dx);
      if (primary > 4) {
        var candidate = primary * 1.4 + secondary;
        if (candidate < score) { score = candidate; best = item; }
      }
    });
    if (best) focusById(best.getAttribute('data-focus'));
  }

  window.MingmingTVKey = function (code) {
    var directions = { 19: 'up', 20: 'down', 21: 'left', 22: 'right' };
    if (directions[code]) moveFocus(directions[code]);
    else if (code === 23 || code === 66) document.activeElement && document.activeElement.click();
  };

  window.MingmingTVBack = function () {
    if (!playerLayer.hidden) { closePlayer(); return true; }
    if (state.page !== 'continue') { state.page = 'continue'; state.focused = 'nav-continue'; renderPage(); return true; }
    return false;
  };

  function formatBytes(bytes) {
    var n = Number(bytes) || 0;
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return Math.round(n / 1024) + ' KB';
  }

  function start() {
    fitCanvas();
    bindNav();
    request('/api/library', function (error, library) {
      if (error) { startup.querySelector('.startup-status').textContent = '媒体库加载失败'; return; }
      state.library = library.items || [];
      request('/api/transfers', function (_, transfers) {
        state.transfers = transfers && transfers.items ? transfers.items : [];
        request('/api/capabilities', function (_, capabilities) {
          state.torrentSidecar = !!(capabilities && capabilities.torrentSidecar);
          startup.hidden = true;
          app.hidden = false;
          renderPage();
        });
      });
    });
  }

  window.addEventListener('resize', fitCanvas);
  window.addEventListener('pageshow', fitCanvas);
  start();
}());

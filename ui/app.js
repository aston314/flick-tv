(function () {
  'use strict';
  var SINTEL = 'magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel';
  var state = { page: 'movies', library: [], transfers: [], focused: 'nav-movies', pageScroll: {}, torrentInput: '', dialogReturnFocus: '', capabilities: {}, preferences: {}, keyConfigured: false, dialog: false, busy: false, resolveGeneration: 0 };
  var stage = document.getElementById('stage'), content = document.getElementById('page-content'), dialog = document.getElementById('dialog-layer');
  var toastTimer, wheelTimer, historyQueue = [], savingHistory = false, focusedNode = null, contentFocus = {};
  var scrollRegions = ['settings-options', 'source-filter-options', 'nav-list', 'catalog-sources', 'file-choices', 'menu-body', 'page-content'];
  function escape(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function request(path, method, payload, done) {
    var xhr = new XMLHttpRequest(), finished = false;
    function finish(error, value) { if (finished) return; finished = true; done(error, value); }
    xhr.open(method || 'GET', path, true); xhr.timeout = 75000;
    if (payload != null) xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onload = function () {
      var value; try { value = JSON.parse(xhr.responseText); } catch (_) {}
      if (xhr.status >= 200 && xhr.status < 300) finish(null, value);
      else {
        var error = new Error((value && value.error) || xhr.responseText.slice(0, 180) || 'HTTP ' + xhr.status);
        error.status = xhr.status; error.code = value && value.code;
        error.retryAfter = Number(xhr.getResponseHeader('Retry-After') || (value && value.retryAfter)) || 0;
        finish(error);
      }
    };
    xhr.onerror = function () { finish(new Error('网络连接失败，请重试')); };
    xhr.ontimeout = function () { finish(new Error('请求超时，请重试')); };
    xhr.send(payload == null ? null : JSON.stringify(payload));
    return xhr;
  }
  function toast(message) {
    var node = document.getElementById('toast'); node.textContent = message; node.classList.add('is-visible');
    window.clearTimeout(toastTimer); toastTimer = window.setTimeout(function () { node.classList.remove('is-visible'); }, 3200);
  }
  function visible(node) {
    if (node.disabled) return false;
    var scope = modalScope();
    if (scope && !scope.contains(node)) return false;
    for (var parent = node; parent && parent.nodeType === 1; parent = parent.parentNode) if (parent.hidden) return false;
    return !!(node.offsetWidth || node.offsetHeight);
  }
  function focusSelectorValue(value) { return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"'); }
  function ancestor(node, className, stop) {
    for (var parent = node; parent && parent !== stop; parent = parent.parentNode) {
      if (parent.classList && parent.classList.contains(className)) return parent;
    }
    return null;
  }
  function reveal(node) {
    for (var container = node.parentNode; container && container !== stage; container = container.parentNode) {
      if (!container.classList || !scrollRegions.some(function (name) { return container.classList.contains(name); })) continue;
      var itemRect = node.getBoundingClientRect(), viewRect = container.getBoundingClientRect();
      var scaleY = viewRect.height / container.offsetHeight || 1, scaleX = viewRect.width / container.offsetWidth || 1;
      var marginY = 10 * scaleY, marginX = 6 * scaleX;
      if (container.scrollHeight > container.clientHeight) {
        if (itemRect.top < viewRect.top + marginY) container.scrollTop -= (viewRect.top + marginY - itemRect.top) / scaleY;
        else if (itemRect.bottom > viewRect.bottom - marginY) container.scrollTop += (itemRect.bottom - viewRect.bottom + marginY) / scaleY;
      }
      if (container.scrollWidth > container.clientWidth) {
        if (itemRect.left < viewRect.left + marginX) container.scrollLeft -= (viewRect.left + marginX - itemRect.left) / scaleX;
        else if (itemRect.right > viewRect.right - marginX) container.scrollLeft += (itemRect.right - viewRect.right + marginX) / scaleX;
      }
    }
  }
  function focusNode(node) {
    if (!node || !visible(node)) return false;
    if (focusedNode && focusedNode !== node) {
      focusedNode.classList.remove('is-focused');
      var oldTimeline = ancestor(focusedNode, 'player-timeline', null);
      if (oldTimeline) oldTimeline.classList.remove('is-seek-focused');
      var oldRow = ancestor(focusedNode, 'file-choice', null);
      if (oldRow) oldRow.classList.remove('has-focused-control');
    }
    focusedNode = node;
    state.focused = node.getAttribute('data-focus');
    if (content.contains(node) && state.focused) contentFocus[state.page] = state.focused;
    node.classList.add('is-focused');
    var timeline = ancestor(node, 'player-timeline', null);
    if (timeline) timeline.classList.add('is-seek-focused');
    var row = ancestor(node, 'file-choice', null);
    if (row) row.classList.add('has-focused-control');
    try { node.focus({ preventScroll: true }); } catch (_) { node.focus(); }
    reveal(node);
    if (catalog && catalog.active) catalog.onFocus(node);
    return true;
  }
  function focus(id, root) {
    var container = root || document;
    var node = container.querySelector('[data-focus="' + focusSelectorValue(id) + '"]');
    return focusNode(node);
  }
  function focusPlayerTarget(id) {
    if (focus(id)) return true;
    if (state.page === 'library' || state.page === 'continue') {
      var firstCard = content.querySelector('.media-card.focusable');
      if (firstCard) return focusNode(firstCard);
    }
    return focusNav(state.page) || focusNav('continue');
  }
  var player = new window.FlickPlayer(document.getElementById('player-layer'), {
    request: request, focus: focusPlayerTarget, escape: escape, toast: toast,
    prepare: preparePlayback,
    preferences: function () { return state.preferences; }, currentFocus: function () { return state.focused; },
    poster: function (id, url) { state.library.forEach(function (item) { if (item.id === id) item.posterUrl = url; }); },
    save: saveHistory, persistPreferences: function () { request('/api/settings', 'PUT', state.preferences, function (error) { if (error) toast('设置保存失败：' + error.message); }); },
    closed: function () {
      if (state.page === 'library' || state.page === 'continue') renderLibrary();
      if (catalog) catalog.resumeSources();
    },
    settings: function () { navigate('settings'); focus('setting-key'); }
  });
  var catalog = new window.FlickCatalog(content, {
    sourceLayer: document.getElementById('catalog-source-layer'),
    request: request, escape: escape, focus: focus, currentFocus: function () { return state.focused; },
    sidebar: function () { focusNav(state.page); },
    playMagnet: function (magnet, returnTarget, subtitleContext) { resolveTorrent(magnet, returnTarget || state.focused, subtitleContext); }
  });
  var preparation = new window.FlickPlaybackPrepare.Controller({ request: request });
  function modalScope() {
    if (state.dialog) return dialog;
    return catalog && catalog.sourceOpen && !catalog.sourceSuspended ? catalog.sourceLayer : null;
  }
  function fit() {
    var width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
    if (!width || !height) return;
    var scale = Math.min(width / 1280, height / 720);
    stage.style.width = width / scale + 'px'; stage.style.height = height / scale + 'px'; stage.style.transform = 'scale(' + scale + ')';
    player.resize();
    (window.requestAnimationFrame || window.setTimeout)(function () {
      var active = document.activeElement;
      if (active && active.classList && active.classList.contains('focusable') && visible(active)) reveal(active);
    });
  }
  function saveHistory(entry) {
    state.library.forEach(function (item) { if (item.id === entry.id) { item.position = entry.position; item.duration = entry.duration; item.completed = entry.completed; item.progress = entry.position / entry.duration; } });
    historyQueue.push(entry); drainHistory();
  }
  function drainHistory() {
    if (savingHistory || !historyQueue.length) return;
    savingHistory = true;
    request('/api/history', 'PUT', historyQueue.shift(), function (error) { savingHistory = false; if (error) toast('播放进度保存失败'); drainHistory(); });
  }
  function button(id, text, action) { return '<button class="player-button focusable" data-focus="' + id + '" data-action="' + action + '">' + text + '</button>'; }
  function card(item) {
    var progress = Math.max(0, Math.min(100, Math.round(Number(item.progress || 0) * 100)));
    return '<button class="media-card focusable" data-focus="card-' + escape(item.id) + '" data-id="' + escape(item.id) + '"><div class="poster' + (item.posterUrl ? ' has-poster' : '') + '" data-poster="' + escape(item.poster || 'poster-sintel') + '">' + (item.posterUrl ? '<img class="poster-image" alt="" src="' + escape(item.posterUrl + (item.posterVersion ? '&v=' + item.posterVersion : '')) + '">' : '') + '<span class="poster-title">' + escape(item.title) + '</span></div><div class="card-body"><div class="card-title">' + escape(item.title) + '</div><div class="card-meta">' + escape(item.completed ? '已看完' : item.meta || 'Torrent 视频') + '</div><div class="progress-track"><div class="progress-value" style="width:' + progress + '%"></div></div></div></button>';
  }
  function renderLibrary() {
    var items = state.library.filter(function (item) { return state.page !== 'continue' || (item.position > 0 && !item.completed); });
    if (!items.length) {
      content.innerHTML = '<div class="empty-state"><h2>' + (state.page === 'continue' ? '接着上次的故事。' : '你的私人放映室。') + '</h2><p>' + (state.page === 'continue' ? '播放后会自动保存进度，你可以随时回来继续。' : '添加磁力链接，选择想看的视频，即可开始播放。') + '</p><div class="empty-actions">' + button('empty-browse', '浏览电影', 'browse') + button('empty-magnet', '添加磁力链接', 'magnet') + '</div></div>';
      content.querySelector('[data-action="browse"]').onclick = function () { navigate('movies'); };
      content.querySelector('[data-action="magnet"]').onclick = function () { navigate('transfers'); focus('torrent-input'); };
      return;
    }
    var groups = {}, keys = [];
    items.forEach(function (item) { var key = item.seriesKey || ''; if (!groups[key]) { groups[key] = []; keys.push(key); } groups[key].push(item); });
    content.innerHTML = keys.map(function (key) {
      var rows = groups[key];
      return '<div class="section-heading"><h2>' + escape(key ? rows[0].series : state.page === 'continue' ? '最近播放' : '电影与短片') + '</h2><span>' + rows.length + ' 个视频</span></div><div class="card-grid library-grid" data-focus-columns="4">' + rows.map(card).join('') + '</div>';
    }).join('');
    Array.prototype.forEach.call(content.querySelectorAll('[data-id]'), function (node) { node.onclick = function () { openItem(this.getAttribute('data-id')); }; });
  }
  function openItem(id) {
    var item = state.library.filter(function (v) { return v.id === id; })[0]; if (!item) return;
    var queue = item.seriesKey ? state.library.filter(function (v) { return v.seriesKey === item.seriesKey; }) : [item];
    player.open(item, queue);
  }
  function navigate(page) {
    if (player.item) player.close(true);
    catalog.unmount();
    state.pageScroll[state.page] = content.scrollTop;
    state.page = page; state.focused = 'nav-' + page; renderPage();
    content.scrollTop = state.pageScroll[page] || 0;
    focusNav(page);
    if (page === 'transfers') refreshTransfers();
  }
  function renderPage() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-page]'), function (node) {
      var active = node.getAttribute('data-page') === state.page;
      node.classList.toggle('is-active', active);
      if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
    });
    document.getElementById('page-title').textContent = { movies: '电影', shows: '电视剧', continue: '继续观看', library: '我的媒体库', transfers: '种子播放', settings: '设置' }[state.page];
    content.setAttribute('data-view', state.page);
    if (state.page === 'movies' || state.page === 'shows') catalog.mount(state.page === 'movies' ? 'movie' : 'tv');
    else if (state.page === 'transfers') renderTransfers(); else if (state.page === 'settings') renderSettings(); else renderLibrary();
  }
  function renderTransfers() {
    content.innerHTML = '<div class="torrent-input"><input id="torrent-input" class="focusable" data-focus="torrent-input" aria-label="Magnet 或 Torrent 链接" placeholder="粘贴 magnet 或 HTTPS .torrent 地址" value="' + escape(state.torrentInput) + '">' + button('torrent-add', '选择视频', 'resolve') + button('torrent-sintel', '试播短片', 'sintel') + '</div><p class="menu-note torrent-note">先选择视频，再边加载边播放。播放使用内存缓存，不保存完整视频。</p><div class="transfer-list"></div>';
    var input = content.querySelector('#torrent-input');
    input.oninput = function () { state.torrentInput = this.value; };
    content.querySelector('[data-action="resolve"]').onclick = function () { resolveTorrent(input.value); };
    content.querySelector('[data-action="sintel"]').onclick = function () { input.value = SINTEL; state.torrentInput = SINTEL; resolveTorrent(SINTEL); };
    renderTransferRows();
  }
  function renderTransferRows() {
    var list = content.querySelector('.transfer-list'); if (!list) return;
    var activeId = document.activeElement && document.activeElement.getAttribute('data-id');
    var hadRowFocus = !!(document.activeElement && document.activeElement.classList.contains('transfer-row'));
    var existing = {};
    Array.prototype.forEach.call(list.querySelectorAll('.transfer-row'), function (row) { existing[row.getAttribute('data-id')] = row; });
    if (!state.transfers.length) {
      Object.keys(existing).forEach(function (id) { existing[id].remove(); });
      if (!list.querySelector('.empty-state')) list.innerHTML = '<div class="empty-state"><h2>还没有添加种子</h2><p>粘贴磁力链接开始观看，或使用上方短片测试播放。</p></div>';
      if (hadRowFocus) focus('torrent-add', content);
      return;
    }
    var empty = list.querySelector('.empty-state'); if (empty) empty.remove();
    state.transfers.forEach(function (item, index) {
      var row = existing[item.id];
      if (!row) {
        row = document.createElement('button');
        row.className = 'transfer-row focusable';
        row.setAttribute('data-focus', 'transfer-' + item.id);
        row.setAttribute('data-id', item.id);
        row.addEventListener('click', function () {
          var id = this.getAttribute('data-id');
          var items = state.library.filter(function (libraryItem) { return libraryItem.torrentId === id; });
          if (items.length) player.open(items[0], items); else toast('此任务还没有选定的视频文件');
        });
      }
      var movie = state.library.filter(function (libraryItem) {
        return libraryItem.torrentId === item.id && libraryItem.index === item.fileIndex;
      })[0];
      var label = item.files && item.files.filter(function (file) { return file.selected; })[0];
      var filePath = label && (label.relative_path || label.path);
      var displayName = movie && movie.title || filePath && filePath.split(/[\\/]/).pop() || item.name;
      var cacheProgress = item.cacheMode === 'ram' ? Math.min(100, Math.round(item.cacheBytes / Math.max(1, item.cacheLimitBytes) * 100)) : Math.round(item.progress * 100);
      var cacheLabel = item.cacheMode === 'ram' ? '内存缓存 ' + bytes(item.cacheBytes) : Math.round(item.progress * 100) + '% · ' + bytes(item.verifiedBytes) + ' / ' + bytes(item.totalBytes);
      row.setAttribute('aria-label', displayName + '，' + transferState(item.state) + '，' + cacheLabel);
      row.innerHTML = '<div class="transfer-icon">▶</div><div class="transfer-main"><div class="transfer-name">' + escape(displayName) + '</div><div class="transfer-sub">' + escape(item.error || transferState(item.state)) + ' · ' + item.peers + ' 个连接 · ' + bytes(item.downloadBytesPerSecond) + '/s</div></div><div class="transfer-progress"><div class="transfer-sub">' + cacheLabel + '</div><div class="progress-track"><div class="progress-value" style="width:' + cacheProgress + '%"></div></div></div>';
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
      delete existing[item.id];
    });
    Object.keys(existing).forEach(function (id) { existing[id].remove(); });
    if (hadRowFocus && !list.querySelector('[data-id="' + focusSelectorValue(activeId) + '"]')) {
      var fallback = list.querySelector('.transfer-row.focusable');
      if (fallback) focusNode(fallback); else focus('torrent-add', content);
    }
  }
  function refreshTransfers() {
    request('/api/transfers', 'GET', null, function (error, response) {
      if (error) { if (state.page === 'transfers' && !player.item) toast('任务加载失败：' + error.message); return; }
      state.transfers = response.items || [];
      if (state.page === 'transfers' && !player.item && !state.dialog) renderTransferRows();
      if (player.item && player.item.torrentId) {
        var current = state.transfers.filter(function (item) { return item.id === player.item.torrentId; })[0];
        var node = player.root.querySelector('.player-buffer-detail');
        if (current && node) node.textContent = current.peers + ' 个连接 · ' + bytes(current.downloadBytesPerSecond) + '/s · ' + (current.cacheMode === 'ram' ? '内存缓存 ' + bytes(current.cacheBytes) : '已验证 ' + bytes(current.verifiedBytes));
        if (current && current.error) player.event('failed', current.error);
      }
    });
  }
  function loadLibrary(done) { request('/api/library', 'GET', null, function (error, data) { if (!error) state.library = data.items || []; if (done) done(error); }); }
  function closeDialog(restoreFocus) {
    if (state.preparing) { preparation.cancel(); state.preparing = null; catalog.resumeSources(); }
    state.resolveGeneration += 1; state.dialog = false; state.busy = false; dialog.hidden = true; dialog.innerHTML = '';
    var target = (typeof restoreFocus === 'string' && restoreFocus) || state.dialogReturnFocus || 'torrent-input';
    state.dialogReturnFocus = '';
    if (!focus(target, modalScope() || content) && !focus('catalog-source-close', modalScope() || content) && !focus('torrent-input', content)) focusNav(state.page);
  }
  function preparePlayback(item, queue, ready, returnTarget) {
    if (state.capabilities.fixture && !state.capabilities.torrentSidecar) { ready(); return; }
    state.preparing = item; state.preparingDirect = false; state.dialog = true; state.busy = true; state.dialogReturnFocus = returnTarget || state.focused;
    var art = item.posterUrl || (item.subtitleContext || {}).posterUrl;
    dialog.hidden = false;
    dialog.innerHTML = '<section class="dialog-card playback-prepare-card" role="dialog" aria-modal="true" aria-labelledby="prepare-title">' +
      '<div class="prepare-art"' + (art ? ' style="background-image:url(&quot;' + escape(art) + '&quot;)"' : '') + '><div class="prepare-art-shade"></div>' + (art ? '' : '<span class="prepare-art-mark" aria-hidden="true">✦</span>') + '<div class="prepare-film"><span>即将播放</span><h2 id="prepare-title">' + escape((item.subtitleContext || {}).displayTitle || (item.subtitleContext || {}).title || item.title) + '</h2><p>' + escape(item.series ? '第 ' + item.season + ' 季 · 第 ' + item.episode + ' 集' : (item.subtitleContext || {}).year || '影片资源') + '</p></div></div>' +
      '<div class="prepare-body"><div class="prepare-ring" data-prepare-ring role="progressbar" aria-label="起播缓冲" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="prepare-ring-track" cx="60" cy="60" r="52"/><circle class="prepare-ring-fill" cx="60" cy="60" r="52" stroke-dasharray="326.73" stroke-dashoffset="326.73"/></svg><div class="prepare-percentage"><strong data-prepare-percent>···</strong><span>起播缓冲</span></div></div><h3 data-prepare-heading>正在准备播放</h3><p class="prepare-caption" data-prepare-caption>正在连接资源，画面即将开始</p><div class="prepare-stats"><div><span>已缓冲</span><strong data-prepare-bytes>—</strong></div><div><span>接收速度</span><strong data-prepare-speed>—</strong></div><div><span>资源连接</span><strong data-prepare-peers>—</strong></div></div><p class="prepare-error" data-prepare-error hidden></p><div class="dialog-actions prepare-actions">' + button('prepare-now', '立即播放', 'play-now') + button('prepare-cancel', '取消播放', 'cancel') + '<button class="player-button focusable prepare-retry" data-focus="prepare-retry" data-action="retry" hidden>重新准备</button></div></div></section>';
    dialog.querySelector('[data-action="cancel"]').onclick = closeDialog;
    dialog.querySelector('[data-action="retry"]').onclick = function () { preparePlayback(item, queue, ready, returnTarget); };
    dialog.querySelector('[data-action="play-now"]').onclick = function () { state.preparingDirect = true; this.disabled = true; this.textContent = '正在进入…'; dialog.querySelector('[data-prepare-heading]').textContent = '正在打开播放器'; preparation.playNow(); };
    focus('prepare-now');
    preparation.start(item, function (status) {
      if (state.preparing !== item) return;
      var failed = status.phase === 'failed' || status.phase === 'cancelled';
      var progress = Math.max(0, Math.min(100, Number(status.progress) || 0));
      var ring = dialog.querySelector('[data-prepare-ring]');
      ring.setAttribute('aria-valuenow', Math.floor(progress));
      ring.classList.toggle('is-connecting', !failed && progress === 0);
      ring.classList.toggle('is-failed', failed);
      ring.querySelector('.prepare-ring-fill').style.strokeDashoffset = 326.73 * (1 - progress / 100);
      dialog.querySelector('[data-prepare-percent]').textContent = failed ? '!' : progress ? Math.floor(progress) + '%' : '···';
      dialog.querySelector('[data-prepare-heading]').textContent = failed ? '暂时无法开始播放' : state.preparingDirect ? '正在打开播放器' : progress ? '正在准备精彩画面' : '正在连接播放资源';
      dialog.querySelector('[data-prepare-caption]').textContent = failed ? '可以重新准备，或返回选择其他资源' : '缓冲完成后自动播放，也可以选择立即播放';
      dialog.querySelector('[data-prepare-bytes]').textContent = bytes(status.bufferedBytes || 0) + (status.targetBytes ? ' / ' + bytes(status.targetBytes) : '');
      dialog.querySelector('[data-prepare-speed]').textContent = bytes(status.downloadBytesPerSecond || 0) + '/s';
      dialog.querySelector('[data-prepare-peers]').textContent = (status.peers || 0) + ' 个';
      var errorNode = dialog.querySelector('[data-prepare-error]');
      errorNode.hidden = !failed; errorNode.textContent = status.error || '';
      dialog.querySelector('[data-action="retry"]').hidden = !failed;
      var directButton = dialog.querySelector('[data-action="play-now"]');
      var restoreAction = failed && document.activeElement === directButton;
      directButton.hidden = failed;
      if (restoreAction) focus('prepare-retry');
      state.busy = !failed;
    }, function () {
      if (state.preparing !== item) return;
      state.preparing = null; closeDialog(returnTarget); catalog.suspendSources(); ready();
    });
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden && state.preparing && window.FlickTVApp) closeDialog(); });
  window.addEventListener('pagehide', function () { if (state.preparing) preparation.cancel(); });
  function resolveTorrent(input, returnTarget, subtitleContext) {
    if (state.busy) return;
    input = String(input || '').trim(); if (!/^(magnet:|https:\/\/)/.test(input)) { toast('请输入 magnet 链接或 HTTPS .torrent 地址'); return; }
    state.dialogReturnFocus = returnTarget || state.focused;
    state.busy = true; state.dialog = true; var generation = ++state.resolveGeneration;
    dialog.hidden = false; dialog.innerHTML = '<div class="dialog-card" role="dialog" aria-modal="true"><h2>正在识别视频</h2><div class="loading-spinner"></div><p>正在获取 Torrent 元数据，请稍候…</p>' + button('resolve-cancel', '取消', 'cancel') + '</div>';
    dialog.querySelector('[data-action="cancel"]').onclick = closeDialog; focus('resolve-cancel');
    request('/api/torrent/resolve', 'POST', { input: input }, function (error, resolved) {
      if (generation !== state.resolveGeneration) return;
      state.busy = false;
      if (error) { dialog.querySelector('p').textContent = '识别失败：' + error.message; return; }
      var videos = (resolved.files || []).filter(function (file) { return /\.(mp4|mkv|webm|mov|avi|m4v|mpeg|mpg|ts|m2ts|mts|wmv|flv|ogv|3gp|vob)$/i.test(file.relative_path || file.path || ''); });
      if (videos.length !== 1) {
        dialog.innerHTML = '<div class="dialog-card" role="dialog" aria-modal="true"><h2>' + escape(resolved.name || '选择视频') + '</h2><p>勾选想看的视频，可按顺序连续观看。</p><div class="file-choices">' + videos.map(function (file, index) {
          return '<label class="file-choice"><input class="focusable focus-row-control" data-focus="file-' + file.index + '" type="checkbox" value="' + file.index + '" aria-label="' + escape(file.title || file.relative_path || file.path) + '" ' + (index === 0 ? 'checked' : '') + '><span>' + escape(file.title || file.relative_path || file.path) + '</span><small>' + bytes(file.length) + '</small></label>';
        }).join('') + (!videos.length ? '<p>这个 Torrent 中没有可播放的视频。</p>' : '') + '</div><div class="dialog-actions">' + button('files-cancel', '取消', 'cancel') + (videos.length ? button('files-play', '开始播放', 'play') : '') + '</div><p class="menu-error" data-resolve-error></p></div>';
        dialog.querySelector('[data-action="cancel"]').onclick = closeDialog;
      } else {
        dialog.innerHTML = '<div class="dialog-card" role="dialog" aria-modal="true"><h2>正在准备播放</h2><div class="loading-spinner"></div><p data-resolve-error>已找到视频，正在准备播放资源…</p><div class="dialog-actions">' + button('resolve-cancel', '取消', 'cancel') + '<button class="player-button focusable" data-focus="files-play" data-action="play" hidden>重试</button></div></div>';
        dialog.querySelector('[data-action="cancel"]').onclick = closeDialog;
      }
      var start = dialog.querySelector('[data-action="play"]');
      function startSelected(selected) {
        if (state.busy) return;
        if (!selected.length) { toast('请选择至少一个视频'); return; }
        state.busy = true; if (start) { start.disabled = true; start.textContent = '正在准备播放…'; }
        request('/api/torrent/start', 'POST', { input: input, files: selected }, function (error, result) {
          if (generation !== state.resolveGeneration) return;
          state.busy = false; if (start) { start.disabled = false; start.textContent = '开始播放'; }
          if (error) { selectionFailure('启动失败：' + error.message); return; }
          loadLibrary(function (error) {
            if (generation !== state.resolveGeneration) return;
            if (error) { selectionFailure('媒体库加载失败，请重试'); return; }
            var queue = state.library.filter(function (item) { return item.torrentId === result.infohash && selected.indexOf(item.index) >= 0; });
            if (subtitleContext) queue.forEach(function (item) {
              item.subtitleContext = Object.assign({},subtitleContext);
              if (item.subtitleContext.kind === 'tv') { item.subtitleContext.season = item.season || subtitleContext.season; item.subtitleContext.episode = item.episode || subtitleContext.episode; }
            });
            closeDialog(returnTarget || 'torrent-add'); refreshTransfers();
            if (queue.length) { player.open(queue[0], queue); } else toast('未找到刚选定的视频，请刷新任务');
          });
        });
      }
      function selectionFailure(message) {
        dialog.querySelector('[data-resolve-error]').textContent = message;
        if (videos.length === 1) { var spinner = dialog.querySelector('.loading-spinner'); if (spinner) spinner.hidden = true; start.hidden = false; start.textContent = '重试'; start.onclick = function () { startSelected([videos[0].index]); }; focus('files-play'); }
      }
      if (videos.length === 1) { startSelected([videos[0].index]); return; }
      if (start) start.onclick = function () {
        startSelected(Array.prototype.map.call(dialog.querySelectorAll('input:checked'), function (node) { return Number(node.value); }));
      };
      focus(videos.length ? 'file-' + videos[0].index : 'files-cancel');
    });
  }
  function renderSettings() {
    var p = state.preferences, choices = {};
    function select(id, values, current) {
      choices[id] = values;
      var selected = values.filter(function (v) { return String(v[0]) === String(current); })[0] || values[0];
      return '<button type="button" id="' + id + '" data-focus="' + id + '" class="settings-choice focusable" aria-haspopup="dialog" value="' + escape(selected[0]) + '"><span class="settings-choice-content"><span class="settings-choice-label">' + escape(selected[1]) + '</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg></span></button>';
    }
    function toggle(id, label, checked) { return '<label class="settings-row"><span>' + label + '</span><input type="checkbox" id="' + id + '" class="focusable" data-focus="' + id + '"' + (checked ? ' checked' : '') + '></label>'; }
    content.innerHTML = '<div class="settings-grid"><section class="settings-card"><h2>播放</h2><label class="settings-row"><span>快进 / 快退</span>' + select('setting-step', [[5, '5 秒'], [10, '10 秒'], [15, '15 秒'], [30, '30 秒']], p.seekStep) + '</label>' + toggle('setting-resume', '记住播放位置', p.resume) + toggle('setting-next', '自动播放下一集', p.autoNext) + toggle('setting-hide', '自动隐藏控制栏', p.autohide) + '</section><section class="settings-card"><h2>在线字幕</h2><label class="settings-row"><span>默认下载语言</span>' + select('setting-languages',window.FlickSubtitles.languages,window.FlickSubtitles.language(p.subtitleLanguages).code) + '</label><label class="settings-row"><span>字幕字号</span>' + select('setting-size', [[20, '小'], [28, '标准'], [36, '大'], [44, '特大']], p.subtitleSize) + '</label>' + '</section></div><div class="settings-save">' + button('settings-save', '保存设置', 'save-settings') + '<span role="status" id="settings-status"></span></div>';
    Object.keys(choices).forEach(function (id) {
      var choice = document.getElementById(id);
      var label = choice.parentNode.querySelector('span').textContent;
      choice.setAttribute('aria-label', label + '，' + choice.querySelector('.settings-choice-label').textContent);
      choice.onclick = function () { openSettingChoices(choice, label, choices[id]); };
    });
    content.querySelector('[data-action="save-settings"]').onclick = function () {
      var saveButton = this, status = document.getElementById('settings-status');
      if (saveButton.disabled) return;
      var prefs = { seekStep: Number(document.getElementById('setting-step').value), resume: document.getElementById('setting-resume').checked, autoNext: document.getElementById('setting-next').checked, autohide: document.getElementById('setting-hide').checked, subtitleLanguages: document.getElementById('setting-languages').value.trim(), subtitleSize: Number(document.getElementById('setting-size').value), subtitleDelay: p.subtitleDelay || 0, subtitleOrder: p.subtitleOrder || 'original-first' };
      saveButton.disabled = true; saveButton.textContent = '正在保存…'; status.textContent = '';
      request('/api/settings', 'PUT', prefs, function (error, response) {
        saveButton.disabled = false; saveButton.textContent = '保存设置';
        if (!error) { state.preferences = response.preferences; state.keyConfigured = response.keyConfigured; }
        if (!content.contains(saveButton)) return;
        if (error) { status.textContent = '保存失败，请重试'; toast('保存失败：' + error.message); focus('settings-save'); return; }
        renderSettings(); focus('settings-save'); toast('设置已保存');
      });
    };
  }
  function openSettingChoices(choice, label, values) {
    state.dialogReturnFocus = choice.getAttribute('data-focus'); state.dialog = true;
    dialog.hidden = false;
    dialog.innerHTML = '<section class="dialog-card settings-options-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-options-title"><header class="settings-options-header"><h2 id="settings-options-title">' + escape(label) + '</h2>' + button('settings-options-close', '取消', 'cancel') + '</header><div class="settings-options">' + values.map(function (value, index) {
      return '<button type="button" class="player-button settings-option focusable" data-focus="settings-option-' + index + '" data-setting-value="' + escape(value[0]) + '" aria-pressed="' + (String(value[0]) === choice.value) + '">' + escape(value[1]) + '</button>';
    }).join('') + '</div></section>';
    dialog.querySelector('[data-action="cancel"]').onclick = closeDialog;
    Array.prototype.forEach.call(dialog.querySelectorAll('[data-setting-value]'), function (node, index) {
      node.onclick = function () {
        choice.value = String(values[index][0]);
        choice.querySelector('.settings-choice-label').textContent = values[index][1];
        choice.setAttribute('aria-label', label + '，' + values[index][1]);
        closeDialog();
      };
    });
    var selected = dialog.querySelector('[aria-pressed="true"]') || dialog.querySelector('[data-setting-value]');
    if (selected) focusNode(selected);
  }
  function focusables(root) {
    return Array.prototype.filter.call(root.querySelectorAll('.focusable'), visible);
  }
  function focusIndex(items, node) { return Array.prototype.indexOf.call(items, node); }
  function focusAdjacent(items, current, direction) {
    var index = focusIndex(items, current);
    var next = window.FlickFocusModel.adjacent(index, items.length, direction);
    return next < 0 ? false : focusNode(items[next]);
  }
  function focusNearest(root, current, direction) {
    if (!root || !current || !root.contains(current)) return false;
    var bounds = current.getBoundingClientRect();
    var candidates = focusables(root).filter(function (node) { return node !== current; }).map(function (node) {
      return { value: node, rect: node.getBoundingClientRect() };
    });
    return focusNode(window.FlickFocusModel.nearest(bounds, candidates, direction));
  }
  function navItems() { return focusables(document.getElementById('nav')); }
  function focusNav(page) { return focus('nav-' + page, document.getElementById('nav')); }
  function moveNav(current, direction) {
    var nav = navItems(), index = focusIndex(nav, current);
    if (direction === 'up' || direction === 'down') {
      index = window.FlickFocusModel.sidebar(index, nav.length, direction);
      if (index >= 0 && nav[index]) focusNode(nav[index]);
      return true;
    }
    if (direction === 'right') {
      if (contentFocus[state.page] && focus(contentFocus[state.page], content)) return true;
      var first = content.querySelector('.catalog-grid .focusable, .card-grid .focusable') || focusables(content)[0];
      if (first) focusNode(first);
      return true;
    }
    return true;
  }
  function cardGrids() { return content.querySelectorAll('.card-grid'); }
  function moveCard(current, direction) {
    var grid = ancestor(current, 'card-grid', content);
    if (!grid) return false;
    var cards = grid.children;
    var index = focusIndex(cards, current), columns = Number(grid.getAttribute('data-focus-columns')) || 4;
    var target = window.FlickFocusModel.grid(index, cards.length, columns, direction);
    if (target >= 0) return focusNode(cards[target]);
    if (direction !== 'up' && direction !== 'down') {
      if (direction === 'left' && index % columns === 0) focusNav(state.page);
      return true;
    }
    var grids = cardGrids(), gridIndex = focusIndex(grids, grid), nextGrid = grids[gridIndex + (direction === 'up' ? -1 : 1)];
    if (nextGrid) {
      var column = index % columns;
      if (nextGrid.children.length) focusNode(nextGrid.children[Math.min(column, nextGrid.children.length - 1)]);
    } else if (direction === 'up') focusNav(state.page);
    return true;
  }
  function moveTransferList(current, direction) {
    var rows = content.querySelectorAll('.transfer-row.focusable'), index = focusIndex(rows, current);
    if (direction === 'up' || direction === 'down') {
      var target = window.FlickFocusModel.adjacent(index, rows.length, direction);
      if (target >= 0) focusNode(rows[target]);
      else if (direction === 'up') focus('torrent-add', content);
      return true;
    }
    if (direction === 'left') focusNav('transfers');
    return true;
  }
  function moveTorrentInput(current, direction) {
    var row = ancestor(current, 'torrent-input', content);
    if (!row) return false;
    if (direction === 'left' || direction === 'right') {
      if (current.id === 'torrent-input') {
        if (direction === 'right') focus('torrent-add', row); else focusNav('transfers');
        return true;
      }
      return focusAdjacent(focusables(row), current, direction) || true;
    }
    if (direction === 'up') { focusNav('transfers'); return true; }
    if (direction === 'down') {
      var first = content.querySelector('.transfer-row.focusable');
      if (first) focusNode(first);
      return true;
    }
    return true;
  }
  function moveFileChoices(current, direction) {
    var row = ancestor(current, 'file-choice', dialog);
    if (!row) return false;
    if (direction !== 'up' && direction !== 'down') return true;
    var choices = dialog.querySelectorAll('.file-choice .focusable'), index = focusIndex(choices, current);
    var target = window.FlickFocusModel.adjacent(index, choices.length, direction);
    if (target >= 0) focusNode(choices[target]);
    else if (direction === 'up') focus('files-cancel', dialog);
    else focus('files-play', dialog);
    return true;
  }
  function moveDialog(current, direction) {
    var options = dialog.querySelector('.settings-options');
    if (options) {
      var choices = options.querySelectorAll('.focusable'), index = focusIndex(choices, current);
      var target = window.FlickFocusModel.grid(index, choices.length, 2, direction);
      if (current === dialog.querySelector('[data-focus="settings-options-close"]') && direction === 'down') focusNode(options.querySelector('[aria-pressed="true"]') || choices[0]);
      else if (target >= 0) focusNode(choices[target]);
      else if (direction === 'up') focus('settings-options-close', dialog);
      return true;
    }
    if (moveFileChoices(current, direction)) return true;
    var actions = dialog.querySelector('.dialog-actions');
    if (!actions) return true;
    if (actions && actions.contains(current) && (direction === 'left' || direction === 'right')) {
      return focusAdjacent(focusables(actions), current, direction) || true;
    }
    if (actions && current === dialog.querySelector('[data-focus="resolve-cancel"]')) return true;
    var choices = dialog.querySelectorAll('.file-choice .focusable');
    if (direction === 'up' && choices.length) return focusNode(choices[choices.length - 1]);
    return focusNearest(dialog.querySelector('.dialog-card'), current, direction) || true;
  }
  function move(direction) {
    var current = document.activeElement;
    if (state.dialog) return moveDialog(current, direction);
    if (player.item) {
      return player.moveFocus(current, direction);
    }
    if (catalog.active && catalog.move(current, direction)) return true;
    if (ancestor(current, 'nav-list', document.getElementById('app'))) return moveNav(current, direction);
    if (ancestor(current, 'media-card', content)) return moveCard(current, direction);
    if (ancestor(current, 'transfer-row', content)) return moveTransferList(current, direction);
    if (ancestor(current, 'torrent-input', content)) return moveTorrentInput(current, direction);
    if (!content.contains(current)) return true;
    var moved = focusNearest(content, current, direction);
    if (!moved && (direction === 'left' || direction === 'up')) focusNav(state.page);
    return moved || true;
  }
  function key(code) {
    if (player.item && player.key(code)) return true;
    var node = document.activeElement;
    if ((code === 21 || code === 22) && node && node.tagName === 'INPUT' && ['range', 'checkbox'].indexOf(node.type) >= 0) {
      if (node.type === 'range') { node.value = Number(node.value) + (code === 21 ? -1 : 1) * Number(node.step || 1); var change = document.createEvent('Event'); change.initEvent('input', true, true); node.dispatchEvent(change); return true; }
    }
    var directions = { 19: 'up', 20: 'down', 21: 'left', 22: 'right' };
    if (directions[code]) { move(directions[code]); return true; }
    if (code === 23 || code === 66) { if (node && !node.disabled) node.click(); return true; }
    return false;
  }
  function back() {
    if (state.dialog) { closeDialog(); return true; }
    if (player.back()) return true;
    if (catalog.back()) return true;
    if (document.activeElement && document.activeElement.tagName === 'SELECT') {
      document.activeElement.blur();
      focusNav(state.page);
      return true;
    }
    if (state.page !== 'movies') { navigate('movies'); return true; }
    return false;
  }
  function syncTextEditing() {
    var node = document.activeElement;
    var editing = !!(node && (node.tagName === 'TEXTAREA' || (node.tagName === 'INPUT' && ['range', 'checkbox', 'button'].indexOf(node.type) < 0)));
    if (window.FlickTVApp && window.FlickTVApp.setTextEditing) window.FlickTVApp.setTextEditing(editing);
    if (window.FlickTVApp && window.FlickTVApp.setSelectFocused) window.FlickTVApp.setSelectFocused(!!(node && node.tagName === 'SELECT'));
  }
  document.addEventListener('focusin', syncTextEditing);
  document.addEventListener('focusin', function (event) {
    var scope = modalScope();
    if (scope && !scope.contains(event.target)) {
      var target = scope.querySelector('.is-focused') || focusables(scope)[0];
      if (target) focusNode(target);
    }
  });
  document.addEventListener('focusout', function () { window.setTimeout(syncTextEditing, 0); });
  window.FlickTVKey = key; window.FlickTVBack = back;
  window.MingmingTVKey = key; window.MingmingTVBack = back;
  document.addEventListener('keydown', function (event) {
    var scope = modalScope();
    if (scope && event.key === 'Tab') {
      var choices = focusables(scope), index = choices.indexOf(document.activeElement);
      if (choices.length) focusNode(choices[(index + (event.shiftKey ? -1 : 1) + choices.length) % choices.length]);
      event.preventDefault(); return;
    }
    var node = event.target, editing = node && (node.tagName === 'TEXTAREA' || node.tagName === 'SELECT' || (node.tagName === 'INPUT' && ['range', 'checkbox', 'button'].indexOf(node.type) < 0));
    if (editing && (event.key === 'ArrowLeft' || event.key === 'ArrowRight') && node.selectionStart != null && node.selectionStart === node.selectionEnd) {
      var atBoundary = event.key === 'ArrowLeft' ? node.selectionStart === 0 : node.selectionEnd >= node.value.length;
      if (atBoundary) { move(event.key === 'ArrowLeft' ? 'left' : 'right'); event.preventDefault(); return; }
    }
    if (editing && catalog.active && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      move(event.key === 'ArrowDown' ? 'down' : 'up'); event.preventDefault(); return;
    }
    if (editing && event.key !== 'Escape') return;
    if (event.key === 'Escape' || event.key === 'Backspace') { if (back()) event.preventDefault(); return; }
    var code = { ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22, Enter: 23, ' ': 32 }[event.key];
    if (code && key(code)) event.preventDefault();
  });
  document.addEventListener('pointerover', function (event) { var node = event.target; while (node && node !== document && !node.classList.contains('focusable')) node = node.parentNode; if (node && node !== document && node !== focusedNode && visible(node)) { focusNode(node); } });
  document.addEventListener('wheel', function (event) {
    var container = event.target, active = document.activeElement;
    while (container && container !== stage) {
      if (container.classList && scrollRegions.some(function (name) { return container.classList.contains(name); }) && container.scrollHeight > container.clientHeight) break;
      container = container.parentNode;
    }
    if (!container || container === stage || !container.contains(active)) return;
    window.clearTimeout(wheelTimer);
    wheelTimer = window.setTimeout(function () {
      if (document.activeElement !== active || !document.documentElement.contains(container) || !visible(active)) return;
      var bounds = container.getBoundingClientRect(), rect = active.getBoundingClientRect();
      var margin = 10 * (bounds.height / container.offsetHeight || 1);
      if (rect.top >= bounds.top + margin && rect.bottom <= bounds.bottom - margin) return;
      var nearest = null, distance = Infinity;
      focusables(container).forEach(function (node) {
        var candidate = node.getBoundingClientRect();
        if (candidate.top < bounds.top + margin || candidate.bottom > bounds.bottom - margin) return;
        var score = Math.abs(candidate.top + candidate.height / 2 - rect.top - rect.height / 2) + Math.abs(candidate.left - rect.left) * 2;
        if (score < distance) { nearest = node; distance = score; }
      });
      if (nearest) focusNode(nearest);
    }, 32);
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-page]'), function (node) { node.onclick = function () { navigate(this.getAttribute('data-page')); }; });
  function bytes(value) { var n = Number(value) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? (n / 1024).toFixed(0) + ' KB' : Math.round(n) + ' B'; }
  function transferState(value) { return { checking: '正在校验', downloading: '正在加载', paused: '已暂停', seeding: '可播放', error: '加载失败' }[value] || value; }
  function start() {
    fit();
    request('/api/settings', 'GET', null, function (error, settings) {
      if (error) { window.FlickStartup.fail('设置读取失败，请重试'); return; }
      state.preferences = settings.preferences; state.keyConfigured = settings.keyConfigured;
      request('/api/capabilities', 'GET', null, function (error, caps) {
        if (error) { window.FlickStartup.fail('服务尚未就绪，请重试'); return; }
        state.capabilities = caps;
        loadLibrary(function (error) {
          if (error) { window.FlickStartup.fail('媒体库读取失败，请重试'); return; }
          document.getElementById('app').hidden = false; renderPage(); focus('nav-movies'); refreshTransfers();
          (window.requestAnimationFrame || window.setTimeout)(function () { window.FlickStartup.ready(); });
        });
      });
    });
  }
  window.addEventListener('resize', fit); window.addEventListener('pageshow', fit);
  window.setInterval(function () { if (state.page === 'transfers' || (player.item && player.item.torrentId)) refreshTransfers(); }, 3000);
  start();
}());

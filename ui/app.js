(function () {
  'use strict';

  var state = {
    page: 'continue',
    library: [],
    transfers: [],
    focused: 'nav-continue',
    previousFocus: null,
    loading: true
  };
  var stage = document.getElementById('stage');
  var startup = document.getElementById('startup');
  var app = document.getElementById('app');
  var content = document.getElementById('page-content');
  var playerLayer = document.getElementById('player-layer');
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
    content.innerHTML = '<div class="section-heading"><h2>Torrent 任务</h2><span>本地传输</span></div><div class="transfer-list">' +
      state.transfers.map(function (item) {
        var percent = Math.round((Number(item.progress) || 0) * 100);
        return '<div class="transfer-row focusable" tabindex="0" data-focus="transfer-' + escapeHTML(item.id) + '">' +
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
  }

  function openPlayer(id) {
    var item = state.library.filter(function (entry) { return entry.id === id; })[0];
    if (!item) return;
    state.previousFocus = state.focused;
    playerLayer.innerHTML = '<div class="player-panel"><div class="player-surface"><div><strong>' + escapeHTML(item.title) + '</strong><span>libmpv Android 播放适配层已预留</span></div></div><div class="player-actions"><span class="card-meta">播放状态：准备中 · 本地媒体模式</span><button class="player-button focusable" data-focus="player-close">返回媒体库</button></div></div>';
    playerLayer.hidden = false;
    var close = playerLayer.querySelector('[data-focus="player-close"]');
    close.addEventListener('click', closePlayer);
    focusById('player-close');
  }

  function closePlayer() {
    playerLayer.hidden = true;
    playerLayer.innerHTML = '';
    focusById(state.previousFocus || 'nav-continue');
  }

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
      if (direction === 'right') return focusById(state.page === 'continue' ? 'card-' + (state.library[0] || {}).id : 'card-' + (state.library[0] || {}).id);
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
        startup.hidden = true;
        app.hidden = false;
        renderPage();
      });
    });
  }

  window.addEventListener('resize', fitCanvas);
  window.addEventListener('pageshow', fitCanvas);
  start();
}());

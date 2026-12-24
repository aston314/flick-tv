/* Platform metadata and browsing share the catalog frame and request lifecycle. */
(function () {
  'use strict';
  var Catalog = window.FlickCatalog;
  function categories(kind) {
    return kind === 'tv' ? [['popular','热门'],['latest','最新'],['today','今日播放'],['week','本周播放'],['month','本月新剧'],['ongoing','连载中'],['documentary','纪录片'],['animation','动漫']] : [['popular','热门'],['latest','最新'],['documentary','纪录片'],['animation','动画']];
  }
  function backMarkup() {
    return '<span class="button-content"><span class="source-filter-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M19 12H5m6-6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span>返回影片</span></span>';
  }
  Catalog.prototype.loadDetailPlatforms = function (retry) {
    var detail = this.detail, panel = this.root.querySelector('.catalog-platforms');
    if (!detail || !panel) return;
    if (detail.kind === 'tv') { if (!panel.innerHTML) this.paintDetailPlatforms(detail.platforms || []); return; }
    var state = this.moviePlatforms || (this.moviePlatforms = {items:[],loading:false,loaded:false,error:null});
    if (state.loading || state.loaded || (state.error && !retry)) return;
    var self = this, generation = this.generation;
    state.loading = true; state.error = null;
    if (retry) this.paintDetailPlatforms([]);
    this.pending.push(this.options.request('/api/catalog/movie/' + detail.tmdbId + '/platforms','GET',null,function (error,result) {
      if (!self.active || self.detail !== detail || self.generation !== generation || self.moviePlatforms !== state) return;
      state.loading = false;
      if (!error && (!result || !Array.isArray(result.items) || result.region !== 'US')) error = new Error('平台数据不完整');
      state.error = error;
      if (!error) { state.items = result.items; state.loaded = true; }
      self.paintDetailPlatforms(state.items);
    }));
  };
  Catalog.prototype.paintDetailPlatforms = function (items) {
    var panel = this.root.querySelector('.catalog-platforms'), detail = this.detail;
    if (!panel || !detail) return;
    var self = this, e = this.e.bind(this), movie = detail.kind === 'movie', state = this.moviePlatforms;
    var seen = {};
    items = items.filter(function (item) { if (!item || !(Number(item.id)>0) || !item.name || seen[item.id]) return false; seen[item.id] = true; return true; });
    var failed = movie && state && state.error;
    panel.hidden = !items.length && !failed;
    if (panel.hidden) { panel.innerHTML = ''; return; }
    panel.innerHTML = '<div class="catalog-platform-heading"><h3 id="catalog-platforms-title">流媒体平台</h3></div><div class="catalog-platform-row">' + items.map(function (item,index) {
      return '<button type="button" class="catalog-button catalog-platform-button focusable' + (item.logoUrl ? ' has-logo' : '') + '" data-focus="catalog-platform-' + index + '" data-platform-index="' + index + '" aria-label="浏览' + e(item.name) + '的' + (movie ? '电影' : '剧集') + '"><span class="catalog-platform-button-content">' + (item.logoUrl ? '<span class="catalog-platform-logo is-loading" aria-busy="true">' + window.FlickLoading.ring() + '<img loading="lazy" alt="" src="' + e(item.logoUrl) + '"' + (item.logoFallbackUrl ? ' data-logo-fallback="' + e(item.logoFallbackUrl) + '"' : '') + '></span>' : '') + '<span class="catalog-platform-name">' + e(item.name) + '</span></span></button>';
    }).join('') + '</div>' + (failed ? '<div class="catalog-platform-status"><span>流媒体平台暂时无法加载</span>' + this.button('catalog-platform-retry','重试') + '</div>' : '');
    Array.prototype.forEach.call(panel.querySelectorAll('[data-platform-index]'),function (node) {
      node.onclick = function () { self.openPlatform(items[Number(this.getAttribute('data-platform-index'))]); };
      var img = node.querySelector('img');
      if (img) {
        var logo = img.parentNode, spinner = logo.querySelector('.loading-spinner');
        function finish(failed) {
          var fallback = img.getAttribute('data-logo-fallback');
          img.removeAttribute('data-logo-fallback');
          if (failed && fallback) { img.src = fallback; return; }
          logo.classList.remove('is-loading'); logo.removeAttribute('aria-busy');
          if (spinner) spinner.hidden = true;
          if (failed) { img.hidden = true; logo.classList.add('image-missing'); node.classList.remove('has-logo'); }
        }
        img.onload = function () { finish(false); };
        img.onerror = function () { finish(true); };
        if (img.complete) finish(!img.naturalWidth);
      }
    });
    var retry = panel.querySelector('[data-focus="catalog-platform-retry"]');
    if (retry) retry.onclick = function () {
      // The retry control is removed while loading; retain a live focus target.
      self.options.focus(self.detailActionFocus); self.loadDetailPlatforms(true);
    };
  };
  Catalog.prototype.openPlatform = function (item) {
    if (!this.detail || !item || !this.saveFrame || !this.saveFrame()) return;
    var kind = this.detail.kind;
    this.cancel(); this.detail = null; this.person = null;
    this.platformBrowser = {id:item.id,name:item.name,kind:kind,category:'popular',items:[],page:0,loaded:false,loading:false,hasMore:false,calendar:this.calendarContext(),revision:0};
    this.detailMode(true); this.renderPlatformBrowser(); this.loadPlatformTitles(false);
  };
  Catalog.prototype.renderPlatformBrowser = function () {
    var self = this, p = this.platformBrowser, e = this.e.bind(this);
    if (!p) return;
    var columns = this.options.columns ? this.options.columns() : 5;
    this.root.scrollTop = 0;
    this.root.innerHTML = '<section class="catalog-platform-page' + (this.androidHost() ? ' android-detail' : '') + '">' + (!this.androidHost() ? '<div class="catalog-platform-toolbar">' + this.button('platform-back',backMarkup()) + '</div>' : '') + '<header class="catalog-platform-page-heading"><h2>' + e(p.name) + ' · ' + (p.kind === 'tv' ? '剧集' : '电影') + '</h2></header><div class="catalog-platform-tabs" role="group" aria-label="平台作品分类">' + categories(p.kind).map(function (choice) { return self.button('platform-category-' + choice[0],choice[1],'data-platform-category="' + choice[0] + '" aria-pressed="' + (choice[0] === p.category) + '"'); }).join('') + '</div><div class="catalog-platform-notice" role="status"></div><div class="card-grid catalog-grid platform-work-grid" data-focus-columns="' + columns + '"></div><div class="catalog-platform-footer" role="status"></div></section>';
    var back = this.root.querySelector('[data-focus="platform-back"]');
    if (back) back.onclick = function () { self.back(); };
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-platform-category]'),function (node) { node.onclick = function () { self.setPlatformCategory(this.getAttribute('data-platform-category')); }; });
    this.options.focus('platform-category-' + p.category);
  };
  Catalog.prototype.setPlatformCategory = function (category) {
    var p = this.platformBrowser;
    if (!p || p.category === category || !categories(p.kind).some(function (choice) { return choice[0] === category; })) return;
    this.cancel();
    p.revision += 1; p.category = category; p.calendar = this.calendarContext();
    p.items = []; p.page = 0; p.hasMore = false; p.loaded = false; p.error = null;
    this.root.querySelector('.platform-work-grid').innerHTML = '';
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-platform-category]'),function (node) { node.setAttribute('aria-pressed',String(node.getAttribute('data-platform-category') === category)); });
    this.options.focus('platform-category-' + category); this.loadPlatformTitles(false);
  };
  Catalog.prototype.loadPlatformTitles = function (append,retry) {
    var p = this.platformBrowser;
    if (!p || p.loading || (p.error && !retry) || (append && !p.hasMore)) return;
    var self = this, generation = this.generation, revision = p.revision, page = append ? p.page + 1 : 1, from = this.options.currentFocus(), actionFocus = from === 'platform-retry' || from === 'platform-more', firstNew = append ? p.items.length : 0;
    p.loading = true; p.error = null;
    if (actionFocus) this.options.focus('platform-category-' + p.category);
    var waiting = this.options.currentFocus();
    this.platformFooter();
    var path = '/api/catalog/platform/' + p.kind + '/' + p.id + '?category=' + encodeURIComponent(p.category) + '&page=' + page + '&date=' + encodeURIComponent(p.calendar.date) + (p.calendar.timezone ? '&timezone=' + encodeURIComponent(p.calendar.timezone) : '');
    this.pending.push(this.options.request(path,'GET',null,function (error,result) {
      if (!self.active || self.platformBrowser !== p || self.generation !== generation || p.revision !== revision) return;
      p.loading = false;
      if (!error && (!result || !Array.isArray(result.items) || Number(result.page) !== page)) error = new Error('平台作品数据不完整');
      if (error) {
        p.error = error; self.platformFooter();
        if ((p.pendingDown && self.options.currentFocus() === p.pendingDown.from) || (actionFocus && self.options.currentFocus() === waiting)) self.options.focus('platform-retry');
        p.pendingDown = null; return;
      }
      var seen = {};
      if (append) p.items.forEach(function (item) { seen[item.tmdbId] = true; });
      var items = result.items.filter(function (item) { if (item.kind !== p.kind || !(item.tmdbId>0) || seen[item.tmdbId]) return false; seen[item.tmdbId] = true; return true; });
      p.items = append ? p.items.concat(items) : items; p.page = page; p.hasMore = !!result.hasMore; p.loaded = true;
      self.appendPlatformTitles(items,append); self.platformFooter();
      var pending = p.pendingDown; p.pendingDown = null;
      var nodes = self.root.querySelector('.platform-work-grid').children, target;
      if (pending && self.options.currentFocus() === pending.from) target = nodes[Math.min(pending.index,nodes.length-1)];
      else if (actionFocus && self.options.currentFocus() === waiting) target = nodes[Math.min(firstNew,nodes.length-1)];
      if (target) self.options.focus(target.getAttribute('data-focus'));
    }));
  };
  Catalog.prototype.appendPlatformTitles = function (items,append) {
    var self = this, grid = this.root.querySelector('.platform-work-grid');
    var markup = items.map(function (item) { return self.cardMarkup(item,'platform-work-' + item.kind + '-' + item.tmdbId); }).join('');
    if (append) grid.insertAdjacentHTML('beforeend',markup); else grid.innerHTML = markup;
    Array.prototype.forEach.call(grid.querySelectorAll('[data-tmdb-id]'),function (node) { node.onclick = function () { self.openPlatformTitle(Number(this.getAttribute('data-tmdb-id'))); }; });
    this.imageFallbacks(grid);
  };
  Catalog.prototype.openPlatformTitle = function (id) {
    var p = this.platformBrowser;
    if (!p || !p.items.some(function (item) { return item.tmdbId === id; }) || !this.saveFrame()) return;
    this.kind = p.kind; this.open(id);
  };
  Catalog.prototype.platformFooter = function () {
    var p = this.platformBrowser, notice = this.root.querySelector('.catalog-platform-notice'), footer = this.root.querySelector('.catalog-platform-footer');
    if (!p || !notice || !footer) return;
    notice.innerHTML = ''; footer.innerHTML = '';
    var target = p.items.length ? footer : notice;
    if (p.error) target.innerHTML = '<div class="catalog-message"><strong>' + (p.items.length ? '更多作品加载失败' : '平台作品暂时无法加载') + '</strong><p>' + this.e(p.error.message) + '</p>' + this.button('platform-retry','重试') + '</div>';
    else if (p.loading) target.innerHTML = '<p class="menu-note"><span class="catalog-inline-spinner"></span>正在加载平台作品…</p>';
    else if (p.loaded && !p.items.length) notice.innerHTML = '<p class="menu-note">该分类暂无作品</p>';
    else if (p.hasMore) footer.innerHTML = this.button('platform-more','加载更多作品');
    else if (p.items.length) footer.innerHTML = '<span>已显示全部 ' + p.items.length + ' 部作品</span>';
    var self = this, retry = this.root.querySelector('[data-focus="platform-retry"]'), more = this.root.querySelector('[data-focus="platform-more"]');
    if (retry) retry.onclick = function () { self.loadPlatformTitles(p.items.length>0,true); };
    if (more) more.onclick = function () { self.loadPlatformTitles(true); };
  };
  Catalog.prototype.schedulePlatformMore = function () {
    var p = this.platformBrowser;
    if (p && !p.error && this.root.scrollHeight-this.root.scrollTop-this.root.clientHeight<260) this.loadPlatformTitles(true);
  };
  Catalog.prototype.platformOnFocus = function (node) {
    var p = this.platformBrowser, grid = this.root.querySelector('.platform-work-grid');
    if (!p || !grid || node.parentNode !== grid || p.error) return;
    var columns = Number(grid.getAttribute('data-focus-columns')) || 5;
    if (Array.prototype.indexOf.call(grid.children,node)>=Math.max(0,grid.children.length-columns)) this.loadPlatformTitles(true);
  };
  Catalog.prototype.movePlatformBrowser = function (current,direction) {
    var p = this.platformBrowser, self = this, id = current.getAttribute('data-focus'), grid = this.root.querySelector('.platform-work-grid'), selected = this.root.querySelector('[data-focus="platform-category-' + p.category + '"]');
    function focus(node) { if (node) self.options.focus(node.getAttribute('data-focus')); }
    if (id === 'platform-back') { if (direction === 'down') focus(selected); return true; }
    if (current.getAttribute('data-platform-category')) {
      var tabs = this.root.querySelectorAll('[data-platform-category]'), at = Array.prototype.indexOf.call(tabs,current);
      if (direction === 'left' || direction === 'right') focus(tabs[at+(direction==='left'?-1:1)]);
      else if (direction === 'up') focus(this.root.querySelector('[data-focus="platform-back"]'));
      else if (direction === 'down') focus(grid.children[0] || this.root.querySelector('[data-focus="platform-retry"]'));
      return true;
    }
    if (current.parentNode === grid) {
      var index = Array.prototype.indexOf.call(grid.children,current), columns = Number(grid.getAttribute('data-focus-columns')) || 5, to = window.FlickFocusModel.grid(index,grid.children.length,columns,direction);
      if (to>=0) focus(grid.children[to]);
      else if (direction === 'up') focus(selected);
      else if (direction === 'down') {
        if (p.error) this.options.focus('platform-retry');
        else if (p.hasMore) { p.pendingDown = {from:id,index:index+columns}; this.loadPlatformTitles(true); }
      }
      return true;
    }
    if (id === 'platform-retry' || id === 'platform-more') { if (direction === 'up') focus(grid.children[grid.children.length-1] || selected); return true; }
    return true;
  };
  Catalog.prototype.moveDetailPlatforms = function (current,direction,season,mode,action,below) {
    var panel = this.root.querySelector('.catalog-platforms');
    if (!panel || panel.hidden || !panel.contains(current)) return false;
    var nodes = panel.querySelectorAll('.focusable'), at = Array.prototype.indexOf.call(nodes,current), target;
    this.platformFocus = current.getAttribute('data-focus');
    if (direction === 'left' || direction === 'right') target = nodes[at+(direction==='left'?-1:1)];
    else if (direction === 'up') {
      var episodes = this.root.querySelectorAll('.catalog-episode-grid .focusable');
      target = this.root.querySelector('[data-focus="' + this.lastEpisodeFocus + '"]') || episodes[Math.max(0,episodes.length-2)] || season || mode || action;
    } else if (direction === 'down') target = below;
    if (target) { if (panel.contains(target)) this.platformFocus = target.getAttribute('data-focus'); this.options.focus(target.getAttribute('data-focus')); }
    return true;
  };
}());

/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
(function () {
  'use strict';
  var WatchMark=window.FlickPosterWatchMark || (typeof require==='function'?require('./poster-watch-mark.js'):null);
  var TV_PROVIDERS = [
    { id: 'home', label: flickText('首页') },
    { id: 'all', label: flickText('全部平台') },
    { id: 'netflix', label: 'Netflix' },
    { id: 'hbo', label: 'HBO' },
    { id: 'prime', label: 'Prime Video' },
    { id: 'apple', label: 'Apple TV+' },
    { id: 'paramount', label: 'Paramount+' },
    { id: 'disney', label: 'Disney+' },
    { id: 'tencent', label: flickText('腾讯视频') },
    { id: 'iqiyi', label: flickText('爱奇艺') },
    { id: 'youku', label: flickText('优酷') },
    { id: 'mango', label: flickText('芒果TV') },
    { id: 'bilibili', label: flickText('哔哩哔哩') }
  ];
  var CHINESE_TV_CATEGORIES = {
    tencent: [['today', flickText('今日播放')], ['week', flickText('本周播放')], ['animation', flickText('热门国漫')], ['exclusive', flickText('腾讯独播剧')], ['domestic_drama', flickText('国产热播剧')], ['period', flickText('古装剧')], ['modern_drama', flickText('现代都市剧')], ['variety', flickText('综艺节目')]],
    iqiyi: [['today', flickText('今日播放')], ['week', flickText('本周播放')], ['animation', flickText('热门国漫')], ['exclusive', flickText('爱奇艺独播')], ['mystery', flickText('悬疑推理剧')], ['romance', flickText('甜宠爱情')], ['youth', flickText('青春校园')], ['variety', flickText('爱奇艺综艺')]],
    youku: [['today', flickText('今日播放')], ['week', flickText('本周播放')], ['animation', flickText('热门国漫')], ['exclusive', flickText('优酷独播')], ['wuxia', flickText('武侠仙侠')], ['period', flickText('年代剧')], ['comedy', flickText('喜剧小品')], ['documentary', flickText('纪录片')]],
    mango: [['today', flickText('今日播放')], ['week', flickText('本周播放')], ['animation', flickText('热门国漫')], ['exclusive', flickText('芒果独播')], ['variety', flickText('湖南卫视综艺')], ['youth_romance', flickText('青春偶像剧')], ['reality', flickText('真人秀')], ['family', flickText('亲子节目')]],
    bilibili: [['today', flickText('今日播放')], ['week', flickText('本周播放')], ['animation', flickText('热门国漫')], ['bilibili_animation', flickText('B站独播动画')], ['chinese_animation', flickText('国创动画')], ['japanese_animation', flickText('日本动画')], ['new_anime', flickText('新番动画')], ['documentary', flickText('纪录片')], ['technology', flickText('科技数码')]]
  };
  var TV_HOME_SECTIONS = [
    ['trending_week',flickText('本周热门剧集')],
    ['zh_today',flickText('国产剧 今日播放')],['zh_week',flickText('国产剧 本周播放')],['zh_recent',flickText('国产剧')],
    ['en_today',flickText('欧美剧 今日播放')],['en_week',flickText('欧美剧 本周播放')],['en_recent',flickText('欧美剧')],
    ['ko_today',flickText('韩剧 今日播放')],['ko_week',flickText('韩剧 本周播放')],['ko_recent',flickText('韩剧')],
    ['ja_today',flickText('日剧 今日播放')],['ja_week',flickText('日剧 本周播放')],['ja_recent',flickText('日剧')],
    ['zh_anime_today',flickText('国漫 今日播放')],['zh_anime_week',flickText('国漫 本周播放')],['zh_anime',flickText('国漫')],
    ['ja_anime_today',flickText('日漫 今日播放')],['ja_anime_week',flickText('日漫 本周播放')],['ja_anime',flickText('日漫')],
    ['en_anime_today',flickText('欧美动漫 今日播放')],['en_anime_week',flickText('欧美动漫 本周播放')],['en_anime',flickText('欧美动漫')]
  ];
  ['netflix','apple','hbo','prime','paramount','disney','hulu','cbs','tencent','iqiyi','youku','mango','bilibili'].forEach(function (provider) {
    var labels = { netflix:'Netflix', apple:'Apple TV+', hbo:'HBO', prime:'Prime Video', paramount:'Paramount+', disney:'Disney+', hulu:'Hulu', cbs:'CBS', tencent:flickText('腾讯视频'), iqiyi:flickText('爱奇艺'), youku:flickText('优酷'), mango:flickText('芒果TV'), bilibili:flickText('哔哩哔哩') };
    TV_HOME_SECTIONS.push([provider + '_today', labels[provider] + flickText(' 今日播放')]);
    TV_HOME_SECTIONS.push([provider + '_week', labels[provider] + flickText(' 本周播放')]);
    TV_HOME_SECTIONS.push([provider + '_recent', labels[provider]]);
  });
  var TV_HOME_BATCH_SIZE = 6;
  var TV_HOME_ROW_LIMIT = 20;
  var TV_HOME_MORE_THRESHOLD = 20;
  function categoryOptions(kind, provider) {
    if (kind !== 'tv') return [['trending', flickText('今日热门')], ['new', flickText('正在上映')], ['popular', flickText('热门')], ['top_rated', flickText('高分')]];
    if (provider === 'all' || provider === 'home') return [['trending', flickText('本周热门')], ['popular', flickText('热门电视剧')], ['top_rated', flickText('高分剧集')], ['new', flickText('正在播出')]];
    if (provider === 'paramount') return [['original', flickText('原创剧集')]];
    if (provider === 'hbo') return [['popular', flickText('热门电视剧')], ['new', flickText('HBO/Max 新剧集')]];
    if (CHINESE_TV_CATEGORIES[provider]) return CHINESE_TV_CATEGORIES[provider];
    return [['popular', flickText('热门电视剧')], ['new', flickText('新上映剧集')]];
  }
  function dateKey(date) {
    function pad(value) { return value < 10 ? '0' + value : String(value); }
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate());
  }
  function calendarContext(now) {
    var zone='';
    try { if(typeof Intl!=='undefined' && Intl.DateTimeFormat)zone=Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (_) {}
    return {date:dateKey(now || new Date()),timezone:zone};
  }
  function calendarQuery(calendar) {
    return '&date='+encodeURIComponent(calendar.date)+(calendar.timezone?'&timezone='+encodeURIComponent(calendar.timezone):'');
  }
  function calendarKey(calendar) { return calendar.date+'|'+(calendar.timezone || ''); }
  function episodeAirDate(airDate) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(airDate || ''));
    if (!match) return '';
    var year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    var parsed = new Date(year, month - 1, day);
    return parsed.getFullYear() === year && parsed.getMonth() === month - 1 && parsed.getDate() === day ? match[0] : '';
  }
  function episodeUpcoming(airDate, now) {
    return episodeAirDate(airDate) > dateKey(now instanceof Date ? now : new Date());
  }
  function movieUpcoming(title, now) {
    return !!title && title.kind === 'movie' && (episodeUpcoming(title.date,now) || ['Planned','In Production','Post Production'].indexOf(title.status) >= 0);
  }
  function sourceFilterIcon(name) {
    var paths = {
      back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
      play: '<path d="m9 5 12 7-12 7z"/>',
      magnet: '<path d="M5 4v9a7 7 0 0 0 14 0V4h-5v9a2 2 0 0 1-4 0V4z"/><path d="M5 8h5m4 0h5"/>',
      season: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2m-8 3h2"/>',
      episode: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8 9h2m-2 5h2m4-5h3m-3 5h3"/>',
      quality: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15v-3m4 3V9m4 6V7m4 8v-5"/>',
      codec: '<rect x="7" y="7" width="10" height="10" rx="2"/><path d="M9 3v4m6-4v4M9 17v4m6-4v4M3 9h4m-4 6h4m10-6h4m-4 6h4"/>',
      release: '<path d="M20 13 13 20 4 11V4h7z"/><circle cx="8" cy="8" r="1"/>',
      provider: '<path d="m12 3 9 5-9 5-9-5zM3 12l9 5 9-5M3 16l9 5 9-5"/>',
      sort: '<path d="M8 5v14m0 0-4-4m4 4 4-4m4-10h4m-4 5h3m-3 5h2m-2 4h1"/>',
      reset: '<path d="M20 7v5h-5"/><path d="M19 12a7 7 0 1 1-2-5l3 5"/>',
      refresh: '<path d="M20 7v5h-5"/><path d="M20 12a8 8 0 1 1-2.35-5.65L20 9"/>',
      scan: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5"/><rect x="7" y="7" width="3" height="3"/><rect x="14" y="7" width="3" height="3"/><rect x="7" y="14" width="3" height="3"/><path d="M14 14h3v3h-3z"/>'
    };
    return '<span class="source-filter-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || paths.quality) + '</g></svg></span>';
  }
  function sourceFilterMarkup(name, label, escape) {
    return '<span class="button-content">' + sourceFilterIcon(name) + '<span class="source-filter-label">' + escape(label) + '</span></span>';
  }
  function episodeViewIcon(mode) {
    var paths = mode === 'latest'
      ? '<path d="m6 5 6 6 6-6M6 12l6 6 6-6"/>'
      : mode === 'compact'
      ? '<circle cx="5" cy="6" r="1"/><path d="M9 6h11M4 12h3m2 0h11M4 18h3m2 0h11"/>'
      : '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/>';
    return '<svg class="episode-view-icon" viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + paths + '</g></svg>';
  }
  function episodeStatusIcon(upcoming, airDateUnknown) {
    return '<span class="episode-play" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><circle class="episode-status-disc" cx="12" cy="12" r="10"/><circle class="episode-status-ring" cx="12" cy="12" r="10"/>' +
      (upcoming || airDateUnknown ? '<path class="episode-status-clock" d="M12 6.5V12l3.5 2"/>' : '<path class="episode-status-triangle" d="m10 7.5 6.5 4.5-6.5 4.5z"/>') + '</svg></span>';
  }
  function sourceAccent(quality) {
    var rank = window.FlickSourceModel.rank(quality);
    return rank >= 2000 ? '0' : rank >= 1000 ? '1' : rank >= 700 ? '2' : rank > 0 ? '3' : 'neutral';
  }
  function Catalog(root, options) {
    this.root = root; this.options = options; this.kind = 'movie'; this.active = false;
    this.states = {}; this.pending = []; this.generation = 0; this.seasonGeneration = 0; this.sourceGeneration = 0; this.detail = null;
    this.frames = []; this.person = null;
    this.loading = false; this.loadError = false; this.pendingDown = null;
    this.tvHome = { rows: {}, nextIndex: 0, loading: false, generation: 0, pendingDown: null, homeScroll: 0, homeFocus: '' };
    this.sourceLayer = options.sourceLayer; this.sourceOpen = false; this.sourceSuspended = false;
    var self = this;
    root.addEventListener('scroll', function () { self.scheduleMore(); });
    if (this.sourceLayer) this.sourceLayer.addEventListener('click', function (event) { if (event.target === self.sourceLayer) self.closeSources(); });
  }
  Catalog.isEpisodeUpcoming = episodeUpcoming;
  Catalog.isMovieUpcoming = movieUpcoming;
  Catalog.calendarContext = calendarContext;
  Catalog.prototype.calendarContext = function () { return calendarContext(); };
  Catalog.prototype.syncTVHomeCalendar = function () {
    var home=this.tvHome,calendar=this.calendarContext();
    if(home.calendar && calendarKey(home.calendar)!==calendarKey(calendar)){
      home.generation=(home.generation || 0)+1;
      Object.keys(home.rows || {}).forEach(function(id){var request=home.rows[id].request;if(request && request.abort)request.abort();});
      home.rows={};home.nextIndex=0;home.loading=false;home.pendingDown=null;home.homeScroll=0;home.homeFocus='';
      this.view.scroll=0;this.view.focus='catalog-provider-home';home.calendar=calendar;
    }
    if(!home.calendar)home.calendar=calendar;
  };
  Catalog.prototype.cancel = function () {
    this.cancelBackdropPrefetch(); this.detailPreview = null;
    if (this.cancelPersonRequests) this.cancelPersonRequests();
    if (this.platformBrowser) { this.platformBrowser.loading = false; this.platformBrowser.pendingDown = null; }
    this.cancelOnline();
    this.closeSources(false);
    this.generation += 1; this.seasonGeneration += 1; this.sourceGeneration += 1;
    this.seasonLoading = false;
    if (this.recommendations) { this.recommendations.loading = false; this.recommendations.pendingRight = null; }
    if (this.collection) this.collection.loading = false;
    this.pending.forEach(function (xhr) { if (xhr && xhr.abort) xhr.abort(); }); this.pending = [];
    this.loading = false; this.pendingDown = null;
  };
  Catalog.prototype.detailMode = function (enabled) {
    if (this.options.detailChanged) this.options.detailChanged(enabled);
    this.syncSearch();
  };
  Catalog.prototype.syncSearch = function () {
    var v = this.view, shown = !!(v && v.searchOpen), form = this.root.querySelector('.catalog-search');
    if (form) form.hidden = !shown;
    if (this.options.searchChanged) this.options.searchChanged(this.active && !this.detail && !this.person && !this.platformBrowser,shown,this.kind);
  };
  Catalog.prototype.finishSearchEditing = function () {
    if (this.options.finishEditing) this.options.finishEditing();
  };
  Catalog.prototype.toggleSearch = function () {
    if (!this.active || this.detail || this.person || this.platformBrowser) return;
    if (this.view.searchOpen) { this.closeSearch(); return; }
    this.view.searchOpen = true; this.syncSearch(); this.root.scrollTop = 0; this.options.focus('catalog-query');
  };
  Catalog.prototype.clearSearch = function (keepFocus) {
    var v = this.view, hadQuery = !!v.query;
    v.query = ''; v.searchDraft = '';
    var input = this.root.querySelector('.catalog-search input'); if (input) input.value = '';
    if (this.kind === 'tv' && v.mode === 'search') {
      v.mode='feed';v.items=[];v.page=0;v.hasMore=false;v.loaded=true;
      this.renderTVHome();if(keepFocus)this.options.focus('catalog-query');return;
    }
    this.updateSearchClear(); this.renderFilters();
    if (keepFocus) this.options.focus('catalog-query');
    if (hadQuery) this.load(false);
  };
  Catalog.prototype.closeSearch = function () {
    this.finishSearchEditing(); this.clearSearch(false); this.view.searchOpen = false; this.syncSearch(); this.root.scrollTop = 0; this.options.focus('catalog-search-toggle');
  };
  Catalog.prototype.updateSearchClear = function () {
    var clear = this.root.querySelector('[data-focus="catalog-search-clear"]');
    if (clear) clear.hidden = !this.view.searchDraft && !this.view.query;
  };
  Catalog.prototype.androidHost = function () {
    var host = window.FlickTVApp;
    if (!host) return false;
    return typeof host.getPlatform === 'function' ? host.getPlatform() === 'android' : typeof host.startupState === 'function';
  };
  Catalog.prototype.focusDetailBack = function () {
    if (!this.androidHost()) this.options.focus('catalog-back');
  };
  Catalog.prototype.focusDetailLoading = function (backID) {
    if (!this.androidHost()) { this.options.focus(backID); return; }
    var region = this.root.querySelector('.catalog-detail-state');
    if (region) { region.setAttribute('tabindex','-1'); region.focus(); }
  };
  Catalog.prototype.detailLoadingMarkup = function (label) {
    return '<div class="catalog-detail-state catalog-detail-loading" role="status" aria-live="polite"><div class="loading-spinner" aria-hidden="true"></div><p>' + this.e(label) + '</p></div>';
  };
  Catalog.prototype.finishDetailLoading = function () {
    var page = this.root.querySelector('.detail-loading-page');
    if (page && page.classList) page.classList.remove('detail-loading-page');
  };
  Catalog.prototype.unmount = function () { this.remember(); this.cancel(); this.finishSearchEditing(); this.active = false; this.detail = null; this.person = null; this.platformBrowser = null; this.frames = []; this.externalReturn = null; this.detailMode(false); };
  Catalog.prototype.remember = function () {
    if (this.active && !this.detail && !this.person && !this.platformBrowser && !(this.frames || []).length && this.view) {
      this.view.scroll = this.root.scrollTop; this.view.focus = this.options.currentFocus();
      if(this.kind==='tv'&&this.view.mode==='feed'){this.tvHome.homeScroll=this.root.scrollTop;this.tvHome.homeFocus=this.view.focus;}
    }
  };
  Catalog.prototype.mount = function (kind) {
    this.cancel(); this.kind = kind; this.active = true; this.detail = null; this.person = null; this.platformBrowser = null; this.frames = []; this.detailMode(false);
    this.view = this.states[kind] || (this.states[kind] = { items: [], page: 0, provider: kind === 'tv' ? 'home' : 'all', category: 'trending', query: '', hasMore: false, scroll: 0, focus: '', loaded: false });
    if (kind === 'tv' && !this.view.mode) { this.view.mode = 'feed'; this.view.provider = 'home'; }
    this.renderList();
    if (kind === 'tv' && this.view.mode === 'feed') { if (!this.tvHome.nextIndex) this.loadTVHomeBatch(); }
    else if (!this.view.loaded) this.load(false);
  };
  Catalog.prototype.e = function (text) { return this.options.escape(text); };
  Catalog.prototype.imageURL = function (source) {
    var prefs=this.options.preferences?this.options.preferences():{}, presentation=window.FlickMediaPresentation;
    return presentation?presentation.tmdbImageURL(source,prefs.tmdbConnection):source;
  };
  Catalog.prototype.button = function (id, label, attrs) {
    return '<button ' + ((attrs || '').indexOf('type=') >= 0 ? '' : 'type="button"') + ' class="catalog-button focusable" data-focus="' + id + '" ' + (attrs || '') + '>' + label + '</button>';
  };
  Catalog.prototype.renderList = function () {
    if (this.kind === 'tv' && this.view.mode === 'feed' && !this.view.query) { this.renderTVHome(); return; }
    var self = this, v = this.view, b = this.button.bind(this), noun = this.kind === 'movie' ? flickText('电影') : flickText('剧集');
    if (v.searchOpen == null) v.searchOpen = !!v.query;
    if (v.searchDraft == null) v.searchDraft = v.query || '';
    var sectionTitle = v.mode === 'section' ? v.sectionTitle : '';
    var sectionBackMarkup = v.mode === 'section' && !this.androidHost() ? b('catalog-tv-section-back', sourceFilterMarkup('back', flickText('返回首页'), this.e.bind(this))) : '';
    var sectionHeader = v.mode === 'section' ? '<div class="catalog-tv-section-heading">' + sectionBackMarkup + '<h2>' + this.e(sectionTitle || flickText('剧集')) + '</h2></div>' : '';
    var listClass=v.mode==='section'?' catalog-tv-section-list':v.mode==='filtered'?' catalog-tv-filter-results':'';
    this.root.innerHTML = '<section class="catalog-browser' + listClass + '">' + sectionHeader + '<form id="catalog-search-form" class="catalog-search" role="search"'+(v.searchOpen?'':' hidden')+'><span class="catalog-search-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg></span><input type="text" enterkeyhint="search" autocomplete="off" class="focusable" data-focus="catalog-query" aria-label="搜索' + noun + flickText('" placeholder="搜索') + noun + flickText('名称…" value="') + this.e(v.searchDraft) + flickText('"><button type="button" class="catalog-search-clear focusable" data-focus="catalog-search-clear" aria-label="清空搜索" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>') + b('catalog-search', flickText('搜索'), 'type="submit"') + (window.FlickDesktop === true ? '' : b('catalog-search-scan', sourceFilterMarkup('scan', flickText('扫码搜索'), this.e.bind(this)), flickText('aria-label="用手机扫码搜索"'))) + '</form>' +
      '<div class="catalog-toolbar"><div class="catalog-filter-panel"></div><span class="catalog-count" role="status"></span></div>' +
      '<div data-home-continue hidden></div><div class="catalog-notice" role="status"></div><div class="card-grid catalog-grid" data-focus-columns="' + (this.options.columns ? this.options.columns() : 5) + '"></div><div class="catalog-list-footer"></div></section>';
    var form = this.root.querySelector('.catalog-search');
    form.onsubmit = function (event) {
      event.preventDefault();
      self.submitSearch(form.querySelector('input').value);
    };
    form.querySelector('input').oninput = function () {
      v.searchDraft = this.value; self.updateSearchClear();
      if (!this.value && v.query) self.clearSearch(false);
    };
    form.querySelector('[data-focus="catalog-search-clear"]').onclick = function () { self.clearSearch(true); };
    var scan = form.querySelector('[data-focus="catalog-search-scan"]');
    if (scan) scan.onclick = function () { self.scanSearch(); };
    var sectionBack = this.root.querySelector('[data-focus="catalog-tv-section-back"]');
    if (sectionBack) sectionBack.onclick = function () { self.closeTVHomeSection(); };
    this.syncSearch(); this.updateSearchClear();
    this.renderFilters();
    this.appendCards(v.items, false); this.listFooter(); this.root.scrollTop = v.scroll;
  };
  Catalog.prototype.renderTVHome = function () {
    this.syncTVHomeCalendar();
    var self=this,v=this.view,b=this.button.bind(this);
    v.provider='home';
    if(v.searchOpen==null)v.searchOpen=!!v.query;
    if(v.searchDraft==null)v.searchDraft=v.query||'';
    this.root.innerHTML='<section class="catalog-browser catalog-tv-home"><form id="catalog-search-form" class="catalog-search" role="search"'+(v.searchOpen?'':' hidden')+flickText('><span class="catalog-search-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/></svg></span><input type="text" enterkeyhint="search" autocomplete="off" class="focusable" data-focus="catalog-query" aria-label="搜索电视剧" placeholder="搜索电视剧名称…" value="')+this.e(v.searchDraft)+flickText('"><button type="button" class="catalog-search-clear focusable" data-focus="catalog-search-clear" aria-label="清空搜索" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>')+b('catalog-search',flickText('搜索'),'type="submit"')+(window.FlickDesktop === true ? '' : b('catalog-search-scan',sourceFilterMarkup('scan',flickText('扫码搜索'),this.e.bind(this)),flickText('aria-label="用手机扫码搜索"')))+'</form><div class="catalog-toolbar"><div class="catalog-filter-panel"></div></div><div data-home-continue hidden></div><div class="catalog-tv-home-notice" role="status"></div><div class="catalog-tv-home-rows"></div><div class="catalog-tv-home-footer"></div></section>';
    var form=this.root.querySelector('.catalog-search');
    form.onsubmit=function(event){event.preventDefault();self.submitSearch(form.querySelector('input').value);};
    form.querySelector('input').oninput=function(){v.searchDraft=this.value;self.updateSearchClear();if(!this.value&&v.query)self.clearSearch(false);};
    form.querySelector('[data-focus="catalog-search-clear"]').onclick=function(){self.clearSearch(true);};
    var scan = form.querySelector('[data-focus="catalog-search-scan"]');
    if (scan) scan.onclick = function () { self.scanSearch(); };
    this.syncSearch();this.updateSearchClear();this.renderFilters();
    this.root.scrollTop=this.tvHome.homeScroll||0;
    var loaded=TV_HOME_SECTIONS.slice(0,this.tvHome.nextIndex);
    loaded.forEach(function(section){self.appendTVHomeRow(section,self.tvHome.rows[section[0]]||{loading:true,items:[]});});
    this.refreshTVHomeRows();
    this.scheduleMore();
  };
  Catalog.prototype.renderContinueRow = function () {
    if(!this.options || !this.options.continueItems || !this.active || this.detail || this.person || this.platformBrowser)return;
    var host=this.root.querySelector('[data-home-continue]');if(!host)return;
    var v=this.view,home=!v.query && (this.kind==='movie'?v.category==='trending':v.mode==='feed'&&v.provider==='home');
    var all=home?this.options.continueItems(this.kind):[],records=all.slice(0,TV_HOME_MORE_THRESHOLD),self=this, e=this.e.bind(this);
    var previous=host.querySelector('.tv-home-rail'),oldScroll=previous?previous.scrollLeft:0;
    var active=host.contains(document.activeElement)?document.activeElement.getAttribute('data-focus'):'';
    var models=window.FlickLibraryModel,presentation=window.FlickMediaPresentation;
    var cards=records.map(function(item){
      var identity=models.identity(item),ctx=item.subtitleContext||{},key='home-resume-'+identity.key;
      var title=presentation.title(item),image=ctx.posterUrl||presentation.portraitPoster(item),episode=presentation.episodeInfo(item);
      var rate=Number(item.progress);if(!isFinite(rate))rate=item.duration>0?item.position/item.duration:0;
      var progress=Math.max(0,Math.min(100,Math.round(rate*100)));
      var meta=episode?episode.badge:(ctx.year||item.year||flickText('电影')),note=meta+' · '+progress+'%';
      return '<button type="button" class="media-card catalog-card home-continue-card focusable" data-focus="'+e(key)+'" data-home-resume="'+e(identity.key)+'" aria-label="'+e(title+'，'+note)+'"><div class="catalog-poster">'+(image?'<img loading="lazy" alt="" src="'+e(self.imageURL(image))+'">':'<span class="catalog-poster-placeholder" aria-hidden="true">✦</span>')+'</div><div class="card-body"><div class="card-title">'+e(title)+'</div><div class="card-meta">'+e(note)+'</div><div class="progress-track"><span class="progress-value" style="width:'+progress+'%"></span></div></div></button>';
    }).join('');
    var markup=records.length?flickText('<section class="catalog-tv-home-section home-continue-section" aria-labelledby="home-continue-title"><header><h2 id="home-continue-title">继续观看</h2></header><div class="catalog-tv-home-content"><div class="tv-home-rail home-continue-rail">')+cards+(all.length>TV_HOME_MORE_THRESHOLD?this.moreCardMarkup('home-continue',flickText('继续观看'),'data-home-continue-more'):'')+'</div></div></section>'+(this.kind==='movie'?flickText('<div class="home-continue-divider catalog-tv-section-heading"><h2>今日热门</h2></div>'):''):'';
    host._continueRecords=records;
    if(host._continueMarkup===markup)return;
    host._continueMarkup=markup;host.hidden=!records.length;host.innerHTML=markup;
    if(records.length){
      var buttons=host.querySelectorAll('[data-home-resume]');
      Array.prototype.forEach.call(buttons,function(button,index){button.onclick=function(){self.options.openContinue(host._continueRecords[index],button);};});
      var more=host.querySelector('[data-home-continue-more]');if(more)more.onclick=function(){self.options.moreContinue(self.kind);};
      self.imageFallbacks(host);
      host.querySelector('.tv-home-rail').scrollLeft=oldScroll;
    }
    if(active&&!self.options.focus(active)){
      var next=host.querySelector('.focusable')||self.root.querySelector('.catalog-filter-row [aria-pressed="true"]');
      if(next)self.options.focus(next.getAttribute('data-focus'));else self.options.sidebar();
    }
  };
  Catalog.prototype.moreCardMarkup = function (id,label,attrs) {
    return '<button type="button" class="catalog-tv-more-card focusable" data-focus="tv-home-more-'+id+'" '+attrs+flickText(' aria-label="更多：')+this.e(label)+flickText('"><div class="catalog-poster catalog-tv-more-poster"><span>更多</span></div></button>');
  };
  Catalog.prototype.appendTVHomeRow = function (section,row) {
    if(row&&row.loaded&&!row.error&&!(row.items||[]).length)return;
    var rows=this.root.querySelector('.catalog-tv-home-rows');if(!rows)return;
    var id=section[0];
    rows.insertAdjacentHTML('beforeend','<section class="catalog-tv-home-section" data-tv-home-section="'+id+'" aria-labelledby="tv-home-title-'+id+'"><header><h2 id="tv-home-title-'+id+'">'+this.e(section[1])+'</h2></header><div class="catalog-tv-home-content"></div></section>');
    this.paintTVHomeRow(section,row);
  };
  Catalog.prototype.paintTVHomeRow = function (section,row) {
    var self=this,id=section[0],node=this.root.querySelector('[data-tv-home-section="'+id+'"]');if(!node)return;
    var content=node.querySelector('.catalog-tv-home-content');
    var moreCard=this.moreCardMarkup(id,section[1],'data-tv-home-more="'+id+'"');
    if(row.error){content.innerHTML='<div class="catalog-tv-row-message"><span>'+this.e(row.error)+'</span>'+this.button('tv-home-retry-'+id,flickText('重试'))+'</div>';var retry=content.querySelector('[data-focus="tv-home-retry-'+id+'"]');retry.onclick=function(){self.fetchTVHomeRow(section);};return;}
    if(row.loading&&!row.loaded){content.innerHTML=flickText('<p class="catalog-tv-row-message"><span class="catalog-inline-spinner" aria-hidden="true"></span>正在加载…</p>');return;}
    if(row.loaded&&!row.items.length){if(node.parentNode)node.parentNode.removeChild(node);else node.hidden=true;return;}
    var cards=(row.items||[]).slice(0,TV_HOME_ROW_LIMIT).map(function(item){return self.cardMarkup(item,'tv-home-'+id+'-'+item.tmdbId);}).join('');
    if((row.items||[]).length>TV_HOME_MORE_THRESHOLD || Number(row.total)>TV_HOME_MORE_THRESHOLD || (row.items||[]).length>=TV_HOME_MORE_THRESHOLD&&row.hasMore)cards+=moreCard;
    content.innerHTML='<div class="catalog-grid tv-home-rail" data-focus-columns="1">'+cards+'</div>';
    Array.prototype.forEach.call(content.querySelectorAll('[data-tmdb-id]'),function(button){button.onclick=function(){self.open(Number(this.getAttribute('data-tmdb-id')), '', this);};});
    var more=content.querySelector('[data-tv-home-more]');if(more)more.onclick=function(){self.openTVHomeSection(id);};
    this.imageFallbacks(content);
  };
  Catalog.prototype.refreshTVHomeRows = function () {
    var self=this;
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-tv-home-section]'),function(node){var id=node.getAttribute('data-tv-home-section'),section=TV_HOME_SECTIONS.filter(function(item){return item[0]===id;})[0];if(section)self.paintTVHomeRow(section,self.tvHome.rows[id]||{loading:true,items:[]});});
  };
  Catalog.prototype.fetchTVHomeRow = function (section, done) {
    var self=this,home=this.tvHome,id=section[0],row=home.rows[id]||(home.rows[id]={items:[]}),revision=(row.revision||0)+1,generation=home.generation || 0;
    var calendar=home.calendar || (home.calendar=this.calendarContext());
    row.revision=revision;row.loading=true;row.error='';
    if(this.active&&this.kind==='tv'&&this.view.mode==='feed')this.paintTVHomeRow(section,row);
    row.request=this.options.request('/api/catalog/tv?section='+encodeURIComponent(id)+'&page=1'+calendarQuery(calendar),'GET',null,function(error,result){
      if(row.revision!==revision || self.tvHome!==home || (home.generation || 0)!==generation)return;
      row.request=null;
      row.loading=false;row.loaded=!error;row.error=error&&flickText(error.message)||'';row.items=!error&&result&&result.items||[];row.fixture=!!(result&&result.fixture);row.total=!error&&result?Number(result.total)||0:0;row.hasMore=!!(!error&&result&&result.hasMore);
      if(self.active&&self.kind==='tv'&&self.view.mode==='feed')self.paintTVHomeRow(section,row);
      if(done)done();
    });
    // Keep section requests independent from detail/list requests. A detail
    // round-trip may finish in the background and populate this cached rail.
  };
  Catalog.prototype.loadTVHomeBatch = function () {
    var home=this.tvHome;if(home.loading||home.nextIndex>=TV_HOME_SECTIONS.length)return;
    var start=home.nextIndex,sections=TV_HOME_SECTIONS.slice(start,start+TV_HOME_BATCH_SIZE),self=this;home.nextIndex+=sections.length;home.loading=true;
    var pending=0;
    sections.forEach(function(section){
      var row=home.rows[section[0]];
      if(!row)row=home.rows[section[0]]={items:[],loading:false,loaded:false};
      self.appendTVHomeRow(section,row);
      if(row.loaded||row.loading)return;
      pending+=1;
    });
    if(!pending){home.loading=false;if(this.options.sidebarEntryReady)this.options.sidebarEntryReady();this.scheduleMore();return;}
    var completed=0;
    sections.forEach(function(section){
      var row=home.rows[section[0]];if(row.loaded||row.loading)return;
      self.fetchTVHomeRow(section,function(){completed+=1;if(completed>=pending){home.loading=false;self.finishTVHomeBatch(start,sections);}});
    });
  };
  Catalog.prototype.finishTVHomeBatch = function (start,sections) {
    var pending=this.tvHome.pendingDown;
    if(pending&&this.options.currentFocus()===pending.from&&sections.length){
      var target=null;
      for(var i=0;i<sections.length&&!target;i++){
        var section=this.root.querySelector('[data-tv-home-section="'+sections[i][0]+'"]');
        if(!section)continue;
        var row=section.querySelector('.tv-home-rail');
        if(row&&row.children.length)target=row.children[Math.min(pending.index,row.children.length-1)];
        else target=section.querySelector('.focusable');
      }
      if(target){this.tvHome.pendingDown=null;this.options.focus(target.getAttribute('data-focus'));}
      else if(this.tvHome.nextIndex<TV_HOME_SECTIONS.length){this.loadTVHomeBatch();return;}
      else this.tvHome.pendingDown=null;
    }
    if(this.options.sidebarEntryReady)this.options.sidebarEntryReady();
    this.scheduleMore();
  };
  Catalog.prototype.openTVHomeSection = function (id) {
    var section=TV_HOME_SECTIONS.filter(function(item){return item[0]===id;})[0];if(!section)return;
    this.tvHome.homeScroll=this.root.scrollTop;this.tvHome.homeFocus=this.options.currentFocus();this.cancel();
    this.view.calendar=this.tvHome.calendar || this.calendarContext();
    this.view.mode='section';this.view.section=id;this.view.sectionTitle=section[1];this.view.items=[];this.view.page=0;this.view.total=0;this.view.hasMore=false;this.view.loaded=false;this.view.query='';this.view.searchDraft='';this.view.searchOpen=false;this.view.scroll=0;
    this.renderList();this.load(false,true);
  };
  Catalog.prototype.closeTVHomeSection = function () {
    if(!this.view||['section','filtered'].indexOf(this.view.mode)<0)return false;
    this.cancel();this.view.mode='feed';this.view.section='';this.view.items=[];this.view.page=0;this.view.hasMore=false;this.view.loaded=true;this.view.query='';this.view.searchOpen=false;this.view.provider='home';this.view.category='trending';
    this.renderList();this.root.scrollTop=this.tvHome.homeScroll||0;
    var focus=this.tvHome.homeFocus;if(focus&&this.root.querySelector('[data-focus="'+focus+'"]'))this.options.focus(focus);else{var first=this.root.querySelector('.tv-home-rail .focusable');this.options.focus(first?first.getAttribute('data-focus'):'catalog-provider-home');}
    return true;
  };
  Catalog.prototype.enterTVFilteredMode = function () {
    if(this.kind!=='tv'||['feed','section'].indexOf(this.view.mode)<0)return;
    if(this.view.mode==='feed'){this.tvHome.homeScroll=this.root.scrollTop;this.tvHome.homeFocus=this.options.currentFocus();}
    this.view.mode='filtered';this.view.items=[];this.view.page=0;this.view.total=0;this.view.hasMore=false;this.view.loaded=false;this.view.scroll=0;
    this.renderList();
  };
  Catalog.prototype.submitSearch = function (value) {
    var input = this.root.querySelector('.catalog-search input');
    var wasTVHome=this.kind==='tv'&&this.view.mode==='feed';
    input.value = String(value || '');
    this.view.query = input.value.trim(); this.view.searchDraft = input.value;
    if(wasTVHome){this.tvHome.homeScroll=this.root.scrollTop;this.tvHome.homeFocus=this.options.currentFocus();this.view.mode='search';this.view.items=[];this.view.page=0;this.view.hasMore=false;this.view.loaded=true;this.renderList();input=this.root.querySelector('.catalog-search input');input.value=this.view.searchDraft;}
    this.finishSearchEditing(); this.options.focus(wasTVHome?'catalog-query':'catalog-search'); this.updateSearchClear();
    this.renderFilters(); this.load(false, true);
  };
  Catalog.prototype.scanSearch = function () {
    if (window.FlickDesktop === true || !this.active || this.detail || this.person || !this.view.searchOpen || !this.options.phoneInput) return;
    var self = this, view = this.view, kind = this.kind, generation = this.generation;
    this.finishSearchEditing();
    this.options.phoneInput(kind, 'catalog-search-scan', function (value) {
      if (!self.active || self.detail || self.person || self.view !== view || self.kind !== kind || self.generation !== generation) return;
      self.submitSearch(value);
    });
  };
  Catalog.prototype.refreshProviderRail = function (revealSelection) {
    var row = this.root.querySelector('.catalog-provider-row');
    if (!row) return;
    var rail = row.querySelector('.catalog-provider-rail');
    if (!rail) return;
    var max = Math.max(0, rail.scrollWidth - rail.clientWidth);
    // Async result counts (or sidebar size changes) can shrink the rail.
    // Keep the keyboard focus, or the selected provider, within its ring-safe bounds.
    if (revealSelection && rail.querySelector) {
      var target = rail.querySelector('.is-focused') || rail.querySelector('[aria-pressed="true"]');
      if (target === rail.firstElementChild) rail.scrollLeft = 0;
      else if (target === rail.lastElementChild) rail.scrollLeft = max;
      else if (target) {
        var view = rail.getBoundingClientRect(), item = target.getBoundingClientRect();
        var scale = view.width / rail.offsetWidth || 1, safe = 8 * scale;
        // The leading arrow no longer reserves blank layout space at scroll start.
        // Once scrolled, leave its actual width plus focus-ring clearance.
        var before = row.querySelector('.catalog-provider-before');
        var leftSafe = safe + (rail.scrollLeft > 1 && before ? (before.offsetWidth || 0) * scale : 0);
        if (item.left < view.left + leftSafe) rail.scrollLeft -= (view.left + leftSafe - item.left) / scale;
        else if (item.right > view.right - safe) rail.scrollLeft += (item.right - view.right + safe) / scale;
      }
      if (this.view) this.view.providerScroll = rail.scrollLeft;
    }
    row.classList.toggle('has-before', rail.scrollLeft > 1);
    row.classList.toggle('has-after', rail.scrollLeft < max - 1);
  };
  Catalog.prototype.renderFilters = function () {
    var self = this, v = this.view, panel = this.root.querySelector('.catalog-filter-panel');
    if (!panel) return;
    if (this.kind === 'tv' && v.mode === 'section') { panel.innerHTML = ''; return; }
    function row(name, label, choices, selected, attribute) {
      var provider = name === 'provider';
      var before = '<span class="catalog-provider-edge catalog-provider-before" aria-hidden="true"><svg viewBox="0 0 18 24"><path d="m11 6-6 6 6 6"/></svg></span>';
      var after = '<span class="catalog-provider-edge catalog-provider-after" aria-hidden="true"><svg viewBox="0 0 18 24"><path d="m7 6 6 6-6 6"/></svg></span>';
      return '<div class="catalog-filter-row' + (provider ? ' catalog-provider-row' : choices.length >= 8 ? ' catalog-dense-category-row' : '') + '" data-filter-row="' + name + '" role="group" aria-label="' + label + '">' + (provider ? before : '') + '<div class="catalog-filter-choices' + (provider ? ' catalog-provider-rail' : '') + '">' + choices.map(function (choice) {
        var value = choice.id || choice[0], text = choice.label || choice[1], key = attribute === 'provider' ? 'provider' : 'category';
        return self.button('catalog-' + key + '-' + value, text, 'data-' + key + '="' + value + '" aria-pressed="' + (!v.query && selected === value) + '"');
      }).join('') + '</div>' + (provider ? after : '') + '</div>';
    }
    var markup = '', isTVHome = this.kind === 'tv' && v.mode === 'feed' && v.provider === 'home';
    if (this.kind === 'tv') markup += row('provider', flickText('平台'), TV_PROVIDERS, v.provider || 'all', 'provider');
    if (!isTVHome) markup += row('category', this.kind === 'tv' ? flickText('分类') : flickText('类型'), categoryOptions(this.kind, v.provider || 'all'), v.category, 'category');
    panel.innerHTML = markup;
    this.renderContinueRow();
    var providerRail = panel.querySelector && panel.querySelector('.catalog-provider-rail');
    if (providerRail) {
      providerRail.scrollLeft = v.providerScroll || 0;
      providerRail.onscroll = function () {
        // Ignore callbacks from a detached rail after a filter/detail transition.
        if (self.view !== v || self.root.querySelector('.catalog-provider-rail') !== this) return;
        v.providerScroll = this.scrollLeft;
        self.refreshProviderRail();
      };
      this.refreshProviderRail();
    }
    Array.prototype.forEach.call(panel.querySelectorAll('[data-provider]'), function (button) {
      button.onclick = function () {
        v.query = '';
        v.searchDraft = ''; v.searchOpen = false;
        var selectedProvider=this.getAttribute('data-provider');
        if(selectedProvider==='home'){
          if(v.mode==='section'||v.mode==='filtered'){
            self.closeTVHomeSection();self.options.focus('catalog-provider-home');return;
          }
          v.provider='home';v.category='trending';v.items=[];v.page=0;v.hasMore=false;v.loaded=true;
          self.renderTVHome();self.options.focus('catalog-provider-home');return;
        }
        v.provider = selectedProvider;
        var providerCategories = categoryOptions(self.kind, v.provider);
        v.category = v.provider === 'all' ? 'trending' : v.provider === 'paramount' ? 'original' : providerCategories[0][0];
        self.root.querySelector('.catalog-search input').value = '';
        self.syncSearch(); self.updateSearchClear(); self.finishSearchEditing();
        if(self.kind==='tv'&&['feed','section'].indexOf(v.mode)>=0)self.enterTVFilteredMode();else self.renderFilters();
        self.options.focus('catalog-provider-' + v.provider);
        self.load(false);
      };
    });
    Array.prototype.forEach.call(panel.querySelectorAll('[data-category]'), function (button) {
      button.onclick = function () {
        v.query = '';
        v.searchDraft = ''; v.searchOpen = false;
        v.category = this.getAttribute('data-category');
        self.root.querySelector('.catalog-search input').value = '';
        self.syncSearch(); self.updateSearchClear(); self.finishSearchEditing();
        if(self.kind==='tv'&&['feed','section'].indexOf(v.mode)>=0)self.enterTVFilteredMode();else self.renderFilters();
        self.options.focus('catalog-category-' + v.category);
        self.load(false);
      };
    });
  };
  Catalog.prototype.appendCards = function (items, append) {
    var self = this, grid = this.root.querySelector('.catalog-grid'); if (!grid) return;
    var html = items.map(function (item) {
      return self.cardMarkup(item);
    }).join('');
    if (append) grid.insertAdjacentHTML('beforeend', html); else grid.innerHTML = html;
    Array.prototype.forEach.call(grid.querySelectorAll('[data-tmdb-id]'), function (button) { button.onclick = function () { self.open(Number(this.getAttribute('data-tmdb-id')), '', this); }; });
    this.imageFallbacks(grid);
  };
  Catalog.prototype.cardMarkup = function (item, focus, attrs, note) {
    var preview=smallBackdrop(item);
    var watchKey=WatchMark&&!movieUpcoming(item)&&!episodeUpcoming(item.date)&&!item.upcoming&&!/尚未(?:上映|播出)/.test(note||'')?WatchMark.key(item):'';
    var watchMark=watchKey?WatchMark.markup(watchKey,this.options&&this.options.hasWatched&&this.options.hasWatched(watchKey)):'';
    return '<button type="button" class="media-card catalog-card focusable" data-focus="' + this.e(focus || 'catalog-' + item.kind + '-' + item.tmdbId) + '" data-tmdb-id="' + item.tmdbId + '" ' + (preview?'data-backdrop-preview="'+this.e(this.imageURL(preview))+'" ':'') + (attrs || '') + ' aria-label="' + this.e(item.title + (item.year ? '，' + item.year : '') + (note ? '，' + note : '')) + '"><div class="catalog-poster">' + (item.posterUrl ? '<img loading="lazy" alt="" src="' + this.e(this.imageURL(item.posterUrl)) + '">' : '<span class="catalog-poster-placeholder" aria-hidden="true">✦</span>') + (item.score > 0 ? '<span class="catalog-rating">' + Number(item.score).toFixed(1) + '</span>' : '') + watchMark + '</div><div class="card-body"><div class="card-title">' + this.e(item.title) + '</div><div class="card-meta">' + this.e(item.year || flickText('待定')) + '</div>' + (note ? '<div class="catalog-card-note">' + this.e(note) + '</div>' : '') + (item.character ? flickText('<div class="person-credit-role">饰演 ') + this.e(item.character) + '</div>' : '') + '</div></button>';
  };
  Catalog.prototype.imageFallbacks = function (root) {
    Array.prototype.forEach.call(root.querySelectorAll('img'), function (img) {
      var poster = img.parentNode, desktopPoster = window.FlickDesktop === true && poster && poster.classList.contains('catalog-poster');
      img.onerror = function () {
        this.hidden = true;
        if (this.parentNode) {
          this.parentNode.classList.add('image-missing');
          if (desktopPoster) this.parentNode.classList.remove('image-pending');
        }
      };
      if (!desktopPoster) return;
      // Do not paint the WebKit empty-image frame before lazy images load.
      // Keeping the slot sized independently also keeps lazy-load geometry stable.
      img.onload = function () {
        if (!this.parentNode) return;
        this.hidden = false;
        this.parentNode.classList.remove('image-pending');
        this.parentNode.classList.remove('image-missing');
      };
      if (img.complete && img.naturalWidth > 0) img.onload();
      else if (img.complete && img.currentSrc) img.onerror();
      else poster.classList.add('image-pending');
    });
  };
  Catalog.prototype.listFooter = function () {
    var self = this, footer = this.root.querySelector('.catalog-list-footer'); if (!footer) return;
    footer.innerHTML = this.view.hasMore ? this.button('catalog-load-more', flickText('加载更多'), '') : this.view.items.length ? flickText('<span>已显示全部结果</span>') : '';
    var more = footer.querySelector('button'); if (more) more.onclick = function () { self.load(true, true); };
    var count = this.root.querySelector('.catalog-count'); if (count) count.textContent = this.view.items.length ? this.view.items.length + flickText(' 部') + (this.view.total ? ' / ' + this.view.total + flickText(' 部') : '') : '';
    if (this.kind === 'tv' && count) this.refreshProviderRail(true);
  };
  Catalog.prototype.scheduleMore = function () {
    var self = this; if (this.scrollScheduled) return;
    this.scrollScheduled = true;
    (window.requestAnimationFrame || function (fn) { window.setTimeout(fn, 16); })(function () {
      self.scrollScheduled = false;
      if (self.active && self.platformBrowser && self.schedulePlatformMore) { self.schedulePlatformMore(); return; }
      if (self.active && self.person && self.schedulePersonMore) { self.schedulePersonMore(); return; }
      if (self.active && self.detail) { self.refreshDetailBackdrop(); return; }
      if(self.active&&!self.detail&&!self.person&&self.kind==='tv'&&self.view&&self.view.mode==='feed'&&self.root.scrollHeight-self.root.scrollTop-self.root.clientHeight<300){self.loadTVHomeBatch();return;}
      if (self.active && !self.detail && self.view && self.view.hasMore && !self.loading && !self.loadError && self.root.scrollHeight - self.root.scrollTop - self.root.clientHeight < 260) self.load(true, false);
    });
  };
  Catalog.prototype.onFocus = function (node) {
    if(this.active&&!this.detail&&node.parentNode&&node.parentNode.classList&&node.parentNode.classList.contains('home-continue-rail'))this.revealPageHeader(node);
    if (this.active && !this.detail && !this.person && !this.platformBrowser) this.prefetchBackdrop(node);
    var rail = node.getAttribute('data-provider') && node.parentNode;
    if (this.active && this.view && rail && rail.classList && rail.classList.contains('catalog-provider-rail')) {
      // Focus reveal already ran, including keyboard and programmatic restoration.
      if (node === rail.firstElementChild) rail.scrollLeft = 0;
      else if (node === rail.lastElementChild) rail.scrollLeft = Math.max(0, rail.scrollWidth - rail.clientWidth);
      this.view.providerScroll = rail.scrollLeft;
      this.refreshProviderRail(true);
    }
    if (this.active && this.platformBrowser && this.platformOnFocus) { this.platformOnFocus(node); return; }
    if (this.active && this.person && this.personOnFocus) { this.personOnFocus(node); return; }
    if (this.active && this.detail) { this.revealDetailHeader(node); this.refreshDetailBackdrop(node); return; }
    if (!this.active || this.detail || !this.view || !this.view.hasMore || this.loading || this.loadError) return;
    var grid = this.root.querySelector('.catalog-grid'); if (!grid || node.parentNode !== grid) return;
    var index = Array.prototype.indexOf.call(grid.children, node);
    if (index >= Math.floor((grid.children.length - 1) / 5) * 5) this.load(true, false);
  };
  Catalog.prototype.refreshDetailBackdrop = function (node) {
    if (!this.active || !this.detail || this.person || this.platformBrowser) return;
    var page = this.root.querySelector('.catalog-detail');
    if (!page || !page.querySelector || (node && !page.contains(node))) return;
    var backdrop = page.querySelector('.catalog-backdrop'), hero = page.querySelector('.catalog-detail-hero'), sections = page.querySelector('.catalog-detail-sections');
    if (!backdrop || !hero || !sections) return;
    var scroll = this.root.scrollTop || 0;
    // On D-pad entry into lower content, dim immediately even if the first
    // episode/actor is already visible. Mouse-wheel return to scroll start
    // restores the bright hero without moving the user's actual focus.
    var lower = node ? sections.contains(node) : sections.contains(page.querySelector('.is-focused'));
    var previous = this.detailBackdropLastScroll || 0;
    this.detailBackdropLastScroll = scroll;
    // A queued layout/restore scroll event at the already-visible top must
    // not undo a lower-content focus. A genuine return from a scrolled
    // position to zero still restores the bright art without moving focus.
    if (!node && lower && scroll <= 1) lower = previous <= 1 && backdrop.classList.contains('is-subdued');
    var subdued = !!lower || scroll > Math.max(48,hero.offsetHeight * .30);
    if (backdrop.classList.contains('is-subdued') !== subdued) backdrop.classList.toggle('is-subdued',subdued);
  };
  // The list already carries the small landscape URL. Never fetch metadata or
  // the high-resolution background while merely moving the remote focus.
  function smallBackdrop(title) {
    var source=title.backdropUrl||title.backdropThumbnailUrl||'', tmdb=/^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:w\d+|original)(\/)/i;
    return title.backdropPreviewUrl||(tmdb.test(source)?source.replace(tmdb,'$1w200$2'):'');
  }
  function canSoftenBackdrop() {
    var nav=window.navigator||{},android=/Android\s+(\d+)/i.exec(nav.userAgent||'');
    return (!android||Number(android[1])>=10)&&!(nav.deviceMemory&&nav.deviceMemory<2);
  }
  Catalog.prototype.cancelBackdropPrefetch = function (keep) {
    if(this.backdropPrefetchTimer!=null){window.clearTimeout(this.backdropPrefetchTimer);this.backdropPrefetchTimer=null;}
    var img=this.backdropPrefetchImage;
    if(img&&img!==keep&&!img.complete)img.removeAttribute('src');
    this.backdropPrefetchImage=null;this.backdropPrefetchURL='';this.backdropPrefetchNode=null;
  };
  Catalog.prototype.prefetchBackdrop = function (node) {
    var url=node&&node.classList&&node.classList.contains('catalog-card')&&node.getAttribute('data-backdrop-preview');
    if(!url||!this.root.contains||!this.root.contains(node)||typeof window.Image!=='function'){this.cancelBackdropPrefetch();return;}
    if(this.backdropPrefetchNode===node&&this.backdropPrefetchURL===url)return;
    this.cancelBackdropPrefetch();this.backdropPrefetchNode=node;this.backdropPrefetchURL=url;
    var self=this;
    this.backdropPrefetchTimer=window.setTimeout(function(){
      self.backdropPrefetchTimer=null;
      if(!self.active||self.detail||!self.root.contains(node)||self.backdropPrefetchNode!==node||!node.classList.contains('is-focused'))return;
      var img=new window.Image();img.decoding='async';img.setAttribute('fetchpriority','low');img.src=url;self.backdropPrefetchImage=img;
    },160);
  };
  Catalog.prototype.takeBackdropPreview = function (card,id) {
    if(!card||Number(card.getAttribute('data-tmdb-id'))!==Number(id))return null;
    var url=card.getAttribute('data-backdrop-preview');if(!url||typeof window.Image!=='function')return null;
    var image=this.backdropPrefetchURL===url&&this.backdropPrefetchNode===card?this.backdropPrefetchImage:null;
    if(image&&image.complete&&!image.naturalWidth)image=null;
    this.cancelBackdropPrefetch(image);
    if(!image){image=new window.Image();image.decoding='async';image.src=url;}
    image.className='catalog-backdrop-preview';image.alt='';image.setAttribute('fetchpriority','high');
    return {url:url,image:image};
  };
  Catalog.prototype.showLoadingBackdrop = function () {
    var preview=this.detailPreview, body=this.root.querySelector('.catalog-detail-body');
    if(!preview||!body||!body.insertAdjacentHTML)return;
    body.insertAdjacentHTML('afterbegin','<div class="catalog-backdrop'+(canSoftenBackdrop()?' can-soften':'')+'" aria-hidden="true"></div>');
    var backdrop=body.querySelector('.catalog-backdrop'),img=preview.image;
    backdrop.appendChild(img);
    function ready(){if(img.naturalWidth>0)backdrop.classList.add('is-preview-ready');}
    img.onload=ready;img.onerror=null;if(img.complete)ready();
  };
  Catalog.prototype.backdropMarkup = function (title,reusePreviewURL) {
    var capable = canSoftenBackdrop();
    var tmdb = /^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:w\d+|original)(\/)/i;
    var source=title.backdropUrl||title.backdropThumbnailUrl||'', known=tmdb.test(source);
    var full=title.backdropUrl||(known?source.replace(tmdb,'$1w1280$2'):source);
    var medium=title.backdropThumbnailUrl||(known?source.replace(tmdb,'$1w780$2'):'');
    var small=smallBackdrop(title);
    var url=capable?full||medium:medium||full;
    var alternate=capable?medium:'';
    var preview=!!(url&&small&&small!==url),e=this.e.bind(this);
    // Same landscape composition at both sizes. Only queue the final image
    // after the small preview is ready, or after a short bounded head start.
    // Old/low-memory hardware caps the final decode at w780 when available.
    return '<div class="catalog-backdrop'+(capable?' can-soften':'')+'" aria-hidden="true">'+
      (url?'<img class="catalog-backdrop-main" decoding="async" fetchpriority="high" alt="" '+(preview?'data-src':'src')+'="'+e(this.imageURL(url))+'"'+(alternate&&alternate!==url?' data-fallback="'+e(this.imageURL(alternate))+'"':'')+'>':'')+
      (preview?'<img class="catalog-backdrop-preview" decoding="async" fetchpriority="high" alt=""'+(reusePreviewURL===this.imageURL(small)?'':' src="'+e(this.imageURL(small))+'"')+'>':'')+'</div>';
  };
  Catalog.prototype.bindDetailBackdrop = function () {
    var self=this,backdrop=this.root.querySelector('.catalog-backdrop');
    if(!backdrop||!backdrop.querySelector||backdrop._loadBound)return;
    var main=backdrop.querySelector('.catalog-backdrop-main'),preview=backdrop.querySelector('.catalog-backdrop-preview');
    if(!main)return;
    backdrop._loadBound=true;
    var started=!!main.getAttribute('src'),finished=false,timer=null;
    function connected(){return !self.root.contains||self.root.contains(backdrop);}
    function clearTimer(){if(timer!==null){window.clearTimeout(timer);timer=null;}}
    function begin(){
      clearTimer();if(started||finished)return;
      if(!connected()){
        // No new image request after leaving; restoreFrame rebinds if needed.
        backdrop._loadBound=false;main.onload=main.onerror=null;
        if(preview)preview.onload=preview.onerror=null;
        return;
      }
      started=true;main.src=main.getAttribute('data-src');main.removeAttribute('data-src');
      if(main.complete){if(main.naturalWidth>0)ready();else failed();}
    }
    function previewReady(){
      if(finished)return;
      if(preview&&preview.naturalWidth>0)backdrop.classList.add('is-preview-ready');
      begin();
    }
    function ready(){
      if(finished)return;finished=true;clearTimer();
      main.onload=main.onerror=null;main.hidden=false;
      backdrop.classList.add('is-ready');
      if(preview){
        preview.onload=preview.onerror=null;
        window.setTimeout(function(){if(preview.parentNode===backdrop)backdrop.removeChild(preview);},260);
      }
    }
    function failed(){
      if(finished)return;
      var alternate=main.getAttribute('data-fallback');
      main.removeAttribute('data-fallback');
      if(alternate&&connected()){main.hidden=false;main.src=alternate;return;}
      finished=true;clearTimer();main.onload=main.onerror=null;main.hidden=true;
      backdrop.classList.add('is-failed');
      // If the first preview arrives later, it remains a usable background.
      if(preview&&preview.complete&&preview.naturalWidth>0)backdrop.classList.add('is-preview-ready');
      else if(preview)preview.onload=function(){backdrop.classList.add('is-preview-ready');};
    }
    main.onload=ready;main.onerror=failed;
    if(preview&&!started){
      preview.onload=previewReady;
      preview.onerror=function(){preview.hidden=true;begin();};
      if(preview.complete){if(preview.naturalWidth>0)previewReady();else{preview.hidden=true;begin();}}
      else timer=window.setTimeout(begin,350);
    }else if(started&&main.complete){if(main.naturalWidth>0)ready();else failed();}
    else if(!started)begin();
  };
  Catalog.prototype.syncDetailOverview = function () {
    if (!this.active || !this.detail || this.person || this.platformBrowser) return;
    var p=this.root.querySelector('.catalog-overview'), button=this.root.querySelector('[data-focus="catalog-overview-toggle"]');
    if(!p||!button||!p.clientHeight)return;
    // Measure actual wrapped text, not character count: CJK, long words,
    // window resize and the narrower composition all change line breaks.
    if(button.getAttribute('aria-expanded')==='true') {button.hidden=false;return;}
    var hasOverflow=p.scrollHeight>p.clientHeight+1;
    // Keep a currently focused control reachable through a window resize.
    var hasFocus=button.classList&&button.classList.contains('is-focused');
    button.hidden=!hasOverflow&&!hasFocus;
  };
  Catalog.prototype.revealDetailHeader = function (node) {
    var id = node.getAttribute('data-focus');
    if (['catalog-online','catalog-find','catalog-watch','catalog-overview-toggle','catalog-release-notice'].indexOf(id) < 0) return;
    this.revealPageHeader(node);
  };
  Catalog.prototype.revealPageHeader = function (node) {
    if (!this.root.scrollTop) return;
    var view = this.root.getBoundingClientRect(), target = node.getBoundingClientRect();
    var scale = view.height / this.root.clientHeight || 1;
    // Show the whole hero again when it fits, without hiding controls below a
    // long expanded synopsis. Do not override wheel scrolling or card focus.
    if (target.bottom - view.top + this.root.scrollTop * scale <= view.height - 10 * scale) this.root.scrollTop = 0;
  };
  Catalog.prototype.listPath = function (page) {
    var v = this.view;
    if (this.kind === 'tv' && v.mode === 'section' && !v.query) {
      if(!v.calendar)v.calendar=this.tvHome.calendar || this.calendarContext();
      return '/api/catalog/tv?section=' + encodeURIComponent(v.section) + '&page=' + page + calendarQuery(v.calendar);
    }
    var query = 'category=' + encodeURIComponent(v.category) + '&query=' + encodeURIComponent(v.query) + '&page=' + page;
    if (this.kind === 'tv') query += '&provider=' + encodeURIComponent(v.provider === 'home' ? 'all' : v.provider || 'all');
    if(this.kind==='tv' && !v.query && (v.category==='today' || v.category==='week')){
      if(!v.calendar)v.calendar=this.calendarContext();
      query+=calendarQuery(v.calendar);
    }
    return '/api/catalog/' + this.kind + '?' + query;
  };
  Catalog.prototype.load = function (append, focusResults) {
    if (append && (this.loading || !this.view.hasMore)) return;
    if(!append && this.kind==='tv' && this.view.mode!=='section')this.view.calendar=this.calendarContext();
    var self = this; this.cancel(); var generation = this.generation, v = this.view, page = append ? v.page + 1 : 1, from = this.options.currentFocus();
    this.loading = true; this.loadError = false;
    var note = this.root.querySelector(append ? '.catalog-list-footer' : '.catalog-notice'), more = this.root.querySelector('[data-focus="catalog-load-more"]');
    if (!note) return; if (more) more.disabled = true;
    if (!append) Array.prototype.forEach.call(this.root.querySelectorAll('.catalog-grid .catalog-card'), function (card) { card.disabled = true; });
    note.innerHTML = '<span class="catalog-inline-spinner" aria-hidden="true"></span>' + (append ? flickText('正在加载更多…') : flickText('正在加载媒体库…'));
    this.pending.push(this.options.request(this.listPath(page), 'GET', null, function (error, result) {
      if (!self.active || generation !== self.generation || self.detail) return;
      self.loading = false;
      if (more) more.disabled = false;
      if (!append) Array.prototype.forEach.call(self.root.querySelectorAll('.catalog-grid .catalog-card'), function (card) { card.disabled = false; });
      if (error) {
        self.loadError = true;
        note.innerHTML = '<div class="catalog-message"><strong>' + (append ? flickText('更多影片加载失败') : flickText('媒体库暂时无法加载')) + '</strong><p>' + self.e(flickText(error.message)) + '</p>' + self.button('catalog-retry',flickText('重试')) + '</div>';
        note.querySelector('[data-focus="catalog-retry"]').onclick = function () { self.load(append, true); };
        if (self.pendingDown || (focusResults && self.options.currentFocus() === from)) { self.pendingDown = null; self.options.focus('catalog-retry'); }
        if(self.options.sidebarEntryReady)self.options.sidebarEntryReady();
        return;
      }
      var rows = result.items || [], seen = {};
      if (append) v.items.forEach(function (item) { seen[item.tmdbId] = true; });
      rows = rows.filter(function (item) { if (seen[item.tmdbId]) return false; seen[item.tmdbId] = true; return true; });
      v.items = append ? v.items.concat(rows) : rows; v.page = result.page; v.hasMore = result.hasMore; v.total = result.total; v.loaded = true;
      var notice = self.root.querySelector('.catalog-notice');
      notice.innerHTML = !v.items.length ? flickText('<div class="catalog-message"><strong>没有找到相关影片</strong><p>试试其他名称，或返回热门分类。</p></div>') : result.fixture ? flickText('<span class="catalog-preview-label">预览数据 · 用于验证浏览和选集</span>') : '';
      self.appendCards(rows, append); self.listFooter();
      Array.prototype.forEach.call(self.root.querySelectorAll('[data-category]'),function (button) { button.setAttribute('aria-pressed', !v.query && button.getAttribute('data-category') === v.category); });
      Array.prototype.forEach.call(self.root.querySelectorAll('[data-provider]'),function (button) { button.setAttribute('aria-pressed', !v.query && button.getAttribute('data-provider') === (v.provider || 'all')); });
      if (focusResults && self.options.currentFocus() === from) self.options.focus(rows.length ? 'catalog-' + self.kind + '-' + rows[0].tmdbId : v.searchOpen ? 'catalog-query' : 'catalog-search-toggle');
      var pending = self.pendingDown; self.pendingDown = null;
      if (pending && self.options.currentFocus() === pending.from) {
        var cards = self.root.querySelector('.catalog-grid').children;
        var target = cards[Math.min(pending.index, cards.length - 1)]; if (target) self.options.focus(target.getAttribute('data-focus'));
      }
      if(self.options.sidebarEntryReady)self.options.sidebarEntryReady();
      self.scheduleMore();
    }));
  };
  Catalog.prototype.open = function (id, initialPlaybackMode, card) {
    var preview=this.takeBackdropPreview(card,id);
    this.remember(); this.cancel(); this.detailPreview=preview; this.person = null; this.platformBrowser = null; this.platformFocus = ''; this.detail = { id: id };
    this.initialEpisodePlaybackMode = initialPlaybackMode === 'online' || initialPlaybackMode === 'torrent' ? initialPlaybackMode : '';
    this.episodePlaybackMode = ''; this.castFocus = ''; this.lastEpisodeFocus = ''; this.recommendations = null; this.recommendationFocus = ''; this.collection = null; this.collectionFocus = ''; this.detailMode(true); this.loadDetail(id);
  };
  Catalog.prototype.openExternal = function (kind,id,back,initialPlaybackMode) {
    this.unmount(); this.kind = kind; this.active = true; this.view = {items:[],scroll:0,loaded:true};
    this.externalReturn = back; this.open(id,initialPlaybackMode);
  };
  Catalog.prototype.loadDetail = function (id) {
    var self = this, generation = this.generation;
    var previous = (this.frames || [])[((this.frames || []).length || 1) - 1];
    var backLabel = previous ? (previous.person ? flickText('返回演员') : previous.platformBrowser ? flickText('返回平台') : flickText('返回影片')) : flickText('返回片库');
    this.root.scrollTop = 0;
    this.root.innerHTML = '<section class="catalog-detail detail-loading-page' + (this.androidHost() ? ' android-detail' : '') + '"><div class="catalog-detail-toolbar"' + (this.androidHost() ? ' hidden' : '') + '>' + this.button('catalog-back',sourceFilterMarkup('back',backLabel,this.e.bind(this))) + '</div><div class="catalog-detail-body">' + this.detailLoadingMarkup(flickText('正在加载影片详情…')) + '</div></section>';
    this.root.querySelector('[data-focus="catalog-back"]').onclick = function () { self.back(); }; this.focusDetailLoading('catalog-back');
    this.showLoadingBackdrop();
    this.pending.push(this.options.request('/api/catalog/' + this.kind + '/' + id, 'GET', null, function (error, result) {
      if (!self.active || generation !== self.generation || !self.detail) return;
      self.finishDetailLoading();
      if (error) { self.detailPreview=null; self.root.querySelector('.catalog-detail-body').innerHTML = flickText('<div class="catalog-detail-state"><div class="catalog-message" role="status"><strong>详情暂时无法加载</strong><p>') + self.e(flickText(error.message)) + '</p>' + self.button('catalog-detail-retry',flickText('重试')) + '</div></div>'; self.root.querySelector('[data-focus="catalog-detail-retry"]').onclick = function () { self.loadDetail(id); }; self.options.focus('catalog-detail-retry'); return; }
      self.detail = result; self.renderDetail();
    }));
  };
  Catalog.prototype.renderDetail = function () {
    var self = this, t = this.detail, e = this.e.bind(this), b = this.button.bind(this), tv = t.kind === 'tv', hasSeasons = tv && (t.seasons || []).length > 0;
    this.episodeResume = null; this.pendingEpisodeOpen = null;
    var upcoming = movieUpcoming(t), releaseDate = episodeUpcoming(t.date) ? t.date.split('-').map(function(value,index){return Number(value)+[flickText(' 年 '),flickText(' 月 '),flickText(' 日')][index];}).join('') : '';
    var savedPlaybackMode = this.initialEpisodePlaybackMode || (this.options.preferences ? this.options.preferences().episodePlaybackMode : this.episodePlaybackMode);
    if (savedPlaybackMode !== 'online' && savedPlaybackMode !== 'torrent') savedPlaybackMode = this.episodePlaybackMode;
    this.episodePlaybackMode = savedPlaybackMode === 'online' ? 'online' : 'torrent';
    var savedEpisodeListMode = this.options.preferences ? this.options.preferences().episodeListMode : this.episodeListMode;
    if (savedEpisodeListMode !== 'cards' && savedEpisodeListMode !== 'compact') savedEpisodeListMode = this.episodeListMode;
    this.episodeListMode = savedEpisodeListMode === 'compact' ? 'compact' : 'cards';
    var episodeSourceMarkup = !hasSeasons ? '' : flickText('<div class="catalog-episode-source-modes" role="group" aria-label="选择剧集播放方式">') + b('catalog-episode-mode-online',sourceFilterMarkup('play',flickText('在线视频'),e),'data-episode-playback-mode="online" aria-pressed="'+(this.episodePlaybackMode==='online')+'"') + b('catalog-episode-mode-torrent',sourceFilterMarkup('magnet',flickText('种子资源'),e),'data-episode-playback-mode="torrent" aria-pressed="'+(this.episodePlaybackMode==='torrent')+'"') + '</div>';
    var episodeHeadingMarkup = flickText('<div class="catalog-episode-heading"><h3>选集</h3>') + (hasSeasons ? '<div class="catalog-episode-controls">' + episodeSourceMarkup + flickText('<div class="catalog-episode-view-modes" role="group" aria-label="剧集列表显示方式">') + b('catalog-episode-view-cards',episodeViewIcon('cards'),flickText('data-episode-view-mode="cards" aria-label="海报列表" title="海报列表" aria-pressed="')+(this.episodeListMode==='cards')+'"') + b('catalog-episode-view-compact',episodeViewIcon('compact'),flickText('data-episode-view-mode="compact" aria-label="集数列表" title="集数列表" aria-pressed="')+(this.episodeListMode==='compact')+'"') + b('catalog-episode-latest',episodeViewIcon('latest'),flickText('aria-label="定位最新已播集" title="定位最新已播集"')) + '</div></div>' : '') + '</div>';
    var episodeAction='<span class="button-content">'+sourceFilterIcon('play')+'<span class="source-filter-label" data-episode-resume-label>'+e(this.episodeResumeLabel?this.episodeResumeLabel():flickText('选择剧集'))+'</span></span>';
    var actions = upcoming ? '<div class="catalog-release-notice focusable" data-focus="catalog-release-notice" tabindex="-1" role="note">' + sourceFilterIcon('season') + flickText('<span class="catalog-release-copy"><strong>尚未上映</strong><span>') + (releaseDate ? flickText('预计 ') + e(releaseDate) + flickText('上映') : flickText('上映日期待定')) + '</span></span></div>' : (tv ? (hasSeasons ? b('catalog-watch',episodeAction,'aria-label="'+e(this.episodeResumeLabel?this.episodeResumeLabel():flickText('选择剧集'))+'"') : flickText('<p class="menu-note focusable" data-focus="catalog-no-episodes" tabindex="-1">暂无可播放的选集</p>')) : b('catalog-online',sourceFilterMarkup('play',flickText('在线播放'),e),flickText('aria-label="在线播放"'))) + b('catalog-find',sourceFilterMarkup('magnet',tv ? flickText('查看剧集种子') : flickText('查找种子资源'),e),'aria-label="'+(tv ? flickText('查看剧集种子') : flickText('查找种子资源'))+'"');
    var meta = [t.year, Number(t.score) > 0 ? flickText('评分 ') + Number(t.score).toFixed(1) : '', t.runtime ? t.runtime + flickText(' 分钟') : '', (t.genres || []).join(' / '), (t.countries || []).join(' / '), t.originalLanguageName || ''].filter(function (v) { return !!v; }).join(' · ');
    var overview = t.overview || flickText('暂无剧情简介。');
    var cast = t.cast && t.cast.length ? flickText('<section class="catalog-cast" aria-labelledby="catalog-cast-title"><h3 id="catalog-cast-title">主要演员</h3><div class="catalog-cast-row">') + t.cast.map(function (person, index) {
      var tag = Number(person.id) > 0 ? 'button' : 'div';
      return '<' + tag + ' class="catalog-person focusable" ' + (tag === 'button' ? 'type="button" data-person-id="' + Number(person.id) + '"' : 'tabindex="0" role="group"') + ' data-focus="catalog-cast-' + index + '" aria-label="' + e((tag === 'button' ? flickText('查看演员：') : '') + person.name + (person.character ? flickText('，饰演 ') + person.character : '')) + '"><span class="catalog-person-photo"><span class="catalog-person-placeholder" aria-hidden="true"><svg viewBox="0 2.5 48 48"><circle cx="24" cy="17" r="8"/><path d="M9 44v-4a15 15 0 0 1 30 0v4"/></svg></span>' + (person.profileUrl ? '<img loading="lazy" alt="" src="' + e(self.imageURL(person.profileUrl)) + '">' : '') + '</span><span class="catalog-person-name">' + e(person.name) + '</span>' + (person.character ? '<span class="catalog-person-role">' + e(person.character) + '</span>' : '') + '</' + tag + '>';
    }).join('') + '</div></section>' : '';
    var preview=this.detailPreview;this.detailPreview=null;
    var reusePreview=preview&&smallBackdrop(t)&&this.imageURL(smallBackdrop(t))===preview.url?preview:null;
    this.root.querySelector('.catalog-detail-body').innerHTML = this.backdropMarkup(t,reusePreview&&reusePreview.url) + '<div class="catalog-detail-hero'+(t.backdropUrl||t.backdropThumbnailUrl?' has-backdrop':'')+'"><div class="catalog-detail-identity"><div class="catalog-detail-poster">' + (t.posterUrl ? '<img alt="" src="' + e(this.imageURL(t.posterUrl)) + '">' : '<span aria-hidden="true">✦</span>') + '</div><div class="catalog-detail-copy"><h2>' + e(t.title) + '</h2>' + (t.originalTitle && t.originalTitle !== t.title ? '<p class="catalog-original-title">' + e(t.originalTitle) + '</p>' : '') + '<p class="catalog-detail-meta">' + e(meta) + '</p><div class="catalog-synopsis"><p id="catalog-overview" class="catalog-overview is-collapsed">' + e(overview) + '</p>' + b('catalog-overview-toggle',flickText('展开简介'),'aria-expanded="false" aria-controls="catalog-overview" hidden') + '</div><div class="catalog-detail-actions">' + actions + '</div><div class="catalog-detail-progress" data-detail-progress hidden role="status"><span data-detail-progress-label></span><span class="progress-track" data-detail-progress-track hidden><span class="progress-value" data-detail-progress-fill></span></span><span data-detail-progress-percent hidden></span></div></div></div></div><div class="catalog-detail-sections">' +
      (tv ? '<section class="catalog-episodes">' + episodeHeadingMarkup + flickText('<div class="catalog-seasons" aria-label="选择季">') + (t.seasons || []).map(function (season) { return b('catalog-season-' + season.season_number,e(season.name || flickText('第 ') + season.season_number + flickText(' 季')),'data-season="' + season.season_number + '" aria-pressed="false"'); }).join('') + '</div><div class="catalog-episode-content" aria-live="polite" data-episode-list-mode="' + this.episodeListMode + '"></div></section>' : '') + (tv ? '<section class="catalog-platforms" aria-labelledby="catalog-platforms-title" hidden></section>' : '') + cast + (!tv && t.collection && t.collection.id>0 ? '<section class="catalog-collection" aria-labelledby="catalog-collection-title"><h3 id="catalog-collection-title">'+e(t.collection.name||flickText('同系列电影'))+'</h3><div class="collection-row"></div><div class="collection-status" role="status"></div></section>' : '') + flickText('<section class="catalog-recommendations" aria-labelledby="catalog-recommendations-title"><h3 id="catalog-recommendations-title">猜你喜欢</h3><div class="recommendation-row"></div><div class="recommendation-status" role="status"></div></section></div>');
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-episode-playback-mode]'),function(button){button.onclick=function(){self.setEpisodePlaybackMode(this.getAttribute('data-episode-playback-mode'));};});
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-episode-view-mode]'),function(button){button.onclick=function(){self.setEpisodeListMode(this.getAttribute('data-episode-view-mode'));};});
    var latest = this.root.querySelector('[data-focus="catalog-episode-latest"]'); if (latest) latest.onclick = function () { self.focusLatestEpisode(); };
    var watch = this.root.querySelector('[data-focus="catalog-watch"]'); if (watch) watch.onclick = function () { if(self.episodeResume){self.openEpisodeTarget(self.episodeResume,true);return;} var episode = self.root.querySelector('.catalog-episode-grid .focusable') || self.root.querySelector('.catalog-seasons .focusable'); if (episode) self.options.focus(episode.getAttribute('data-focus')); };
    var toggle = this.root.querySelector('[data-focus="catalog-overview-toggle"]'); if (toggle) toggle.onclick = function () { var expanded = this.getAttribute('aria-expanded') !== 'true'; this.setAttribute('aria-expanded',String(expanded)); this.textContent = expanded ? flickText('收起简介') : flickText('展开简介'); self.root.querySelector('.catalog-overview').classList.toggle('is-collapsed',!expanded); self.options.focus('catalog-overview-toggle'); };
    var find = this.root.querySelector('[data-focus="catalog-find"]'); if (find) find.onclick = function () { self.findSources(tv); };
    var online = this.root.querySelector('[data-focus="catalog-online"]'); if (online) online.onclick = function () { self.playOnline({kind:t.kind,tmdbId:t.tmdbId},this); };
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-person-id]'), function (button) { button.onclick = function () { if (self.openPerson) self.openPerson(Number(this.getAttribute('data-person-id'))); }; });
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-season]'), function (button) { button.onclick = function () { self.loadSeason(Number(this.getAttribute('data-season'))); }; });
    if(reusePreview){var slot=this.root.querySelector('.catalog-backdrop-preview');if(slot){slot.parentNode.replaceChild(reusePreview.image,slot);}}
    this.imageFallbacks(this.root);
    this.bindDetailBackdrop();
    this.syncDetailOverview();
    if (tv) { var seasons = t.seasons || [], first = seasons.filter(function (s) { return s.season_number > 0; })[0] || seasons[0]; if (first) this.loadSeason(first.season_number); else this.root.querySelector('.catalog-episode-content').innerHTML = flickText('<p class="menu-note">暂无可浏览的季集信息。</p>'); }
    if (!upcoming && this.refreshDetailResume) this.refreshDetailResume();
    this.detailActionFocus = upcoming ? 'catalog-release-notice' : tv ? (hasSeasons ? 'catalog-watch' : 'catalog-no-episodes') : 'catalog-online'; this.options.focus(this.detailActionFocus);
    if (tv && this.loadDetailPlatforms) this.loadDetailPlatforms();
    if (this.loadCollection) this.loadCollection(false);
    if (this.loadRecommendations) this.loadRecommendations(false);
  };
  Catalog.prototype.setEpisodePlaybackMode = function (mode) {
    if (!this.detail || this.detail.kind !== 'tv' || (mode !== 'online' && mode !== 'torrent')) return;
    this.episodePlaybackMode = mode; this.initialEpisodePlaybackMode = '';
    var preferences=this.options.preferences&&this.options.preferences();
    if(preferences&&preferences.episodePlaybackMode!==mode){preferences.episodePlaybackMode=mode;if(this.options.persistPreferences)this.options.persistPreferences();}
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-episode-playback-mode]'),function(button){button.setAttribute('aria-pressed',String(button.getAttribute('data-episode-playback-mode')===mode));});
  };
  Catalog.prototype.setEpisodeListMode = function (mode) {
    if (!this.detail || this.detail.kind !== 'tv' || (mode !== 'cards' && mode !== 'compact')) return;
    var currentFocus=this.options.currentFocus&&this.options.currentFocus();
    this.episodeListMode = mode;
    var preferences=this.options.preferences&&this.options.preferences();
    if(preferences&&preferences.episodeListMode!==mode){preferences.episodeListMode=mode;if(this.options.persistPreferences)this.options.persistPreferences();}
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-episode-view-mode]'),function(button){button.setAttribute('aria-pressed',String(button.getAttribute('data-episode-view-mode')===mode));});
    var container=this.root.querySelector('.catalog-episode-content');
    if(container&&container.setAttribute)container.setAttribute('data-episode-list-mode',mode);
    var grid=container&&container.querySelector('.catalog-episode-grid');
    if(grid&&grid.classList)grid.classList.toggle('is-compact',mode==='compact');
    if(currentFocus&&currentFocus.indexOf('catalog-episode-')===0&&this.root.querySelector('[data-focus="'+currentFocus+'"]')&&this.options.focus)this.options.focus(currentFocus);
  };
  Catalog.prototype.focusLatestEpisode = function () {
    if (!this.detail || this.detail.kind !== 'tv') return;
    var message = this.seasonLoading ? flickText('选集正在加载，请稍后再试') : this.root.querySelector('[data-focus="catalog-season-retry"]') ? flickText('请先重新加载选集') : '';
    if (!message) {
      var today = dateKey(new Date()), latest = null, latestNumber = 0;
      Array.prototype.forEach.call(this.root.querySelectorAll('.catalog-episode-grid [data-episode]'),function (node) {
        var airDate = episodeAirDate(node.getAttribute('data-air-date')), number = Number(node.getAttribute('data-episode'));
        if (airDate && airDate <= today && number > latestNumber && node.getAttribute('aria-disabled') !== 'true') {
          latest = node; latestNumber = number;
        }
      });
      if (latest) {
        this.lastEpisodeFocus = latest.getAttribute('data-focus');
        this.options.focus(this.lastEpisodeFocus);
        return;
      }
      message = flickText('本季暂无已播出的集数');
    }
    if (this.options.toast) this.options.toast(message);
  };
  Catalog.prototype.openEpisodeTarget = function (target, play) {
    if(!this.detail||this.detail.kind!=='tv'||!target)return;
    var season=Number(target.season),episode=Number(target.episode),current=this.root.querySelector('.catalog-seasons [aria-pressed="true"]'),currentSeason=current?Number(current.getAttribute('data-season')):-1;
    if(!(season>=0)||!(episode>0))return;
    var nodes=Array.prototype.slice.call(this.root.querySelectorAll('.catalog-episode-grid [data-episode]'));
    var node=currentSeason===season?nodes.filter(function(item){return Number(item.getAttribute('data-episode'))===episode;})[0]:null;
    if(node&&node.getAttribute('data-upcoming')!=='true'){
      if(play){this.options.focus(node.getAttribute('data-focus'));node.click();}
      else this.options.focus(node.getAttribute('data-focus'));
      return;
    }
    var pending={season:season,episode:episode,play:!!play};
    this.pendingEpisodeOpen=pending;
    if(currentSeason===season&&this.seasonLoading)return;
    var seasonButtons=Array.prototype.slice.call(this.root.querySelectorAll('[data-season]'));
    var seasonButton=seasonButtons.filter(function(item){return Number(item.getAttribute('data-season'))===season;})[0];
    if(seasonButton){this.loadSeason(season,pending);return;}
    this.pendingEpisodeOpen=null;
    var fallback=this.root.querySelector('.catalog-episode-grid .focusable')||this.root.querySelector('.catalog-seasons .focusable');
    if(fallback)this.options.focus(fallback.getAttribute('data-focus'));
  };
  Catalog.prototype.finishPendingEpisodeOpen = function (season) {
    var pending=this.pendingEpisodeOpen;
    if(!pending||pending.season!==Number(season))return;
    this.pendingEpisodeOpen=null;
    var nodes=Array.prototype.slice.call(this.root.querySelectorAll('.catalog-episode-grid [data-episode]'));
    var target=nodes.filter(function(item){return Number(item.getAttribute('data-episode'))===pending.episode;})[0];
    if(target&&target.getAttribute('data-upcoming')!=='true'){
      this.options.focus(target.getAttribute('data-focus'));
      if(pending.play)target.click();
      return;
    }
    var seasonButton=this.root.querySelector('.catalog-seasons [aria-pressed="true"]');
    var fallback=this.root.querySelector('.catalog-episode-grid .focusable')||seasonButton;
    if(fallback)this.options.focus(fallback.getAttribute('data-focus'));
  };
  Catalog.prototype.loadSeason = function (number, resumeTarget) {
    this.pendingEpisodeOpen=resumeTarget||null;
    this.cancelOnline();
    var self = this, generation = this.generation, seasonGeneration = ++this.seasonGeneration, t = this.detail, container = this.root.querySelector('.catalog-episode-content');
    this.sourceGeneration += 1; this.selectedEpisode = null;
    this.seasonLoading = true;
    if (this.sourceRequest && this.sourceRequest.abort) this.sourceRequest.abort(); this.sourceRequest = null;
    this.closeSources(false);
    Array.prototype.forEach.call(this.root.querySelectorAll('[data-season]'), function (button) { button.setAttribute('aria-pressed',Number(button.getAttribute('data-season')) === number); });
    container.innerHTML = flickText('<p class="menu-note"><span class="catalog-inline-spinner"></span>正在加载选集…</p>');
    this.pending.push(this.options.request('/api/catalog/tv/' + t.tmdbId + '/season/' + number,'GET',null,function (error,result) {
      if (!self.active || generation !== self.generation || seasonGeneration !== self.seasonGeneration) return;
      self.seasonLoading = false;
      if (error) { if(self.pendingEpisodeOpen&&self.pendingEpisodeOpen.season===number)self.pendingEpisodeOpen=null;container.innerHTML = '<div class="catalog-message"><p>' + self.e(flickText(error.message)) + '</p>' + self.button('catalog-season-retry',flickText('重新加载选集')) + '</div>'; container.querySelector('button').onclick = function () { self.loadSeason(number); }; return; }
      var episodes = result.episodes || [];
      var lastUpcomingEpisode = episodes.reduce(function (last, episode) {
        return episodeUpcoming(episode.air_date) ? Math.max(last,Number(episode.episode_number)||0) : last;
      },0);
      if(container.setAttribute)container.setAttribute('data-episode-list-mode',self.episodeListMode==='compact'?'compact':'cards');
      container.innerHTML = episodes.length ? '<div class="catalog-episode-grid' + (self.episodeListMode==='compact'?' is-compact':'') + '">' + episodes.map(function (ep) {
        var episodeNumber = Number(ep.episode_number) || 0, upcoming = episodeUpcoming(ep.air_date), stillUrl = ep.stillUrl || '';
        var airDateUnknown = !String(ep.air_date || '').trim();
        var unscheduled = airDateUnknown && lastUpcomingEpisode > 0 && episodeNumber > lastUpcomingEpisode;
        var image = stillUrl ? '<img loading="lazy" alt="" src="' + self.e(self.imageURL(stillUrl)) + '">' : flickText('<span class="episode-thumb-placeholder">暂无剧照</span>');
        var label = String(ep.name || '').trim(), episodeLabel = (window.FlickI18n&&window.FlickI18n.locale()==='en-US'?'Episode '+episodeNumber:flickText('第 ') + episodeNumber + flickText(' 集'));
        if (label === episodeLabel || label === '第' + episodeNumber + '集' || label === '第 ' + episodeNumber + ' 集' || new RegExp('^Episode\\s*'+episodeNumber+'$','i').test(label)) label = '';
        var metadata = [airDateUnknown ? flickText('播出时间未定') : ep.air_date, ep.runtime ? ep.runtime + flickText(' 分钟') : ''].filter(function (value) { return !!value; }).join(' · ');
        var upcomingAttrs = upcoming ? ' aria-disabled="true" data-upcoming="true"' : '';
        var unknownAttrs = airDateUnknown ? ' data-air-date-unknown="true"' : '';
        var unscheduledAttrs = unscheduled ? ' aria-disabled="true" data-unscheduled="true"' : '';
        return self.button('catalog-episode-' + episodeNumber,'<span class="episode-compact-number" aria-hidden="true">' + episodeLabel + '</span><span class="episode-thumb">' + image + '</span><span class="episode-copy"><strong><span class="episode-number">' + episodeLabel + '</span>' + self.e(label) + '</strong><small>' + self.e(metadata) + '</small><span class="episode-watch-status" data-episode-watch-status hidden></span>' + (upcoming ? flickText('<span class="episode-upcoming-label">尚未播出</span>') : '') + '</span>' + episodeStatusIcon(upcoming,airDateUnknown) + '<span class="progress-track episode-progress-track" data-episode-progress-track hidden><span class="progress-value" data-episode-progress-fill></span></span>','aria-label="' + episodeLabel + (unscheduled ? flickText('，播出时间未定，暂不可播放') : airDateUnknown ? flickText('，播出时间未定') : upcoming ? flickText('，尚未播出') : '') + '" data-episode="' + episodeNumber + '" data-air-date="' + self.e(ep.air_date || '') + '" data-episode-name="' + self.e(label || '') + '"' + upcomingAttrs + unscheduledAttrs + unknownAttrs);
      }).join('') + '</div>' : flickText('<p class="menu-note">本季暂无单集信息。</p>');
      self.imageFallbacks(container);
      Array.prototype.forEach.call(container.querySelectorAll('[data-episode]'),function (button) { button.onclick = function () {
        if (this.getAttribute('data-upcoming') === 'true') {
          if (self.options.toast) self.options.toast(flickText('该集尚未播出，暂不搜索播放资源'));
          return;
        }
        if (this.getAttribute('data-unscheduled') === 'true') {
          if (self.options.toast) self.options.toast(flickText('该集尚未排期，暂不可播放'));
          return;
        }
        self.selectedEpisode = { season: number, episode: Number(this.getAttribute('data-episode')), episodeName: this.getAttribute('data-episode-name') || '' };
        if(self.episodePlaybackMode==='online')self.playOnline({kind:'tv',tmdbId:t.tmdbId,season:number,episode:self.selectedEpisode.episode},this);else self.findSources();
      }; });
      if (self.refreshEpisodeProgress) self.refreshEpisodeProgress();
      if(self.finishPendingEpisodeOpen)self.finishPendingEpisodeOpen(number);
    }));
  };
  Catalog.prototype.findSources = function (browseAll, refresh) {
    if (movieUpcoming(this.detail)) return;
    this.cancelOnline();
    if(this.cancelTorrentSources)this.cancelTorrentSources();
    var self = this, t = this.detail, generation = this.generation, sourceGeneration = ++this.sourceGeneration;
    if (!t || !t.tmdbId) return;
    if (this.sourceRequest && this.sourceRequest.abort) this.sourceRequest.abort();
    var identity = { kind: t.kind, tmdbId: t.tmdbId };
    if (t.kind === 'tv' && !browseAll) { if (!this.selectedEpisode) return; identity.season = this.selectedEpisode.season; identity.episode = this.selectedEpisode.episode; }
    if (t.kind === 'tv') this.setEpisodePlaybackMode('torrent');
    this.sourceIdentity = identity;
    this.sourceBrowseAll = !!browseAll; this.sourceMode = 'torrent';
    if (!this.sourceOpen) this.sourceReturn = this.options.currentFocus();
    this.sourceOpen = true; this.sourceSuspended = false; this.sourceFilterField = '';
    this.sourceLayer.hidden = false;
    this.sourceLayer.innerHTML = '<section class="catalog-source-dialog" role="dialog" aria-modal="true" aria-labelledby="catalog-source-title"><header class="catalog-source-header torrent-source-header"><div><h2 id="catalog-source-title"><span class="source-title-name">' + this.e(t.title) + (identity.episode != null ? ' · S' + identity.season + 'E' + identity.episode : '') + '</span><span class="source-summary" hidden></span></h2></div><span class="source-header-actions">' + (t.kind === 'movie' || identity.episode != null ? this.button('catalog-source-online',sourceFilterMarkup('play',flickText('在线视频'),this.e.bind(this)),flickText('aria-label="切换到在线视频"')) : '') + this.button('catalog-source-close',flickText('关闭'),flickText('aria-label="关闭种子资源"')) + '</span></header><div class="catalog-sources torrent-source-body" aria-live="polite" aria-busy="true"></div></section>';
    this.sourceLayer.querySelector('[data-focus="catalog-source-close"]').onclick = function () { self.closeSources(); };
    var online = this.sourceLayer.querySelector('[data-focus="catalog-source-online"]'); if (online) online.onclick = function () { self.playOnline(identity,this); };
    var sources = this.sourceLayer.querySelector('.catalog-sources');
    sources.innerHTML = flickText('<div class="catalog-source-loading" role="status"><div class="loading-spinner" aria-hidden="true"></div><strong>正在搜索种子资源</strong><p class="menu-note">正在匹配影片信息，查找可播放的种子…</p></div>');
    this.options.focus('catalog-source-close');
    if(this.startTorrentSources){this.startTorrentSources(identity, refresh);return;}
    this.sourceRequest = this.options.request('/api/catalog/sources'+(refresh ? '?refresh=1' : ''),'POST',identity,function (error,result) {
      if (!self.active || !self.sourceOpen || generation !== self.generation || sourceGeneration !== self.sourceGeneration) return;
      self.sourceRequest = null; sources.setAttribute('aria-busy','false');
      if (error) {
        sources.innerHTML = flickText('<div class="catalog-message"><strong>种子资源暂时无法加载</strong><p class="menu-error">') + self.e(flickText(error.message)) + '</p>' + self.button('catalog-source-retry',flickText('重试')) + '</div>';
        sources.querySelector('button').onclick = function () { self.findSources(browseAll, true); }; self.options.focus('catalog-source-retry'); return;
      }
      self.sourceData = result;
      self.sourceProgress = {}; self.sourceProgressError = false;
      self.sourceFilters = { quality: 'all', provider: 'all', codec: 'all', release: 'all', season: identity.season != null ? String(identity.season) : 'all', episode: identity.episode != null ? String(identity.episode) : 'all', order: 'asc' };
      self.renderSources();
      var first = sources.querySelector('.source-grid .focusable') || sources.querySelector('.focusable'); if (first && !self.sourceSuspended && !self.onlineRequest) self.options.focus(first.getAttribute('data-focus'));
    });
    this.pending.push(this.sourceRequest);
  };
  Catalog.prototype.sourceScrollPane = function () {
    if (!this.sourceLayer) return null;
    return this.sourceLayer.querySelector('.torrent-source-scroll') || this.sourceLayer.querySelector('.catalog-sources');
  };
  Catalog.prototype.captureSourceScrollAnchor = function () {
    var pane=this.sourceScrollPane(), active=typeof document!=='undefined'?document.activeElement:null;
    var anchor={pane:pane,scroll:pane?pane.scrollTop:0,focus:'',offset:0};
    if(pane&&active&&pane.contains&&pane.contains(active)&&active.getBoundingClientRect&&pane.getBoundingClientRect){
      var id=active.getAttribute('data-focus')||'';
      if(/^catalog-(?:source(?:-resume)?|download)-[a-f0-9]{40}$/.test(id)){
        anchor.focus=id;anchor.offset=active.getBoundingClientRect().top-pane.getBoundingClientRect().top;
      }
    }
    return anchor;
  };
  Catalog.prototype.restoreSourceScrollAnchor = function (anchor) {
    if(!anchor||this.sourceSuspended)return false;
    var pane=this.sourceScrollPane();
    if(!pane||pane!==anchor.pane)return false;
    pane.scrollTop=anchor.scroll;
    if(!anchor.focus)return false;
    var replacement=this.sourceLayer.querySelector('[data-focus="'+anchor.focus+'"]');
    if(!replacement)return false;
    var rect=pane.getBoundingClientRect(),scale=rect.height/pane.offsetHeight||1;
    pane.scrollTop+=(replacement.getBoundingClientRect().top-rect.top-anchor.offset)/scale;
    this.options.focus(anchor.focus);
    return true;
  };
  Catalog.prototype.suspendSources = function () {
    if (!this.sourceOpen || this.sourceSuspended) return false;
    var sources = this.sourceScrollPane(), controls=this.sourceLayer.querySelector('.torrent-source-controls');
    this.sourceScroll = sources ? sources.scrollTop : 0;
    this.sourceControlsScroll = controls ? controls.scrollTop : 0;
    this.sourceSuspended = true;
    this.sourceLayer.hidden = true;
    return true;
  };
  Catalog.prototype.resumeSources = function () {
    if (!this.active || !this.detail || !this.sourceOpen || !this.sourceSuspended) return false;
    this.sourceSuspended = false;
    this.sourceLayer.hidden = false;
    var sources = this.sourceScrollPane(), controls=this.sourceLayer.querySelector('.torrent-source-controls');
    if (sources) sources.scrollTop = this.sourceScroll || 0;
    if (controls) controls.scrollTop=this.sourceControlsScroll||0;
    if (this.sourceMode === 'online' && this.onlineSelectionFocus) this.options.focus(this.onlineSelectionFocus);
    if (this.sourceMode === 'online' && this.refreshOnlineProgress) this.refreshOnlineProgress();
    if (this.refreshSourceProgress) this.refreshSourceProgress();
    return true;
  };
  Catalog.prototype.closeSources = function (restoreFocus) {
    if (!this.sourceOpen) return false;
    if(this.cancelTorrentSources)this.cancelTorrentSources();
    this.cancelOnline();
    this.sourceOpen = false; this.sourceSuspended = false; this.sourceScroll = 0; this.sourceControlsScroll=0; this.sourceGeneration += 1; this.sourceFilterField = '';
    if (this.sourceRequest && this.sourceRequest.abort) this.sourceRequest.abort();
    this.sourceRequest = null; this.sourceLayer.hidden = true; this.sourceLayer.innerHTML = '';
    if (this.sourceLayer.classList) this.sourceLayer.classList.remove('is-covered-by-dialog');
    if (this.sourceLayer.removeAttribute) this.sourceLayer.removeAttribute('aria-hidden');
    if (restoreFocus !== false) {
      if (!this.options.focus(this.sourceReturn)) this.options.focus('catalog-find');
    }
    return true;
  };
  Catalog.prototype.cancelOnline = function () {
    this.onlineGeneration = (this.onlineGeneration || 0) + 1;
    if (this.onlineRequest && this.onlineRequest.abort) this.onlineRequest.abort();
    this.onlineRequest = null;
  };
  Catalog.prototype.playOnline = function (identity, button) {
    if (movieUpcoming(this.detail)) return;
    if (!this.options.playOnline || !this.detail) return;
    var key = [identity.kind,identity.tmdbId,identity.season,identity.episode].join(':');
    if (this.sourceOpen && this.sourceMode === 'online' && this.onlineKey === key) return;
    this.cancelOnline();
    if(this.cancelTorrentSources)this.cancelTorrentSources();
    var self = this, t = this.detail;
    if(t.kind==='tv'&&identity.episode!=null)this.setEpisodePlaybackMode('online');
    if (!this.sourceOpen) this.sourceReturn = button ? button.getAttribute('data-focus') : this.options.currentFocus();
    if (this.sourceRequest && this.sourceRequest.abort) this.sourceRequest.abort();
    this.sourceRequest = null; this.onlineKey = key; this.onlineIdentity = identity; this.onlineSelectionFocus = '';
    this.sourceOpen = true; this.sourceSuspended = false; this.sourceMode = 'online';
    this.onlineContext = {kind:identity.kind,tmdbId:identity.tmdbId,imdbId:t.imdbId,originalLanguage:t.originalLanguage || '',title:t.originalTitle || t.title,displayTitle:t.title,posterUrl:t.posterUrl,backdropThumbnailUrl:t.backdropThumbnailUrl,year:t.year,score:t.score,season:identity.season || 0,episode:identity.episode || 0,episodeName:(this.selectedEpisode || {}).episodeName || ''};
    this.sourceLayer.hidden = false;
    this.sourceLayer.innerHTML = '<section class="catalog-source-dialog online-source-dialog" role="dialog" aria-modal="true" aria-labelledby="catalog-source-title"><header class="catalog-source-header"><div><h2 id="catalog-source-title">' + this.e(t.title) + (identity.episode != null ? flickText(' · 第 ') + identity.season + flickText(' 季 · 第 ') + identity.episode + flickText(' 集') : '') + '</h2></div><span class="source-header-actions">' + this.button('catalog-source-torrents',sourceFilterMarkup('magnet',flickText('种子资源'),this.e.bind(this)),flickText('aria-label="切换到种子资源"')) + this.button('catalog-source-close',flickText('关闭'),flickText('aria-label="关闭播放网站"')) + '</span></header><div class="catalog-sources"></div></section>';
    this.sourceLayer.querySelector('[data-focus="catalog-source-close"]').onclick = function () { self.closeSources(); };
    var torrentButton=this.sourceLayer.querySelector('[data-focus="catalog-source-torrents"]');if(torrentButton)torrentButton.onclick = function () { self.findSources(); };
    this.loadOnlineProviders();
  };
  Catalog.prototype.torrentEmptyCard = function (presentation, action) {
    var tone=presentation.tone, symbol=tone==='loading'?'<span class="loading-spinner" aria-hidden="true"></span>':'<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(tone==='empty'?'<circle cx="20" cy="20" r="12"/><path d="m29 29 10 10M15 20h10"/>':'<circle cx="24" cy="24" r="17"/><path d="M24 15v11m0 7h.01"/>')+'</svg>';
    return '<div class="torrent-empty-card" data-empty-state="'+tone+'" role="status"><span class="torrent-empty-symbol">'+symbol+'</span><div class="torrent-empty-copy"><strong>'+this.e(presentation.title)+'</strong><p>'+this.e(presentation.detail)+'</p></div>'+(action||'')+'</div>';
  };
  Catalog.prototype.renderSources = function () {
    var self = this, data = this.sourceData, sources = this.sourceLayer.querySelector('.catalog-sources'), t = this.detail;
    if (!sources || !data || !t) return;
    var items = data.items || [], tv = t.kind === 'tv', f = this.sourceFilters;
    var fields = tv ? [['season',flickText('季')],['episode',flickText('集')],['quality',flickText('清晰度')],['codec',flickText('编码')],['release',flickText('版本')],['provider',flickText('来源')]] : [['quality',flickText('清晰度')],['codec',flickText('编码')],['release',flickText('版本')],['provider',flickText('来源')]];
    sources.innerHTML = '<div class="torrent-source-workspace"><div class="torrent-source-controls"><div class="source-heading"><div class="source-providers">' + (data.providers || []).map(function (p) { return '<span class="source-provider ' + (p.status === 'error' ? 'is-error' : '') + '">' + self.e(p.name) + ' · ' + (p.status === 'error' ? flickText('暂不可用') : p.count + flickText(' 个') + (p.status === 'partial' ? flickText(' · 部分结果') : '')) + '</span>'; }).join('') + '</div>' + this.button('source-refresh',sourceFilterMarkup('refresh',flickText('重新搜索'),self.e.bind(self))) + '</div>' +
      '<div class="source-filterbar' + (tv ? ' source-filterbar-tv' : '') + '">' + fields.map(function (pair) { return self.button('source-filter-' + pair[0], '', 'data-source-filter="' + pair[0] + '"'); }).join('') + (tv ? this.button('source-sort',sourceFilterMarkup('sort',flickText('集数正序'),self.e.bind(self))) : '') + this.button('source-reset',sourceFilterMarkup('reset',flickText('重置筛选'),self.e.bind(self))) + '</div><div class="source-filter-options" hidden></div></div>' +
      flickText('<div class="torrent-source-scroll" role="region" aria-label="种子结果"><span class="source-progress-status menu-note" data-source-progress-status role="status"></span>') +
      (data.fixture ? flickText('<p class="menu-note">预览资源 · 用于验证展示与交互</p>') : '') +
      '<div class="source-warnings">' + ((data.providers || []).filter(function (p) { return !!p.message; }).map(function (p) { return '<p class="source-warning">' + self.e(p.name + '：' + p.message) + '</p>'; }).join('')) + '</div>' +
      flickText('<section class="source-resume-section" data-source-resume-section hidden><strong class="source-resume-heading">已有播放进度种子</strong><div class="source-resume-row" data-source-resume-row></div></section><div class="source-results"></div></div></div>');
    sources.querySelector('[data-focus="source-refresh"]').onclick = function () { self.findSources(self.sourceBrowseAll, true); };
    sources.querySelector('[data-focus="source-reset"]').onclick = function () { Object.keys(f).forEach(function (key) { f[key] = key === 'order' ? 'asc' : 'all'; }); self.updateSources(); var pane=self.sourceScrollPane();if(pane)pane.scrollTop=0; };
    var sort = sources.querySelector('[data-focus="source-sort"]'); if (sort) sort.onclick = function () { f.order = f.order === 'asc' ? 'desc' : 'asc'; self.updateSources(); var pane=self.sourceScrollPane();if(pane)pane.scrollTop=0; };
    Array.prototype.forEach.call(sources.querySelectorAll('[data-source-filter]'),function (button) { button.onclick = function () { self.sourceFilter(this.getAttribute('data-source-filter')); }; });
    this.updateSources();
    if (this.refreshSourceProgress) this.refreshSourceProgress();
  };
  Catalog.prototype.sourceFilter = function (field) {
    var self = this, sources = this.sourceLayer.querySelector('.catalog-sources'), panel = sources.querySelector('.source-filter-options');
    var items = this.sourceData.items || [];
    if (field === 'episode' && this.sourceFilters.season !== 'all') items = items.filter(function (item) { return String(item.season) === self.sourceFilters.season; });
    var values = ['all'].concat(window.FlickSourceModel.options(items,field));
    panel.hidden = false; this.sourceFilterField = field;
    panel.innerHTML = values.map(function (value,i) { var label = value === 'all' ? flickText('全部') : field === 'season' ? flickText('第 ') + value + flickText(' 季') : field === 'episode' ? value === '0' ? flickText('合集 / 未标集') : flickText('第 ') + value + flickText(' 集') : value; return self.button('source-option-' + i,self.e(label),'data-source-value="' + self.e(value) + '" aria-pressed="' + (self.sourceFilters[field] === value) + '"'); }).join('');
    Array.prototype.forEach.call(panel.querySelectorAll('button'),function (button) { button.onclick = function () { self.sourceFilters[field] = this.getAttribute('data-source-value'); if (field === 'season') self.sourceFilters.episode = 'all'; self.closeSourceFilter(); self.updateSources(); var pane=self.sourceScrollPane();if(pane)pane.scrollTop=0; }; });
    this.options.focus('source-option-' + Math.max(0,values.indexOf(this.sourceFilters[field])));
  };
  Catalog.prototype.closeSourceFilter = function () {
    var panel = this.sourceLayer && this.sourceLayer.querySelector('.source-filter-options'); if (!panel || panel.hidden) return false;
    panel.hidden = true; this.options.focus('source-filter-' + this.sourceFilterField); this.sourceFilterField = ''; return true;
  };
  Catalog.prototype.updateSources = function () {
    var self = this, sources = this.sourceLayer.querySelector('.catalog-sources'), data = this.sourceData, t = this.detail, f = this.sourceFilters;
    if (!sources || !data || !t) return;
    var preferences = this.options.preferences ? this.options.preferences() || {} : {};
    var downloadEnabled = preferences.downloadClient === 'qbittorrent' || preferences.downloadClient === 'aria2';
    var groups = window.FlickSourceModel.group(data.items || [],t.kind,f), visible = 0;
    if(this.torrentSources){
      var state=this.torrentSources;
      groups.forEach(function(group){
        group.items.forEach(function(item){var key=window.FlickSourceModel.hash(item);if(!Object.prototype.hasOwnProperty.call(state.order,key))state.order[key]=state.nextOrder++;});
        group.items.sort(function(a,b){return state.order[window.FlickSourceModel.hash(a)]-state.order[window.FlickSourceModel.hash(b)];});
      });
    }
    groups.forEach(function (group) { visible += group.items.length; });
    var total = (data.items || []).length, summary = this.sourceLayer.querySelector('.source-summary');
    if (summary) { summary.textContent = '· ' + (visible === total ? total : visible + ' / ' + total) + flickText(' 个种子'); summary.hidden = false; }
    Array.prototype.forEach.call(sources.querySelectorAll('[data-source-filter]'),function (button) {
      var field = button.getAttribute('data-source-filter'), label = { season:flickText('季'),episode:flickText('集'),quality:flickText('清晰度'),codec:flickText('编码'),release:flickText('版本'),provider:flickText('来源') }[field];
      button.innerHTML = sourceFilterMarkup(field, label + ' · ' + (f[field] === 'all' ? flickText('全部') : f[field]), self.e.bind(self));
      button.setAttribute('aria-pressed',f[field] !== 'all');
    });
    var sort = sources.querySelector('[data-focus="source-sort"]'); if (sort) sort.innerHTML = sourceFilterMarkup('sort', f.order === 'asc' ? flickText('集数正序') : flickText('集数倒序'), self.e.bind(self));
    var reset = sources.querySelector('[data-focus="source-reset"]'); if (reset) reset.innerHTML = sourceFilterMarkup('reset', flickText('重置筛选'), self.e.bind(self));
    this.visibleSources = [];
    sources.querySelector('.source-results').innerHTML = groups.map(function (group,index) {
      return '<section class="source-group"><div class="source-group-heading"><strong>' + self.e(group.label) + '</strong><span>' + group.items.length + flickText(' 个版本</span></div><div class="source-grid" data-focus-columns="2">') + group.items.map(function (item) {
        var i = self.visibleSources.length; self.visibleSources.push(item);
        var downloadPending = downloadEnabled && self.sourceDownloadPending(item,preferences.downloadClient);
        var counts=window.FlickSourceModel.countLabels(item),countHint=counts.hint?' title="'+self.e(counts.hint)+'"':'';
        var meta = [item.size ? self.e(item.size) : '', '<span class="source-card-seeders"'+countHint+'>' + self.e(counts.seeders) + '</span>', '<span class="source-card-peers"'+countHint+'>' + self.e(counts.peers) + '</span>', item.audio ? self.e(item.audio + flickText(' 声道')) : '', item.bitDepth ? self.e(item.bitDepth + ' bit') : ''].filter(function (v) { return !!v; }).join(' · ');
        var quality = String(item.quality || '').trim();
        if (/^(unknown|other|n\/?a|未标注|未知|其他|清晰度未知)$/i.test(quality)) quality = '';
        var tags = [item.pack ? flickText('合集') : '',item.codec,item.release].concat(item.providers || [item.provider]).filter(function (v) { return !!v; });
        var capture = window.FlickSourceModel.captureLabel(item);
        var captureTag = capture ? '<span class="source-card-tag-capture capture-' + capture.tone + '" title="' + self.e(capture.title) + '">' + self.e(capture.label) + '</span>' : '';
        var mediaTags = window.FlickSourceModel.mediaTags(item).map(function (tag) { return '<span class="source-card-tag-media">' + self.e(tag) + '</span>'; }).join('');
        return '<div class="source-card-shell' + (downloadEnabled ? ' has-download' : '') + '" data-source-shell="' + i + '"><button type="button" class="source-card focusable source-accent-' + sourceAccent(item.quality) + (quality ? ' has-quality' : '') + (mediaTags ? ' has-media-tags' : '') + '" data-focus="catalog-source-' + (self.torrentSources ? window.FlickSourceModel.hash(item) : i) + '" data-source="' + i + '"><span class="source-card-copy"><strong class="source-card-title" title="' + self.e(item.filename || item.title || flickText('未命名资源')) + '">' + self.e(item.title || item.filename || flickText('未命名资源')) + '</strong><span class="source-card-meta-row"><span class="source-card-meta">' + meta + '</span>' + (quality ? '<span class="source-card-quality" aria-hidden="true">' + self.e(quality) + '</span>' : '') + '</span><span class="source-card-tags">' + captureTag + mediaTags + tags.map(function (tag) { return '<span>' + self.e(tag) + '</span>'; }).join('') + '</span><span class="source-card-progress" data-source-progress hidden><span class="source-card-progress-label" data-source-progress-label></span><span class="progress-track"><span class="progress-value" data-source-progress-fill></span></span></span></span></button>' + (downloadEnabled ? '<button type="button" class="source-card-download focusable" data-focus="catalog-download-' + (self.torrentSources ? window.FlickSourceModel.hash(item) : i) + '" data-source-download="' + i + flickText('" aria-label="下载此种子"')+(downloadPending?' aria-busy="true"':'')+'>'+self.sourceDownloadMarkup(downloadPending)+'</button>' : '') + '</div>';
      }).join('') + '</div></section>';
    }).join('') || this.torrentEmptyCard(window.FlickSourceModel.emptySearchPresentation(data));
    Array.prototype.forEach.call(sources.querySelectorAll('[data-source]'),function (button) { button.onclick = function () {
      var selected = self.visibleSources[Number(this.getAttribute('data-source'))];
      self.playSourceItem(selected,this.getAttribute('data-focus'));
    }; });
    Array.prototype.forEach.call(sources.querySelectorAll('[data-source-download]'),function (button) { button.onclick = function () {
      var selected = self.visibleSources[Number(this.getAttribute('data-source-download'))];
      self.downloadSourceItem(selected,this);
    }; });
    if (this.paintSourceProgress) this.paintSourceProgress();
  };
  Catalog.prototype.sourceDownloadMarkup = function (busy) {
    return busy ? flickText('<span>正在提交…</span>') : flickText('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 17v3h16v-3"/></svg><span>下载</span>');
  };
  Catalog.prototype.sourceDownloadClient = function () {
    var preferences = this.options.preferences ? this.options.preferences() || {} : {};
    return preferences.downloadClient || '';
  };
  Catalog.prototype.sourceDownloadKey = function (item, client) {
    // Hash the actual submission magnet first (including base32 and case
    // normalization), falling back to the source ID when necessary.
    var hash = window.FlickSourceModel.hash({magnet:item.magnet}) || window.FlickSourceModel.hash(item);
    return String(client) + ':' + (hash || String(item.magnet || ''));
  };
  Catalog.prototype.sourceDownloadPending = function (item, client) {
    return !!(this.sourceDownloadRequests && this.sourceDownloadRequests[this.sourceDownloadKey(item,client)]);
  };
  Catalog.prototype.downloadSourceItem = function (selected, button) {
    if (!selected || !selected.magnet || !this.options.downloadMagnet) {
      if (this.options.toast) this.options.toast(flickText('此结果没有可提交的磁力链接'));
      return;
    }
    var self=this, client=this.sourceDownloadClient(), key=this.sourceDownloadKey(selected,client);
    var requests=this.sourceDownloadRequests || (this.sourceDownloadRequests=Object.create(null));
    if(requests[key])return;
    var original=button.innerHTML, operation={};
    requests[key]=operation;button.flickDownloadOperation=operation;
    if(button.setAttribute)button.setAttribute('aria-busy','true');
    button.innerHTML=this.sourceDownloadMarkup(true);
    function finished(error,result){
      if(requests[key]!==operation)return;
      delete requests[key];
      if(button.flickDownloadOperation===operation){
        delete button.flickDownloadOperation;
        if(button.removeAttribute)button.removeAttribute('aria-busy');
        button.innerHTML=original;
      }
      // Slow providers, filters and dialog returns can all replace the old
      // button. Restore any currently rendered button for this same operation.
      if(self.sourceDownloadClient()===client && self.sourceLayer && self.sourceLayer.querySelectorAll){
        Array.prototype.forEach.call(self.sourceLayer.querySelectorAll('[data-source-download]'),function(node){
          var item=(self.visibleSources||[])[Number(node.getAttribute('data-source-download'))];
          if(!item||self.sourceDownloadKey(item,client)!==key)return;
          node.removeAttribute('aria-busy');node.innerHTML=self.sourceDownloadMarkup(false);
        });
      }
      if(self.options.toast)self.options.toast(error?flickText('下载任务提交失败：')+flickText(error.message):flickText('已提交到')+(result&&result.client==='aria2'?'Aria2':'qBittorrent'));
    }
    try{this.options.downloadMagnet(selected.magnet,finished);}catch(error){finished(error);}
  };
  Catalog.prototype.playSourceItem = function (selected, returnFocus, resumeEntry) {
    if (!selected || !this.options.playMagnet || !this.detail) return;
    var t=this.detail,data=this.sourceData||{},identity=this.sourceIdentity||{};
    // A TV pack can have several history records for the same seed. Carry the
    // selected record separately from normal subtitle/playback metadata.
    var resumeTarget=t.kind==='tv'&&(selected.pack||selected.seriesPack)&&resumeEntry?{
      hash:resumeEntry.hash,fileId:resumeEntry.fileId||'',season:resumeEntry.season,episode:resumeEntry.episode
    }:null;
    var context={
      kind:t.kind,tmdbId:t.tmdbId,imdbId:data.imdbId || t.imdbId,originalLanguage:t.originalLanguage || '',
      title:t.originalTitle || t.title,displayTitle:t.title,posterUrl:t.posterUrl,backdropThumbnailUrl:t.backdropThumbnailUrl,year:t.year,score:t.score,
      season:selected.seriesPack ? 0 : selected.season || identity.season || (this.selectedEpisode || {}).season || 0,
      episode:selected.seriesPack ? 0 : selected.episode || identity.episode || (this.selectedEpisode || {}).episode || 0,
      episodeName:selected.seriesPack ? '' : (this.selectedEpisode || {}).episodeName || '',
      torrentRelease:{title:selected.title || '',filename:selected.filename || selected.title || '',quality:selected.quality || '',release:selected.release || '',provider:selected.provider || '',season:Number(selected.season)||0,episode:Number(selected.episode)||0}
    };
    if(resumeTarget)this.options.playMagnet(selected.magnet,returnFocus,context,resumeTarget);
    else this.options.playMagnet(selected.magnet,returnFocus,context);
  };
  Catalog.prototype.back = function () {
    if (!this.active) return false;
    if (this.platformBrowser && this.restoreFrame) return this.restoreFrame();
    if (!this.detail && !this.person) { if (this.view && this.view.searchOpen) { this.closeSearch(); return true; } if(this.view&&['section','filtered'].indexOf(this.view.mode)>=0)return this.closeTVHomeSection(); return false; }
    if (this.closeSourceFilter()) return true;
    if (this.closeSources()) return true;
    if ((this.frames || []).length && this.restoreFrame) return this.restoreFrame();
    if (this.externalReturn) {
      var externalBack = this.externalReturn; this.unmount(); externalBack(); return true;
    }
    this.cancel(); this.detail = null; this.person = null; this.detailMode(false); this.renderList(); this.root.scrollTop = this.view.scroll || 0;
    if (this.view.focus) this.options.focus(this.view.focus);
    return true;
  };
  Catalog.prototype.move = function (current,direction) {
    var scope = this.sourceOpen ? this.sourceLayer : this.root;
    if (this.active && !this.detail && !this.person && !this.platformBrowser && !this.sourceOpen && current.getAttribute('data-focus') === 'catalog-search-toggle') {
      if (direction === 'left') this.options.sidebar();
      else if (direction === 'down') {
        if (this.view.searchOpen) this.options.focus('catalog-query');
        else { var first = this.root.querySelector('.catalog-filter-row [aria-pressed="true"]') || this.root.querySelector('.catalog-filter-row .focusable') || this.root.querySelector('.catalog-grid .focusable') || this.root.querySelector('[data-focus="catalog-retry"]'); if (first) this.options.focus(first.getAttribute('data-focus')); }
      }
      return true;
    }
    if (!this.active || (!this.sourceOpen && !scope.contains(current))) return false;
    var self = this;
    function focusNode(node) { return node && self.options.focus(node.getAttribute('data-focus')); }
    function parentClass(node,name) { while (node && node !== scope) { if (node.classList && node.classList.contains(name)) return node; node = node.parentNode; } return null; }
    if (this.platformBrowser && !this.sourceOpen && this.movePlatformBrowser) return this.movePlatformBrowser(current,direction);
    function sourceControl(shell,download) {
      if (!shell || !shell.querySelector) return shell;
      return shell.querySelector(download?'[data-source-download]':'[data-source]') || shell.querySelector('.source-card') || shell;
    }
    function visualSourceRows(nodes) {
      var rows=[], fallback=Array.prototype.slice.call(nodes);
      if(fallback.some(function(node){return !node.getBoundingClientRect;})){
        for(var i=0;i<fallback.length;i+=4)rows.push(fallback.slice(i,i+4));
        return rows;
      }
      fallback.forEach(function(node){
        var top=node.getBoundingClientRect().top, last=rows[rows.length-1];
        if(!last||Math.abs(last[0].getBoundingClientRect().top-top)>3)rows.push([node]);
        else last.push(node);
      });
      return rows;
    }
    function sourceNearestX(node,nodes,fallbackIndex) {
      nodes=Array.prototype.slice.call(nodes||[]);
      if(!nodes.length)return null;
      if(!node.getBoundingClientRect||nodes.some(function(n){return !n.getBoundingClientRect;}))return nodes[Math.min(fallbackIndex||0,nodes.length-1)];
      var r=node.getBoundingClientRect(),x=r.left+r.width/2,selected=null,distance=Infinity;
      nodes.forEach(function(n){var b=n.getBoundingClientRect(),d=Math.abs(b.left+b.width/2-x);if(d<distance){distance=d;selected=n;}});
      return selected;
    }
    function sourceResumeTargets(){
      var section=scope.querySelector('[data-source-resume-section]'),row=scope.querySelector('.source-resume-row');
      return section&&!section.hidden&&row?row.querySelectorAll('.source-resume-item'):[];
    }
    function enterSourceResults(node,fallbackIndex){
      var resume=sourceResumeTargets();
      if(resume.length){focusNode(sourceNearestX(node,resume,fallbackIndex));return;}
      var grid=scope.querySelector('.source-results .source-grid')||scope.querySelector('.source-grid');
      if(grid&&grid.children.length){
        var first=Array.prototype.slice.call(grid.children,0,2).map(function(shell){return sourceControl(shell,false);});
        focusNode(sourceNearestX(node,first,fallbackIndex));
      }
    }
    function lastSourceFilter(node){
      var toolbar=scope.querySelector('.source-filterbar-tv')||scope.querySelector('.source-filterbar');
      if(!toolbar){self.options.focus('source-filter-quality');return;}
      var rows=visualSourceRows(toolbar.querySelectorAll('.focusable'));
      if(rows.length)focusNode(sourceNearestX(node,rows[rows.length-1],0));
    }
    if (this.person && !this.sourceOpen && this.movePerson) return this.movePerson(current,direction);
    if (this.sourceOpen && this.sourceMode === 'online' && this.moveOnline(current,direction)) return true;
    var tvHomeRail=parentClass(current,'tv-home-rail');
    if(tvHomeRail){
      var rails=this.root.querySelectorAll('.tv-home-rail'),railIndex=Array.prototype.indexOf.call(rails,tvHomeRail),railNodes=tvHomeRail.querySelectorAll('.focusable'),railPosition=Array.prototype.indexOf.call(railNodes,current);
      if(direction==='left'||direction==='right'){
        var side=window.FlickFocusModel.adjacent(railPosition,railNodes.length,direction);
        if(side>=0)focusNode(railNodes[side]);else if(direction==='left'&&railPosition===0)this.options.sidebar();
      }else if(direction==='up'){
        if(railIndex>0){var above=rails[railIndex-1].querySelectorAll('.focusable');focusNode(above[Math.min(railPosition,above.length-1)]);}
        else { var filterRows=this.root.querySelectorAll('.catalog-filter-row'),lastFilter=filterRows.length&&filterRows[filterRows.length-1].querySelector('[aria-pressed="true"]');this.options.focus(lastFilter?lastFilter.getAttribute('data-focus'):this.view.searchOpen?'catalog-query':'catalog-search-toggle'); }
      }else if(direction==='down'){
        if(railIndex+1<rails.length){var below=rails[railIndex+1].querySelectorAll('.focusable');focusNode(below[Math.min(railPosition,below.length-1)]);}
        else if(this.kind==='movie'){var movieGrid=this.root.querySelector('.card-grid.catalog-grid'),firstRow=movieGrid&&Array.prototype.slice.call(movieGrid.children,0,Number(movieGrid.getAttribute('data-focus-columns'))||5);if(firstRow&&firstRow.length)focusNode(sourceNearestX(current,firstRow,railPosition));else focusNode(this.root.querySelector('.catalog-notice .focusable'));}
        else if(this.tvHome.nextIndex<TV_HOME_SECTIONS.length){this.tvHome.pendingDown={from:current.getAttribute('data-focus'),index:railPosition};this.loadTVHomeBatch();}
      }
      return true;
    }
    var optionPanel = scope.querySelector('.source-filter-options');
    if (optionPanel && !optionPanel.hidden) {
      var choices = optionPanel.querySelectorAll('.focusable'), selected = Array.prototype.indexOf.call(choices,current);
      if(selected>=0){
        var optionRows=visualSourceRows(choices),optionRowIndex=-1;
        for(var ri=0;ri<optionRows.length;ri++){if(optionRows[ri].indexOf(current)>=0){optionRowIndex=ri;break;}}
        var optionRow=optionRows[optionRowIndex],optionCol=optionRow.indexOf(current);
        if(direction==='left'||direction==='right')focusNode(optionRow[optionCol+(direction==='left'?-1:1)]);
        else {
          var adjacentRow=optionRows[optionRowIndex+(direction==='up'?-1:1)];
          if(adjacentRow)focusNode(sourceNearestX(current,adjacentRow,optionCol));
          else if(direction==='up')this.closeSourceFilter();
          else if(direction==='down')enterSourceResults(current,optionCol);
        }
        return true;
      }
    }
    var sourceHeading = this.sourceOpen && this.sourceMode === 'torrent' && parentClass(current,'source-heading');
    if (sourceHeading) {
      var headingButtons = Array.prototype.filter.call(sourceHeading.querySelectorAll('.focusable'),function (node) { return !node.disabled && (node.offsetWidth || node.offsetHeight); });
      if (direction === 'left' || direction === 'right') {
        var headingIndex = Array.prototype.indexOf.call(headingButtons,current);
        focusNode(headingButtons[headingIndex + (direction === 'left' ? -1 : 1)]);
      } else {
        var headingTargets = Array.prototype.filter.call(scope.querySelectorAll(direction === 'up' ? '.source-header-actions .focusable' : '.source-filterbar .focusable'),function (node) { return !node.disabled && (node.offsetWidth || node.offsetHeight); }).map(function (node) { return {value:node,rect:node.getBoundingClientRect()}; });
        if (direction === 'down' && headingTargets.length) {
          var headingFirstRow = Math.min.apply(Math,headingTargets.map(function (target) { return target.rect.top; }));
          headingTargets = headingTargets.filter(function (target) { return Math.abs(target.rect.top-headingFirstRow) < 2; });
        }
        focusNode(window.FlickFocusModel.nearest(current.getBoundingClientRect(),headingTargets,direction));
      }
      return true;
    }
    var sourceToolbar = parentClass(current,'source-filterbar-tv')||parentClass(current,'source-filterbar');
    if (sourceToolbar && this.sourceMode==='torrent') {
      var toolbarRows=visualSourceRows(sourceToolbar.querySelectorAll('.focusable')),toolbarRowIndex=-1;
      for(var tri=0;tri<toolbarRows.length;tri++){if(toolbarRows[tri].indexOf(current)>=0){toolbarRowIndex=tri;break;}}
      if(toolbarRowIndex<0)return true;
      var toolbarRow=toolbarRows[toolbarRowIndex],toolbarCol=toolbarRow.indexOf(current);
      if(direction==='left'||direction==='right')focusNode(toolbarRow[toolbarCol+(direction==='left'?-1:1)]);
      else {
        var nextRow=toolbarRows[toolbarRowIndex+(direction==='up'?-1:1)];
        if(nextRow)focusNode(sourceNearestX(current,nextRow,toolbarCol));
        else if(direction==='up')this.options.focus('source-refresh');
        else if(direction==='down'){
          if(optionPanel&&!optionPanel.hidden){var rows=visualSourceRows(optionPanel.querySelectorAll('.focusable'));if(rows.length){focusNode(sourceNearestX(current,rows[0],toolbarCol));return true;}}
          enterSourceResults(current,toolbarCol);
        }
      }
      return true;
    }
    var sourceGrid = parentClass(current,'source-grid');
    if (sourceGrid) {
      var sourceCards = sourceGrid.children, sourceShell = parentClass(current,'source-card-shell') || current;
      var sourceIndex = Array.prototype.indexOf.call(sourceCards,sourceShell), downloadAction=!!(current.hasAttribute&&current.hasAttribute('data-source-download'));
      if(direction==='left'&&downloadAction){focusNode(sourceControl(sourceShell,false));return true;}
      if(direction==='right'&&!downloadAction&&sourceShell.querySelector){var ownDownload=sourceShell.querySelector('[data-source-download]');if(ownDownload){focusNode(ownDownload);return true;}}
      var sourceNext = window.FlickFocusModel.grid(sourceIndex,sourceCards.length,2,direction);
      if (sourceNext >= 0) focusNode(sourceControl(sourceCards[sourceNext],downloadAction&&(direction==='up'||direction==='down')));
      else if (direction === 'up' || direction === 'down') {
        var grids = scope.querySelectorAll('.source-grid'), gridIndex = Array.prototype.indexOf.call(grids,sourceGrid), nextGrid = grids[gridIndex + (direction === 'up' ? -1 : 1)];
        if (nextGrid) focusNode(sourceControl(nextGrid.children[direction === 'up' ? Math.max(0,nextGrid.children.length - 2 + sourceIndex % 2) : Math.min(sourceIndex % 2,nextGrid.children.length - 1)] || nextGrid.children[0],downloadAction));
        else if (direction === 'up') {
          var quickSection=scope.querySelector('[data-source-resume-section]'),quickRow=scope.querySelector('.source-resume-row');
          var quickItems=quickSection&&!quickSection.hidden&&quickRow?Array.prototype.slice.call(quickRow.querySelectorAll('.source-resume-item')).map(function(node){return{value:node,rect:node.getBoundingClientRect()};}):[];
          if(quickItems.length)focusNode(sourceNearestX(current,quickItems.map(function(entry){return entry.value;}),sourceIndex%2));
          else if(this.sourceMode==='torrent')lastSourceFilter(current);
          else this.options.focus('source-refresh');
        }
      }
      return true;
    }
    var resumeRow = parentClass(current,'source-resume-row');
    if (resumeRow) {
      var resumeItems=resumeRow.querySelectorAll('.source-resume-item'),resumeIndex=Array.prototype.indexOf.call(resumeItems,current);
      if(direction==='left'||direction==='right'){
        var resumeNext=window.FlickFocusModel.adjacent(resumeIndex,resumeItems.length,direction);
        if(resumeNext>=0)focusNode(resumeItems[resumeNext]);
      }else if(direction==='up'){
        lastSourceFilter(current);
      }else if(direction==='down'){
        var firstGrid=scope.querySelector('.source-results .source-grid')||scope.querySelector('.source-grid');
        if(firstGrid&&firstGrid.children.length)focusNode(sourceControl(firstGrid.children[0],false));
      }
      return true;
    }
    if (this.sourceOpen) {
      if (!scope.contains(current)) { this.options.focus('catalog-source-close'); return true; }
      var bounds = current.getBoundingClientRect();
      var candidates = Array.prototype.filter.call(scope.querySelectorAll('.focusable'), function (node) {
        if (node === current || node.disabled || !(node.offsetWidth || node.offsetHeight)) return false;
        for (var parent = node; parent && parent !== scope; parent = parent.parentNode) if (parent.hidden) return false;
        return true;
      }).map(function (node) { return { value: node, rect: node.getBoundingClientRect() }; });
      focusNode(window.FlickFocusModel.nearest(bounds,candidates,direction));
      return true;
    }
    if (!this.detail) {
      if (current.getAttribute('data-focus') === 'catalog-tv-section-back') {
        if (direction === 'down') {
          var sectionNext = this.view.searchOpen ? this.root.querySelector('[data-focus="catalog-query"]') : this.root.querySelector('.catalog-grid .focusable');
          if (!sectionNext) sectionNext = this.root.querySelector('.catalog-notice .focusable');
          if (sectionNext) focusNode(sectionNext);
        } else if (direction === 'left') this.options.sidebar();
        else if (direction === 'up' || direction === 'right') this.options.focus('catalog-search-toggle');
        return true;
      }
      var grid = parentClass(current,'catalog-grid');
      if (grid) {
        var cards = grid.children, index = Array.prototype.indexOf.call(cards,current), columns = Number(grid.getAttribute('data-focus-columns')) || 5, target = window.FlickFocusModel.grid(index,cards.length,columns,direction);
        if (target >= 0) focusNode(cards[target]);
        else if (direction === 'left' && index % columns === 0) this.options.sidebar();
        else if (direction === 'up') {
          if (this.view.mode === 'section') {
            var sectionUp = this.view.searchOpen ? this.root.querySelector('[data-focus="catalog-query"]') : this.root.querySelector('[data-focus="catalog-tv-section-back"]');
            if (sectionUp) focusNode(sectionUp); else this.options.focus('catalog-search-toggle');
          } else {var resume=this.root.querySelector('.home-continue-rail');if(resume)focusNode(sourceNearestX(current,resume.querySelectorAll('.focusable'),index));else this.options.focus('catalog-category-' + this.view.category);}
        }
        else if (direction === 'down' && this.view.hasMore && !this.loadError) {
          if (!this.loading) this.load(true, false);
          this.pendingDown = { from: current.getAttribute('data-focus'), index: index + columns };
        }
        else if (direction === 'down' && this.loadError) this.options.focus('catalog-retry');
        return true;
      }
      var search = parentClass(current,'catalog-search'), filterRow = parentClass(current,'catalog-filter-row');
      if (search) {
        if (current.getAttribute('data-focus') === 'catalog-query') this.finishSearchEditing();
        var searchNodes = Array.prototype.filter.call(search.querySelectorAll('.focusable'),function(node){return !node.hidden;}), searchPosition = Array.prototype.indexOf.call(searchNodes,current);
        if (direction === 'left' || direction === 'right') {
          var searchNext = searchPosition + (direction === 'left' ? -1 : 1);
          if (searchNodes[searchNext]) focusNode(searchNodes[searchNext]);
          else if (direction === 'left') this.options.sidebar();
        } else if (direction === 'up') {
          var sectionReturn = this.view.mode === 'section' && this.root.querySelector('[data-focus="catalog-tv-section-back"]');
          if (sectionReturn) focusNode(sectionReturn); else this.options.focus('catalog-search-toggle');
        }
        else if (direction === 'down') {
          var firstFilter = this.root.querySelector('.catalog-filter-row .focusable');
          if (firstFilter) focusNode(firstFilter);
          else {
            var firstResult = this.root.querySelector('.catalog-grid .focusable') || this.root.querySelector('.catalog-notice .focusable') || this.root.querySelector('[data-focus="catalog-search"]');
            if (firstResult) focusNode(firstResult);
          }
        }
        return true;
      }
      if (filterRow) {
        var rows = this.root.querySelectorAll('.catalog-filter-row'), rowIndex = Array.prototype.indexOf.call(rows,filterRow);
        var nodes = filterRow.querySelectorAll('.focusable'), pos = Array.prototype.indexOf.call(nodes,current);
        if (direction === 'left' || direction === 'right') {
          var next = pos + (direction === 'left' ? -1 : 1);
          if (nodes[next]) focusNode(nodes[next]);
          else if (direction === 'left' && rowIndex === 0) this.options.sidebar();
          else if (direction === 'left' && rowIndex > 0) {
            var providers = rows[rowIndex - 1].querySelectorAll('.focusable');
            focusNode(providers[Math.min(pos,providers.length - 1)]);
          }
        } else if (direction === 'up') {
          if (rowIndex === 0) this.options.focus(this.view.searchOpen ? 'catalog-query' : 'catalog-search-toggle');
          else {
            var above = rows[rowIndex - 1].querySelectorAll('.focusable');
            var provider = rows[rowIndex - 1].querySelector('[data-provider="' + (this.view.provider || 'all') + '"]');
            focusNode(provider || above[0]);
          }
        } else if (direction === 'down') {
          if (rows[rowIndex + 1]) {
            var below = rows[rowIndex + 1].querySelectorAll('.focusable');
            var category = rows[rowIndex + 1].querySelector('[data-category="' + this.view.category + '"]');
            focusNode(category || below[0]);
          } else {
            var first = this.root.querySelector('.home-continue-rail .focusable') || this.root.querySelector('.catalog-grid .focusable') || this.root.querySelector('.catalog-notice .focusable');
            if (first) focusNode(first);
          }
        }
        return true;
      }
      if (current.getAttribute('data-focus') === 'catalog-load-more') {
        if (direction === 'up') { var all = this.root.querySelectorAll('.catalog-grid .focusable'); if (all.length) focusNode(all[all.length-1]); } else if (direction === 'left') this.options.sidebar();
        return true;
      }
      if (current.getAttribute('data-focus') === 'catalog-retry') {
        if (direction === 'up') { var filter = this.root.querySelector('.catalog-filter-row [aria-pressed="true"]') || this.root.querySelector('.catalog-filter-row .focusable'); if (filter) focusNode(filter); else this.options.focus(this.view.searchOpen ? 'catalog-query' : 'catalog-search-toggle'); }
        else if (direction === 'left') this.options.sidebar();
        return true;
      }
    } else {
      var detailFocus = current.getAttribute('data-focus');
      var castFirst = this.root.querySelector('.catalog-cast-row .focusable');
      var castTarget = this.castFocus && this.root.querySelector('[data-focus="' + this.castFocus + '"]') || castFirst;
      var platformTarget = this.platformFocus && this.root.querySelector('[data-focus="' + this.platformFocus + '"]') || this.root.querySelector('.catalog-platforms .focusable');
      var selectedEpisodeMode = this.root.querySelector('.catalog-episode-source-modes [aria-pressed="true"]');
      var selectedEpisodeView = this.root.querySelector('.catalog-episode-view-modes [aria-pressed="true"]');
      var selectedSeason = this.root.querySelector('.catalog-seasons [aria-pressed="true"]') || this.root.querySelector('.catalog-seasons .focusable');
      var firstEpisode = this.root.querySelector('.catalog-episode-grid .focusable');
      var recommendation = this.recommendationFocus && this.root.querySelector('[data-focus="' + this.recommendationFocus + '"]') || this.root.querySelector('.recommendation-row .focusable') || this.root.querySelector('[data-focus="recommendations-retry"]');
      var collection = this.collectionFocus && this.root.querySelector('[data-focus="' + this.collectionFocus + '"]') || this.root.querySelector('.collection-row .focusable') || this.root.querySelector('[data-focus="collection-retry"]');
      var overview = this.root.querySelector('[data-focus="catalog-overview-toggle"]'); if(overview&&overview.hidden)overview=null;
      var primaryAction = this.root.querySelector('[data-focus="catalog-release-notice"]') || this.root.querySelector('[data-focus="catalog-watch"]') || this.root.querySelector('[data-focus="catalog-online"]') || this.root.querySelector('[data-focus="catalog-find"]') || this.root.querySelector('[data-focus="catalog-no-episodes"]');
      var action = this.root.querySelector('[data-focus="' + (this.detailActionFocus || '') + '"]') || primaryAction;
      var lower = selectedEpisodeMode || selectedEpisodeView || selectedSeason || firstEpisode || platformTarget || castTarget || collection || recommendation;
      var beforeCollection = castTarget || platformTarget || this.root.querySelector('[data-focus="' + this.lastEpisodeFocus + '"]') || firstEpisode || selectedSeason || selectedEpisodeView || action;
      if (this.moveDetailPlatforms && this.moveDetailPlatforms(current,direction,selectedSeason,selectedEpisodeView || selectedEpisodeMode,action,castTarget || collection || recommendation)) return true;
      if (this.moveCollection && this.moveCollection(current,direction,beforeCollection,recommendation)) return true;
      if (this.moveRecommendation && this.moveRecommendation(current,direction,collection || beforeCollection)) return true;
      if (detailFocus === 'catalog-release-notice' || detailFocus === 'catalog-find' || detailFocus === 'catalog-online' || detailFocus === 'catalog-watch' || detailFocus==='catalog-no-episodes') {
        this.detailActionFocus = detailFocus;
        if (direction === 'down') focusNode(lower);
        else if (direction === 'up') { if (overview) focusNode(overview); else this.focusDetailBack(); }
        else if (direction === 'left' || direction === 'right') {
          var actions = this.root.querySelectorAll('.catalog-detail-actions .focusable'), actionIndex = Array.prototype.indexOf.call(actions,current);
          focusNode(actions[actionIndex + (direction === 'left' ? -1 : 1)]);
        }
        return true;
      }
      if (detailFocus === 'catalog-overview-toggle') {
        if (direction === 'up') this.focusDetailBack();
        else if (direction === 'down') focusNode(action);
        return true;
      }
      if (detailFocus === 'catalog-back') {
        if (direction === 'down') focusNode(primaryAction || this.root.querySelector('[data-focus="catalog-detail-retry"]'));
        return true;
      }
      if (detailFocus === 'catalog-detail-retry') {
        if (direction === 'up') this.focusDetailBack();
        return true;
      }
      var actors = parentClass(current,'catalog-cast-row');
      if (actors) {
        this.castFocus = detailFocus;
        var people = actors.children, personIndex = Array.prototype.indexOf.call(people,current);
        if (direction === 'left' || direction === 'right') {
          var person = people[personIndex + (direction === 'left' ? -1 : 1)];
          if (person) { this.castFocus = person.getAttribute('data-focus'); focusNode(person); }
        } else if (direction === 'up') {
          var episodeTarget = this.lastEpisodeFocus && this.root.querySelector('[data-focus="' + this.lastEpisodeFocus + '"]');
          var allEpisodes = this.root.querySelectorAll('.catalog-episode-grid .focusable');
          focusNode(platformTarget || episodeTarget || allEpisodes[Math.max(0,allEpisodes.length - 2)] || selectedSeason || selectedEpisodeView || selectedEpisodeMode || action);
        } else if (direction === 'down') focusNode(collection || recommendation);
        return true;
      }
      var episodeToolbar = parentClass(current,'catalog-episode-heading');
      if (episodeToolbar) {
        var toolbarChoices=episodeToolbar.querySelectorAll('.focusable'),toolbarIndex=Array.prototype.indexOf.call(toolbarChoices,current);
        if(direction==='left'||direction==='right')focusNode(toolbarChoices[toolbarIndex+(direction==='left'?-1:1)]);
        else if(direction==='up')focusNode(parentClass(current,'catalog-episode-view-modes')?selectedEpisodeMode||action:action);
        else if(direction==='down')focusNode(selectedSeason||firstEpisode||platformTarget||castTarget||recommendation);
        return true;
      }
      var episodes = parentClass(current,'catalog-episode-grid'), seasons = parentClass(current,'catalog-seasons');
      var episodeModes = parentClass(current,'catalog-episode-source-modes');
      var episodeViewModes = parentClass(current,'catalog-episode-view-modes');
      if (episodeModes) {
        var modeChoices=episodeModes.querySelectorAll('[data-episode-playback-mode]'),modeIndex=Array.prototype.indexOf.call(modeChoices,current);
        if(direction==='left'||direction==='right')focusNode(modeChoices[modeIndex+(direction==='left'?-1:1)]);
        else if(direction==='up')focusNode(action);
        else if(direction==='down')focusNode(selectedEpisodeView||selectedSeason||firstEpisode||platformTarget||castTarget||recommendation);
        return true;
      }
      if (episodeViewModes) {
        var viewChoices=episodeViewModes.querySelectorAll('.focusable'),viewIndex=Array.prototype.indexOf.call(viewChoices,current);
        if(direction==='left'||direction==='right')focusNode(viewChoices[viewIndex+(direction==='left'?-1:1)]);
        else if(direction==='up')focusNode(selectedEpisodeMode||action);
        else if(direction==='down')focusNode(selectedSeason||firstEpisode||platformTarget||castTarget||recommendation);
        return true;
      }
      if (episodes) {
        this.lastEpisodeFocus = detailFocus;
        var eps = episodes.children, at = Array.prototype.indexOf.call(eps,current), columns = 2;
        if (episodes.classList && episodes.classList.contains('is-compact') && eps.length && eps[0].getBoundingClientRect) {
          var firstTop = eps[0].getBoundingClientRect().top;
          columns = 0;
          for (var columnIndex = 0; columnIndex < eps.length; columnIndex++) {
            if (Math.abs(eps[columnIndex].getBoundingClientRect().top - firstTop) > 2) break;
            columns += 1;
          }
          columns = Math.max(1,columns);
        }
        var to = window.FlickFocusModel.grid(at,eps.length,columns,direction);
        if (to >= 0) focusNode(eps[to]);
        else if (direction === 'up') focusNode(selectedSeason || selectedEpisodeView || selectedEpisodeMode || action);
        else if (direction === 'down') focusNode(platformTarget || castTarget || collection || recommendation);
        return true;
      }
      if (seasons) {
        var choices = seasons.children, n = Array.prototype.indexOf.call(choices,current);
        if (direction === 'left' || direction === 'right') focusNode(choices[n + (direction === 'left' ? -1 : 1)]);
        else if (direction === 'down') focusNode(firstEpisode || this.root.querySelector('[data-focus="catalog-season-retry"]') || platformTarget || castTarget || recommendation);
        else if (direction === 'up') focusNode(selectedEpisodeView || selectedEpisodeMode || action);
        return true;
      }
      if (detailFocus === 'catalog-season-retry') {
        if (direction === 'up') focusNode(selectedSeason || overview || action);
        else if (direction === 'down') focusNode(platformTarget || castTarget);
        return true;
      }
      // Detail owns its whole focus graph; never escape into hidden navigation.
      return true;
    }
    return false;
  };
  window.FlickCatalog = Catalog;
  Catalog.TV_HOME_ROW_LIMIT = TV_HOME_ROW_LIMIT;
  Catalog.TV_HOME_MORE_THRESHOLD = TV_HOME_MORE_THRESHOLD;
}());

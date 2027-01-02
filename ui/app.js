/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
(function () {
  'use strict';
  var Selection = window.FlickSelection;
  var Loading = window.FlickLoading;
  var WatchMark = window.FlickPosterWatchMark, watchedPosterIndex=Object.create(null);
  var state = { page: 'movies', libraryMode: 'continue', libraryType: 'all', libraryManage: false, librarySelection: {}, transferManage: false, transferSelection: {}, library: [], transfers: [], focused: 'nav-movies', pageScroll: {}, libraryScroll: {}, torrentInput: '', dialogReturnFocus: '', capabilities: {}, preferences: {}, downloaders: {}, downloaderSaving: false, downloaderQueue: [], downloaderStatus: '', dialog: false, busy: false, resolveGeneration: 0 };
  var stage = document.getElementById('stage'), content = document.getElementById('page-content'), dialog = document.getElementById('dialog-layer');
  var desktopHost = window.FlickDesktop === true, desktopLayout;
  var sourceHold = null;
  var toastTimer, wheelTimer, libraryRequestRevision = 0, focusedNode = null, contentFocus = {}, interactionRevision = 0, sidebarEntry = null, sidebarCardFocus = {};
  var scrollRegions = ['settings-pane', 'source-filter-options', 'source-resume-row', 'torrent-source-controls', 'torrent-source-scroll', 'nav-list', 'catalog-sources', 'catalog-platform-row', 'catalog-platform-tabs', 'catalog-cast-row', 'catalog-seasons', 'recommendation-row', 'collection-row', 'file-choices', 'source-action-scroll', 'menu-body', 'tv-home-rail', 'catalog-provider-rail', 'page-content'];
  function escape(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function tmdbArtworkURL(source) {
    return window.FlickMediaPresentation.tmdbImageURL(source,state.preferences.tmdbConnection);
  }
  var tmdbStatus=null,tmdbStatusTimer=0,tmdbStatusBusy=false,tmdbTestBusy=false,tmdbStatusLast=0,tmdbFallbackNotice='';
  function tmdbRouteLabel(route,provider){ return route==='proxy'?(provider==='skaz'?flickText('Skaz 代理'):provider==='cub'?flickText('CUB 代理'):flickText('代理')):flickText('官方直连'); }
  function paintTMDBStatus(){
    var node=content.querySelector('[data-tmdb-connection-status]');
    if(!node)return;
    if(tmdbTestBusy){node.textContent=flickText('正在测试连接…');return;}
    function label(st){return !st||st.state==='unknown'?flickText('尚未连接'):st.state==='failed'?flickText('连接失败'):tmdbRouteLabel(st.active,st.provider)+(st.fallback?flickText('（已自动切换）'):'');}
    node.textContent=tmdbStatus?flickText('数据：')+label(tmdbStatus.api)+flickText('　图片：')+label(tmdbStatus.image):flickText('等待连接检测');
  }
  function refreshTMDBStatus(force){
    if(document.hidden||tmdbStatusBusy||tmdbTestBusy)return;
    if(tmdbStatusTimer)window.clearTimeout(tmdbStatusTimer);
    tmdbStatusTimer=window.setTimeout(function(){
      tmdbStatusTimer=0;tmdbStatusBusy=true;tmdbStatusLast=Date.now();
      request('/api/catalog/connection','GET',null,function(error,result){
        tmdbStatusBusy=false;if(tmdbTestBusy||error||!result||!result.api||!result.image)return;
        tmdbStatus=result;paintTMDBStatus();
        var active=[result.api,result.image].filter(function(st){return st.state==='ok'&&st.fallback;}).map(function(st){return st.active;});
        var failure=result.api.state==='failed'?flickText('数据'):result.image.state==='failed'?flickText('图片'):'';
        var signature=active.join(',')+(failure?'|'+failure:'');
        if(signature&&signature!==tmdbFallbackNotice&&state.page!=='settings'&&!(player&&player.item)){
          toast(failure?'TMDB '+failure+flickText('连接失败，可在设置中测试连接'):flickText('TMDB 连接已自动切换至')+tmdbRouteLabel(active[0]));
        }
        tmdbFallbackNotice=signature;
      });
    },force?0:Math.max(80,5000-(Date.now()-tmdbStatusLast)));
  }
  document.addEventListener('load',function(event){var node=event.target;if(node&&node.tagName==='IMG'&&String(node.getAttribute('src')||'').indexOf('/api/catalog/artwork/')===0)refreshTMDBStatus(false);},true);
  document.addEventListener('error',function(event){var node=event.target;if(node&&node.tagName==='IMG'&&String(node.getAttribute('src')||'').indexOf('/api/catalog/artwork/')===0)refreshTMDBStatus(false);},true);
  function request(path, method, payload, done) {
    var xhr = new XMLHttpRequest(), finished = false;
    function finish(error, value) { if (finished) return; finished = true; done(error, value); if(path.indexOf("/api/catalog/")===0&&path!=="/api/catalog/connection"&&path!=="/api/catalog/source-providers")refreshTMDBStatus(false); }
    xhr.open(method || 'GET', path, true); xhr.timeout = path === '/api/torrent/media-info' ? 65000 : path === '/api/torrent/resolve' && payload && payload.purpose==='media-info' ? 65000 : path.indexOf('/api/player/smart-skip?') === 0 ? 5000 : path.indexOf('/api/phone-input') === 0 ? 10000 : path === '/api/history' ? 12000 : path === '/api/transfers' ? 8000 : 75000;
    if(window.FlickI18n) xhr.setRequestHeader('X-Flick-Language',window.FlickI18n.locale());
    if (payload != null) xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onload = function () {
      var value; try { value = JSON.parse(xhr.responseText); } catch (_) {}
      if (xhr.status >= 200 && xhr.status < 300) finish(null, value);
      else {
        var error = new Error((value && value.error) || xhr.responseText.slice(0, 180) || 'HTTP ' + xhr.status);
        error.status = xhr.status; error.code = value && value.code;
        error.upstreamStatus = Number(value && value.upstreamStatus) || 0;
        error.attempts = Number(value && value.attempts) || 0;
        error.retryAfter = Number(xhr.getResponseHeader('Retry-After') || (value && value.retryAfter)) || 0;
        finish(error);
      }
    };
    xhr.onerror = function () { var error=new Error(flickText('网络连接失败，请重试'));error.code='connection';finish(error); };
    xhr.ontimeout = function () { var error=new Error(flickText('请求超时，请重试'));error.code='timeout';finish(error); };
    xhr.send(payload == null ? null : JSON.stringify(payload));
    return xhr;
  }
  var libraryArtScheduled=false,libraryArt=window.FlickLibraryArtwork;
  var artworkPainter=new libraryArt.Painter({now:Date.now,createImage:function(){return document.createElement('img');},setTimer:function(fn,ms){return window.setTimeout(fn,ms);},clearTimer:function(id){window.clearTimeout(id);},rescan:scheduleLibraryArtwork});
  var artworkLoader=new libraryArt.Loader({request:function(path,done){var xhr=request(path,'GET',null,done);xhr.timeout=15000;return xhr;},paint:function(row,url){artworkPainter.paint(row,tmdbArtworkURL(url));},rescan:scheduleLibraryArtwork});
  function scheduleLibraryArtwork(){
    if(libraryArtScheduled)return;
    libraryArtScheduled=true;
    (window.requestAnimationFrame||function(fn){window.setTimeout(fn,16);})(function(){
      libraryArtScheduled=false;
      if(document.hidden||state.page!=='library'||state.libraryMode!=='continue'||state.dialog||(catalog&&catalog.active)||(player&&player.item))return;
      var rows=[];
      Array.prototype.forEach.call(content.querySelectorAll('[data-episode-art]'),function(node){
        if(libraryArt.visibleIn(content,node))rows.push({key:node.getAttribute('data-episode-art'),node:node});
      });
      artworkLoader.scan(rows);
    });
  }
  content.addEventListener('scroll',scheduleLibraryArtwork);
  window.addEventListener('resize',scheduleLibraryArtwork);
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
    // The artwork scales within a stationary card. Scroll enough for the
    // outer shadow of that artwork as well as the untransformed button.
    var posterCard = node.classList && (node.classList.contains('catalog-card') || node.classList.contains('catalog-tv-more-card') || (node.classList.contains('media-card') && ancestor(node,'library-grid',content)));
    for (var container = node.parentNode; container && container !== stage; container = container.parentNode) {
      if (!container.classList || !scrollRegions.some(function (name) { return container.classList.contains(name); })) continue;
      var itemRect = node.getBoundingClientRect(), viewRect = container.getBoundingClientRect();
      var scaleY = viewRect.height / container.offsetHeight || 1, scaleX = viewRect.width / container.offsetWidth || 1;
      var marginY = (posterCard ? 12 : 10) * scaleY, marginX = (posterCard ? 10 : 6) * scaleX;
      if (container.scrollHeight > container.clientHeight) {
        var revealTop=itemRect.top;
        if(container===content){
          // Vertical navigation between home shelves must expose the shelf
          // heading as well as the focused poster. Keep the ordinary card
          // fallback for a viewport too short to fit both.
          var section=ancestor(node,'catalog-tv-home-section',content);
          var heading=section&&section.querySelector('header h2');
          if(!heading&&posterCard){var grid=ancestor(node,'card-grid',content),divider=grid&&container.querySelector('.home-continue-divider h2');if(grid&&divider&&grid.classList.contains('catalog-grid')&&Array.prototype.indexOf.call(grid.children,node)>=0&&Array.prototype.indexOf.call(grid.children,node)<(Number(grid.getAttribute('data-focus-columns'))||5))heading=divider;}
          if(heading&&!heading.hidden){var headingRect=heading.getBoundingClientRect();if(headingRect.height>0&&headingRect.top<=itemRect.top&&itemRect.bottom-headingRect.top+2*marginY<=viewRect.height)revealTop=headingRect.top;}
        }
        if (revealTop < viewRect.top + marginY) container.scrollTop -= (viewRect.top + marginY - revealTop) / scaleY;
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
    if(sidebarEntry&&node.getAttribute("data-focus")!==sidebarEntry.anchor)sidebarEntry=null;
    if (focusedNode && focusedNode !== node) {
      focusedNode.classList.remove('is-focused');
      var oldTimeline = ancestor(focusedNode, 'player-timeline', null);
      if (oldTimeline) oldTimeline.classList.remove('is-seek-focused');
      var oldRow = ancestor(focusedNode, 'file-choice', null);
      if (oldRow) oldRow.classList.remove('has-focused-control');
    }
    focusedNode = node;
    state.focused = node.getAttribute('data-focus');
    if (content.contains(node) && state.focused) {
      contentFocus[state.page] = state.focused;
      var entryCard=(state.page==='movies'||state.page==='shows')?node.classList.contains('catalog-card')&&(node.hasAttribute('data-tmdb-id')||node.hasAttribute('data-home-resume'))&&ancestor(node,'catalog-browser',content):
        state.page==='library'?node.classList.contains('media-card')&&ancestor(node,'library-grid',content):
        state.page==='transfers'?node.classList.contains('transfer-row'):false;
      if(entryCard)sidebarCardFocus[state.page]=state.focused;
    }
    node.classList.add('is-focused');
    var timeline = ancestor(node, 'player-timeline', null);
    if (timeline) timeline.classList.add('is-seek-focused');
    var row = ancestor(node, 'file-choice', null);
    if (row) row.classList.add('has-focused-control');
    try { node.focus({ preventScroll: true }); } catch (_) { node.focus(); }
    reveal(node);
    var pane=ancestor(node,'settings-pane',content);
    if(pane){
      var controls=focusables(pane), bounds=pane.getBoundingClientRect(), r=node.getBoundingClientRect(), scale=bounds.height/pane.offsetHeight||1;
      if(node===controls[0] && r.bottom+(pane.scrollTop+10)*scale<=bounds.bottom) pane.scrollTop=0;
      if(node===controls[controls.length-1] && node!==controls[0] && r.top-(pane.scrollHeight-pane.clientHeight-pane.scrollTop+10)*scale>=bounds.top) pane.scrollTop=pane.scrollHeight-pane.clientHeight;
    }
    var resultPane=ancestor(node,'torrent-source-scroll',stage);
    if(resultPane){
      // Preserve real first/last boundaries without measuring every result.
      var firstResult=resultPane.querySelector('.source-resume-item')||resultPane.querySelector('.source-card');
      var list=resultPane.querySelector('.source-results'),group=list&&list.lastElementChild;
      var grid=group&&group.querySelector('.source-grid'),lastShell=grid&&grid.lastElementChild;
      var view=resultPane.getBoundingClientRect(),item=node.getBoundingClientRect(),ratio=view.height/resultPane.offsetHeight||1;
      if(node===firstResult&&item.bottom+(resultPane.scrollTop+10)*ratio<=view.bottom)resultPane.scrollTop=0;
      else if(lastShell&&lastShell.contains(node)&&node!==firstResult&&item.top-(resultPane.scrollHeight-resultPane.clientHeight-resultPane.scrollTop+10)*ratio>=view.top)resultPane.scrollTop=resultPane.scrollHeight-resultPane.clientHeight;
    }
    if (catalog && catalog.active) catalog.onFocus(node);
    if(state.page==='library'&&(!catalog||!catalog.active))scheduleLibraryArtwork();
    if (browsing && state.page === 'library' && state.libraryMode !== 'continue') browsing.reveal(node.getAttribute('data-id'));
    return true;
  }
  function focus(id, root) {
    var container = root || document;
    var node = container.querySelector('[data-focus="' + focusSelectorValue(id) + '"]');
    return focusNode(node);
  }
  function focusPlayerTarget(id) {
    if (focus(id)) return true;
    if (state.page === 'library') {
      var firstCard = content.querySelector('.media-card.focusable');
      if (firstCard) return focusNode(firstCard);
    }
    return focusNav(state.page) || focusNav('library');
  }
  function applySidebarMode(mode) {
    var icons = mode === 'icons', root = document.documentElement;
    if (root.getAttribute('data-sidebar-mode') === (icons ? 'icons' : 'expanded')) return;
    root.setAttribute('data-sidebar-mode', icons ? 'icons' : 'expanded');
    root.classList.toggle('sidebar-icons', icons);
    if(desktopHost) updateDesktopDensity();
    else {
      root.style.setProperty('--sidebar-width', icons ? '104px' : '224px');
      Array.prototype.forEach.call(content.querySelectorAll('.catalog-browser > .catalog-grid, .library-grid.catalog-grid'),function(grid){grid.setAttribute('data-focus-columns',String(posterColumns()));});
    }
    Array.prototype.forEach.call(document.querySelectorAll('.nav-item'),function (node) { node.setAttribute('aria-label',node.querySelector('.nav-item-content > span:last-child').textContent); });
    if (player) player.resize();
    (window.requestAnimationFrame || window.setTimeout)(function () {
      if (document.activeElement && document.activeElement.classList.contains('focusable')) reveal(document.activeElement);
      if (catalog) catalog.refreshProviderRail(true);
    });
  }
  function updateDesktopDensity() {
    var root=document.documentElement;
    var next=window.FlickDesktopLayout.layout(root.clientWidth,root.getAttribute('data-sidebar-mode')==='icons',document.getElementById('app').classList.contains('detail-mode'));
    if(!desktopLayout||desktopLayout.sidebar!==next.sidebar||desktopLayout.poster!==next.poster||desktopLayout.landscape!==next.landscape){
      desktopLayout=next;
      root.style.setProperty('--sidebar-width',next.sidebar+'px');
      root.style.setProperty('--desktop-poster-columns',String(next.poster));
      root.style.setProperty('--desktop-landscape-columns',String(next.landscape));
      // Update the existing DOM and D-pad row count together. Keep scroll,
      // data, player and the focused node; do not re-render on resize.
      syncDesktopGrids();
    }
  }
  // Cached nested detail frames may have been detached during a window resize.
  function syncDesktopGrids(){
    if(!desktopHost||!desktopLayout)return;
    Array.prototype.forEach.call(content.querySelectorAll('.card-grid[data-focus-columns]'),function(grid){
      grid.setAttribute('data-focus-columns',String(grid.classList.contains('catalog-grid')?desktopLayout.poster:desktopLayout.landscape));
    });
  }
  function posterColumns() { return desktopHost&&desktopLayout?desktopLayout.poster:document.documentElement.getAttribute('data-sidebar-mode') === 'icons' ? 6 : 5; }
  function landscapeColumns() { return desktopHost&&desktopLayout?desktopLayout.landscape:4; }
  function paintWatchedPosters(){
    if(WatchMark)WatchMark.paint(content,watchedPosterIndex);
  }
  function refreshWatchedPosters(){
    if(!WatchMark)return;
    var next=WatchMark.index(browsing.items,state.library);
    if(WatchMark.same(watchedPosterIndex,next))return;
    watchedPosterIndex=next;paintWatchedPosters();
  }
  var browsing = new window.FlickBrowseHistory.Controller({request:request,enrich:function(){return state.page==='library'&&!(player&&player.item)&&!(catalog&&catalog.active);},error:toast,update:function () {
    refreshWatchedPosters();
    if (state.page !== 'library' || catalog.active || player.item || state.dialog || state.libraryManage || state.libraryMode === 'continue') return;
    var oldFocus = state.focused, scroll = content.scrollTop;
    renderLibrary(); content.scrollTop = scroll;
    if (!focus(oldFocus,content) && oldFocus.indexOf('card-') === 0) focus('library-browsing',content);
    trySidebarEntry();
  }});
  var preferenceStore = new window.FlickPreferences.Store({
    request: request, get: function () { return state.preferences; }, update: updateSettingsFeedback
  });
  var player = new window.FlickPlayer(document.getElementById('player-layer'), {
    request: request, focus: focusPlayerTarget, escape: escape, toast: toast,
    prepare: preparePlayback,
    preferences: function () { return state.preferences; }, currentFocus: function () { return state.focused; },
    poster: function (id, url) { state.library.forEach(function (item) { if (item.id === id) item.posterUrl = url; }); },
    save: saveHistory, persistPreferences: function () { preferenceStore.save(); },
    preferenceStatus: function () { return { saving: !!preferenceStore.saving, error: !!preferenceStore.error }; },
    retryPreferences: function () { preferenceStore.retry(); },
    closed: function () {
      // If close just queued a history write, the journal's confirmed idle
      // callback refreshes the index; avoid racing that write with a duplicate read.
      if (!historyJournal.pending()) browsing.load(true);
      if (state.page === 'library' && !catalog.active) renderLibrary();
      if (catalog) { catalog.resumeSources(); catalog.renderContinueRow(); }
      if (catalog && catalog.refreshEpisodeProgress) catalog.refreshEpisodeProgress();
      if (catalog && catalog.refreshDetailResume) catalog.refreshDetailResume();
      transferPoll.tick(transferPollingNeeded());
    },
    settings: function () { navigate('settings'); selectSettingsCategory('display'); focusSettingChoice('setting-sidebar'); }
  });
  var catalog = new window.FlickCatalog(content, {
    hasWatched:function(key){return !!watchedPosterIndex[key];},
    continueItems:function(kind){return window.FlickLibraryModel.continueWatching(state.library,kind);},
    openContinue:function(item,card){
      var identity=window.FlickLibraryModel.identity(item);
      if(item.catalogOnly&&identity) catalog.open(identity.tmdbId,window.FlickLibraryModel.playbackMode(item,state.library),card);
      else openItem(item.id);
    },
    moreContinue:function(kind){
      var returned={page:state.page,focus:state.focused,scroll:content.scrollTop};
      state.libraryMode='continue';state.libraryType=kind;state.libraryManage=false;state.librarySelection={};
      state.libraryScroll.continue=0;state.pageScroll.library=0;
      navigate('library');state.homeContinueReturn=returned;focus('library-type-'+kind,content);
    },
    columns: posterColumns, syncDesktopGrids: syncDesktopGrids, personColumns: function(){return desktopHost?posterColumns():6;},
    sourceLayer: document.getElementById('catalog-source-layer'),
    preferences: function () { return state.preferences; },
    preferences: function () { return state.preferences; }, persistPreferences: function () { preferenceStore.save(); },
    request: request, escape: escape, focus: focus, toast: toast, currentFocus: function () { return state.focused; },
    focusInteractionVersion: function () { return interactionRevision; },
    sidebarEntryReady: trySidebarEntry,
    sidebar: function () { focusNav(state.page); },
    searchChanged: function (visible, expanded, kind) {
      var toggle = document.querySelector('[data-focus="catalog-search-toggle"]');
      toggle.hidden = !visible; toggle.setAttribute('aria-expanded',String(expanded));
      toggle.setAttribute('aria-label',expanded ? flickText('收起搜索') : flickText('搜索') + (kind === 'tv' ? flickText('电视剧') : flickText('电影')));
    },
    finishEditing: function () { if (window.FlickTVApp && window.FlickTVApp.finishTextEditing) window.FlickTVApp.finishTextEditing(); },
    phoneInput: desktopHost ? null : openPhoneInput,
    detailChanged: function (enabled) {
      document.getElementById('app').classList.toggle('detail-mode',enabled);
      document.querySelector('.sidebar').hidden = enabled;
      document.querySelector('.topbar').hidden = enabled;
      if(desktopHost)updateDesktopDensity();
      player.resize(); paintWatchedPosters();
    },
    playMagnet: function (magnet, returnTarget, subtitleContext, resumeTarget) { resolveTorrent(magnet, returnTarget || state.focused, subtitleContext, resumeTarget); },
    downloadMagnet: function (magnet, done) { request('/api/downloaders/add','POST',{magnet:magnet},done); },
    playOnline: function (item) { catalog.suspendSources(); player.open(item, [item]); }
  });
  document.querySelector('[data-focus="catalog-search-toggle"]').onclick = function () { catalog.toggleSearch(); };
  var preparation = new window.FlickPlaybackPrepare.Controller({ request: request });
  var phoneInput = new window.FlickPhoneInput.Controller({ request: request, update: updatePhoneInput, lanAddress: function () {
    try { return window.FlickTVApp && window.FlickTVApp.lanAddress ? window.FlickTVApp.lanAddress() : ''; } catch (_) { return ''; }
  } });

  function openPhoneInput(kind, returnFocus, apply, initial) {
    if (desktopHost || state.busy) return;
    if (state.phoneInput) closeDialog();
    catalog.finishSearchEditing();
    var isDownloader = kind.indexOf('downloader-') === 0;
    var title = isDownloader ? flickText('扫码配置下载器') : kind === 'torrent' ? flickText('扫码添加') : flickText('扫码搜索') + (kind === 'tv' ? flickText('电视剧') : flickText('电影'));
    state.dialogReturnFocus = returnFocus; state.dialog = true;
    state.phoneInput = { kind: kind, apply: apply, returnFocus: returnFocus, initial: initial || null, phase: '', id: '' };
    dialog.hidden = false;
    dialog.innerHTML = '<section class="dialog-card phone-input-card" role="dialog" aria-modal="true" aria-labelledby="phone-input-title"><h2 id="phone-input-title">' + title + flickText('</h2><div class="phone-input-body"><div class="phone-input-code"><div class="loading-spinner" data-phone-spinner></div><img data-phone-qr alt="手机输入二维码" hidden></div><div class="phone-input-copy"><p>手机与电视连接同一局域网<br>') + (isDownloader ? flickText('扫码后，在手机填写完整配置并提交') : flickText('扫码后，在手机上') + (kind === 'torrent' ? flickText('粘贴磁力链接') : flickText('输入片名'))) + flickText('</p><p class="phone-input-status" data-phone-status role="status">正在生成二维码…</p><p class="phone-input-preview" data-phone-preview hidden></p></div></div><div class="dialog-actions">') + button('phone-cancel', flickText('取消'), 'phone-cancel') + button('phone-refresh', flickText('刷新二维码'), 'phone-refresh') + '<button class="player-button focusable" data-focus="phone-apply" data-action="phone-apply" disabled>' + (isDownloader ? flickText('保存并测试') : kind === 'torrent' ? flickText('选择视频') : flickText('搜索')) + '</button></div></section>';
    dialog.querySelector('[data-action="phone-cancel"]').onclick = closeDialog;
    dialog.querySelector('[data-action="phone-refresh"]').onclick = function () { phoneInput.open(kind,initial); focus('phone-refresh', dialog); };
    dialog.querySelector('[data-action="phone-apply"]').onclick = function () {
      var result = phoneInput.take(), current = state.phoneInput;
      if (!result || !current || result.kind !== current.kind) return;
      closeDialog(current.returnFocus); current.apply(result.value);
    };
    phoneInput.open(kind,initial); focus('phone-cancel', dialog);
  }
  function updatePhoneInput(update) {
    var current = state.phoneInput; if (!current) return;
    var status = dialog.querySelector('[data-phone-status]'), img = dialog.querySelector('[data-phone-qr]');
    var spinner = dialog.querySelector('[data-phone-spinner]');
    var preview = dialog.querySelector('[data-phone-preview]'), apply = dialog.querySelector('[data-action="phone-apply"]');
    var session = update.session, received = update.phase === 'received', wasApply = document.activeElement === apply;
    spinner.hidden = update.phase !== 'creating';
    img.hidden = !session || update.phase === 'expired' || update.phase === 'error';
    if (session && current.id !== session.id) {
      current.id = session.id; img.src = '/api/phone-input/' + session.id + '/qr';
      img.onerror = function () { if (state.phoneInput === current) { img.hidden = true; status.textContent = flickText('二维码暂时无法显示，请刷新'); } };
    }
    var isDownloader = current.kind.indexOf('downloader-') === 0;
    status.textContent = update.phase === 'creating' ? flickText('正在生成二维码…') : update.phase === 'error' ? update.error || flickText('暂时无法连接，请刷新二维码') : update.phase === 'expired' ? flickText('二维码已过期，请刷新') : received ? isDownloader ? flickText('配置已收到，按确认保存并测试。') : flickText('已收到，请确认后') + (current.kind === 'torrent' ? flickText('选择视频') : flickText('搜索')) : (isDownloader ? flickText('等待手机提交完整配置 · ') : flickText('等待手机输入 · ')) + Math.floor(update.seconds / 60) + ':' + (update.seconds % 60 < 10 ? '0' : '') + update.seconds % 60;
    preview.hidden = !received; preview.textContent = received ? isDownloader ? flickText('整份配置已接收，密码和密钥不会显示在电视画面上。') : session.value : '';
    apply.disabled = !received;
    if (received && current.phase !== 'received') focus('phone-apply', dialog);
    else if (!received && wasApply) focus('phone-refresh', dialog);
    current.phase = update.phase;
  }
  window.FlickPhoneInputCancel = function () { if (state.phoneInput) closeDialog(); };
  document.addEventListener('visibilitychange', function () { if (document.hidden) window.FlickPhoneInputCancel(); });
  window.addEventListener('pagehide', function () { phoneInput.close(); });
  function modalScope() {
    if (state.dialog) return dialog;
    return catalog && catalog.sourceOpen && !catalog.sourceSuspended ? catalog.sourceLayer : null;
  }
  function fit() {
    var width = document.documentElement.clientWidth, height = document.documentElement.clientHeight;
    if (!width || !height) return;
    var scale = desktopHost ? 1 : Math.min(width / 1280, height / 720);
    stage.style.width = width / scale + 'px'; stage.style.height = height / scale + 'px'; stage.style.transform = 'scale(' + scale + ')';
    if(desktopHost)updateDesktopDensity();
    player.resize();
    (window.requestAnimationFrame || window.setTimeout)(function () {
      var active = document.activeElement;
      if (active && active.classList && active.classList.contains('focusable') && visible(active)) reveal(active);
      if (catalog) { catalog.refreshProviderRail(true); catalog.syncDetailOverview(); }
      if(state.page==='settings')paintGlobalSubtitlePreview();
    });
  }
  var historyJournal = new window.FlickReliability.HistoryJournal({
    request: request, storage: window.FlickReliability.historyStorage(window), warn: toast,
    setTimer: function (fn, ms) { return window.setTimeout(fn, ms); },
    clearTimer: function (id) { window.clearTimeout(id); },
    visible: function () { return !document.hidden; },
    reconcile: function () {
      // A restored entry may have been fenced by an earlier acknowledged
      // deletion; only reconcile with confirmed core state, never overlay it.
      if (state.libraryDeleteBusy || state.transferDeleteBusy) return;
      loadLibrary(function (error, applied) {
        if (error || !applied || state.page !== 'library' || player.item || catalog.active || state.dialog || state.libraryManage) return;
        var oldFocus = state.focused, scroll = content.scrollTop;
        renderLibrary(); content.scrollTop = scroll; focus(oldFocus, content);
      }, true);
    },
    idle: function () {
      if (!catalog) return;
      if (catalog.refreshEpisodeProgress) catalog.refreshEpisodeProgress();
      if (!player.item && catalog.detail && catalog.refreshDetailResume) catalog.refreshDetailResume();
      browsing.loaded = false;
      if (!player.item) browsing.load(true);
      if (catalog.sourceOpen && !catalog.sourceSuspended && catalog.sourceMode === 'online' && catalog.refreshOnlineProgress) catalog.refreshOnlineProgress();
      if (catalog.sourceOpen && !catalog.sourceSuspended && catalog.refreshSourceProgress) catalog.refreshSourceProgress();
    }
  });
  function saveHistory(entry) {
    var existing=state.library.filter(function(item){return item.id===entry.id;})[0];
    if(!existing&&window.FlickLibraryModel.identity(entry)){
      existing={id:entry.id,title:entry.title,subtitleContext:entry.subtitleContext,catalogOnly:true};
      state.library.push(existing);
    }
    if(existing){
      existing.position=entry.position;existing.duration=entry.duration;existing.completed=entry.completed;
      existing.progress=entry.duration>0?entry.position/entry.duration:0;existing.started=entry.started;
      existing.updatedAt=Date.now()/1000;
      if(entry.playbackSource)existing.playbackSource=entry.playbackSource;
    }
    historyJournal.enqueue(entry);
  }
  function button(id, text, action) { return '<button class="player-button focusable" data-focus="' + id + '" data-action="' + action + '">' + text + '</button>'; }
  function episodeBadge(info) {
    return info ? '<span class="library-episode-badge" aria-hidden="true">'+escape(info.badge)+'</span>' : '';
  }
  function card(item, latest) {
    if (state.libraryMode === 'browsing' || item.catalogEntry) return titleCard(item,latest);
    var presentation = window.FlickMediaPresentation;
    var title = presentation.title(item), posterUrl = state.libraryMode === 'continue' ? presentation.poster(item) : presentation.portraitPoster(item);
    var source = state.libraryMode === 'continue' ? presentation.playbackSource(item) : null;
    var sourceLabel = source ? presentation.sourceSummary(source) : '';
    var sourceIcon = source && source.type === 'torrent' ? '<path d="M5 4v9a7 7 0 0 0 14 0V4h-5v9a2 2 0 0 1-4 0V4z"/><path d="M5 8h5m4 0h5"/>' : '<path d="m8 5 11 7-11 7z"/>';
    var sourceBadge = source ? '<span class="library-source-badge" aria-hidden="true"><svg viewBox="0 0 24 24">' + sourceIcon + '</svg></span>' : '';
    var sourceNote = source ? '<div class="library-source-summary">' + escape(sourceLabel) + '</div>' : '';
    var episode = presentation.episodeInfo(item);
    var artKey=state.libraryMode==='continue'?libraryArt.key(item):'';
    var identity = item.subtitleContext || {};
    var renderedPoster=tmdbArtworkURL(posterUrl);
    var meta = [episode ? episode.name : identity.year || (source ? '' : item.meta || flickText('Torrent 视频')), item.completed ? flickText('已看完') : ''].filter(function (value) { return !!value; }).join(' · ');
    var selected = !!state.librarySelection[item.id];
    var progress = Math.max(0, Math.min(100, Math.round(Number(item.progress || 0) * 100)));
    return '<button class="media-card focusable' + (state.libraryManage && selected ? ' is-selected' : '') + '"' + (state.libraryManage ? ' role="checkbox" aria-checked="' + selected + '"' : '') + ' aria-label="' + escape(title + (episode ? '，'+episode.badge : '') + (meta ? '，'+meta : '') + (source ? '，' + (source.type === 'torrent' ? flickText('种子播放') : flickText('在线视频')) + '，' + sourceLabel : '') + (state.libraryManage && selected ? flickText('，已选择') : '')) + '" data-focus="card-' + escape(item.id) + '" data-id="' + escape(item.id) + '"><div class="poster' + (posterUrl ? ' has-poster' : '') + '" data-poster="' + escape(item.poster || 'poster-sintel') + '"' + (artKey?' data-episode-art="'+escape(artKey)+'"':'') + '>' + (posterUrl ? '<img class="poster-image" alt="" src="' + escape(renderedPoster + (item.posterVersion && renderedPoster===posterUrl ? '&v=' + item.posterVersion : '')) + '">' : '') + sourceBadge + episodeBadge(episode) + (state.libraryManage ? '<span class="library-selection-mark' + (selected ? ' is-checked' : '') + '" aria-hidden="true">' + Selection.mark(selected) + '</span>' : '') + '</div><div class="card-body"><div class="card-title">' + escape(title) + '</div>' + (meta || episode ? '<div class="card-meta'+(episode?' library-episode-meta':'')+'">' + escape(meta) + '</div>' : '') + sourceNote + '<div class="progress-track"><div class="progress-value" style="width:' + progress + '%"></div></div></div></button>';
  }
  function titleCard(item,latest) {
    var isBrowse = state.libraryMode === 'browsing', selected = !!state.librarySelection[item.id];
    var meta = [item.year || flickText('年份待定'), item.kind === 'tv' ? flickText('剧集') : flickText('电影')].join(' · ');
    var imageUrl = window.FlickMediaPresentation.portraitPoster(item);
    var last=item.latest || latest, episode=item.kind==='tv' ? window.FlickMediaPresentation.episodeInfo(last) : null;
    var watchKey=WatchMark&&WatchMark.key(item),watchMark=watchKey?WatchMark.markup(watchKey,!!watchedPosterIndex[watchKey]):'';
    var note = '';
    if (!isBrowse && item.members) note=episode ? episode.name : item.members.length + flickText(' 个播放记录');
    return '<button class="media-card catalog-card library-title-card focusable' + (selected ? ' is-selected' : '') + '" data-id="' + escape(item.id) + '" data-focus="card-' + escape(item.id) + '"' + (state.libraryManage ? ' role="checkbox" aria-checked="' + selected + '"' : '') + ' aria-label="' + escape(item.title + '，' + meta + (episode ? flickText('，最近记录 ')+episode.badge : '') + (state.libraryManage && selected ? flickText('，已选择') : '')) + '"><div class="catalog-poster library-title-poster">' + (imageUrl ? '<img loading="lazy" src="' + escape(tmdbArtworkURL(imageUrl)) + '" alt="">' : '<span class="catalog-poster-placeholder" aria-hidden="true">✦</span>') + (item.score > 0 ? '<span class="catalog-rating">' + Number(item.score).toFixed(1) + '</span>' : '') + watchMark + episodeBadge(episode) + (state.libraryManage ? '<span class="library-selection-mark' + (selected ? ' is-checked' : '') + '" aria-hidden="true">' + Selection.mark(selected) + '</span>' : '') + '</div><div class="card-body"><div class="card-title">' + escape(item.title) + '</div><div class="card-meta">' + escape(meta) + '</div>' + (note ? '<div class="library-entry-note">' + escape(note) + '</div>' : '') + '</div></button>';
  }
  var libraryTypes=[['all',flickText('全部')],['movie',flickText('电影')],['tv',flickText('电视剧')],['other',flickText('其他')]];
  function libraryTypeLabel(){return (libraryTypes.filter(function(t){return t[0]===state.libraryType;})[0]||libraryTypes[0])[1];}
  function renderLibrary() {
    var presentation = window.FlickMediaPresentation;
    var isContinue = state.libraryMode === 'continue', isBrowsing = state.libraryMode === 'browsing';
    var items = visibleLibraryItems();
    var latest = isBrowsing ? window.FlickLibraryModel.latestByTitle(state.library) : {};
    var tabs = flickText('<div class="library-switch" role="tablist" aria-label="片库内容">') +
      '<button class="library-tab focusable' + (isContinue ? ' is-selected' : '') + '" role="tab" aria-selected="' + isContinue + flickText('" data-library-mode="continue" data-focus="library-continue">继续观看') +
      (state.library.filter(function (item) { return item.position > 0 && !item.completed; }).length ? '<span class="library-tab-count">' + state.library.filter(function (item) { return item.position > 0 && !item.completed; }).length + '</span>' : '') +
      '</button><button class="library-tab focusable' + (isBrowsing ? ' is-selected' : '') + '" role="tab" aria-selected="' + isBrowsing + flickText('" data-library-mode="browsing" data-focus="library-browsing">最近观看</button><button class="library-tab focusable') + (state.libraryMode === 'all' ? ' is-selected' : '') + '" role="tab" aria-selected="' + (state.libraryMode === 'all') + flickText('" data-library-mode="all" data-focus="library-all">全部媒体</button></div>');
    var notice = isBrowsing && browsing.error ? flickText('<div class="library-notice" role="status">最近观看记录暂时无法加载') + button('library-browsing-retry',flickText('重试'),'retry-browsing') + '</div>' : isBrowsing && browsing.loading && !items.length ? flickText('<div class="library-notice" role="status"><span class="catalog-inline-spinner"></span>正在加载最近观看记录…</div>') : '';
    var selectedCount = items.filter(function (item) { return !!state.librarySelection[item.id]; }).length;
    var typeFilter=flickText('<div class="library-type-filter" role="group" aria-label="影片类型">')+libraryTypes.map(function(t){
      return '<button type="button" class="catalog-button library-type-button focusable" data-focus="library-type-'+t[0]+'" data-library-type="'+t[0]+'" aria-pressed="'+(state.libraryType===t[0])+'">'+t[1]+'</button>';
    }).join('')+'</div>';
    var management = '<div class="library-management' + (state.libraryManage ? ' is-active' : '') + flickText('" role="group" aria-label="管理片库">') +
      '<button class="library-manage-button focusable" data-focus="library-manage" data-library-action="manage">' + (state.libraryManage ? flickText('完成') : flickText('管理')) + '</button>' +
      (state.libraryManage ? '<button class="library-manage-button focusable" data-focus="library-select-all" data-library-action="select-all">' + (items.length && selectedCount === items.length ? flickText('取消全选') : state.libraryType==='all'?flickText('全选'):flickText('全选本类')) + flickText('</button><span class="library-selection-count" data-library-selected-count role="status" aria-live="polite">已选 ') + selectedCount + flickText(' 项</span><button class="library-manage-button is-danger focusable" data-focus="library-delete-selected" data-library-action="delete-selected"') + (selectedCount ? '' : ' disabled') + flickText('>删除所选</button><button class="library-manage-button is-danger focusable" data-focus="library-delete-all" data-library-action="delete-all"') + (items.length ? '' : ' disabled') + '>' + (state.libraryType==='all'?flickText('全部删除'):flickText('删除本类全部')) + '</button>' : '') +
      '</div>';
    var toolbar='<div class="library-toolbar">'+typeFilter+management+'</div>';
    if (!items.length) {
      content.innerHTML = tabs + toolbar + notice + ((isBrowsing && (browsing.loading || browsing.error)) ? '' : '<div class="empty-state"><h2>' + (state.libraryType!=='all'?flickText('暂无')+libraryTypeLabel()+flickText('记录。'):isContinue ? flickText('还没有继续观看的影片。') : isBrowsing ? flickText('还没有观看过的影片。') : flickText('片库还是空的。')) + '</h2><p>' + (state.libraryType!=='all'?flickText('可以切换类型查看其他影片。'):isContinue ? flickText('开始播放后会自动保存进度，之后可以从这里接着看。') : isBrowsing ? flickText('实际开始播放后，会在这里留下海报，方便回到影片详情。') : flickText('从电影、电视剧详情页选择资源，或添加磁力链接。')) + '</p><div class="empty-actions">' + button('empty-browse', flickText('浏览电影'), 'browse') + (isBrowsing ? '' : button('empty-magnet', flickText('添加磁力链接'), 'magnet')) + '</div></div>');
      bindLibraryTabs();
      bindLibraryManagement();
      var browseAction = content.querySelector('[data-action="browse"]'), magnetAction = content.querySelector('[data-action="magnet"]');
      if (browseAction) browseAction.onclick = function () { navigate('movies'); };
      if (magnetAction) magnetAction.onclick = function () { navigate('transfers'); focus('torrent-input'); };
      bindBrowsingRetry();
      return;
    }
    var groups = {}, keys = [];
    items.forEach(function (item) { var key = isContinue ? presentation.groupKey(item) : isBrowsing ? '' : item.catalogEntry ? 'titles' : 'local'; if (!groups[key]) { groups[key] = []; keys.push(key); } groups[key].push(item); });
    if (!isContinue && !isBrowsing) keys.sort(function (a,b) { return a === b ? 0 : a === 'titles' ? -1 : 1; });
    content.innerHTML = tabs + toolbar + notice + keys.map(function (key) {
      var rows = groups[key];
      if (isContinue) rows.sort(function (a, b) {
        var aContext = a.subtitleContext || {}, bContext = b.subtitleContext || {};
        return Number(aContext.season || a.season || 0) - Number(bContext.season || b.season || 0) ||
          Number(aContext.episode || a.episode || 0) - Number(bContext.episode || b.episode || 0);
      });
      var titleGrid = isBrowsing || (!isContinue && key === 'titles');
      return (isContinue ? '<div class="section-heading"><h2>' + escape(key ? presentation.groupTitle(rows[0]) : flickText('最近播放')) + '</h2><span>' + rows.length + flickText(' 个视频</span></div>') : key === 'local' ? '<div class="section-heading"><h2>'+(state.libraryType==='all'?flickText('其他视频'):escape(libraryTypeLabel()))+'</h2></div>' : '') + '<div class="card-grid library-grid' + (titleGrid ? ' catalog-grid' : '') + '" data-focus-columns="' + (titleGrid ? posterColumns() : landscapeColumns()) + '">' + rows.map(function(item){return card(item,latest[item.id]);}).join('') + '</div>';
    }).join('');
    bindLibraryTabs();
    bindLibraryManagement();
    bindBrowsingRetry();
    if (desktopHost) Array.prototype.forEach.call(content.querySelectorAll('.library-title-poster'),function(poster){ catalog.imageFallbacks(poster); });
    content.scrollTop = state.libraryScroll[state.libraryMode] || 0;
    scheduleLibraryArtwork();
  }
  function bindBrowsingRetry() {
    var retry = content.querySelector('[data-action="retry-browsing"]');
    if (retry) retry.onclick = function () { focus('library-browsing',content); browsing.load(true); };
  }
  function bindLibraryTabs() {
    Array.prototype.forEach.call(content.querySelectorAll('[data-library-mode]'), function (tab) {
      tab.onclick = function () {
        state.libraryScroll[state.libraryMode] = content.scrollTop;
        state.libraryMode = this.getAttribute('data-library-mode');
        state.libraryScroll[state.libraryMode] = 0;
        state.librarySelection = {};
        state.libraryReturnOrder = null;
        renderLibrary();
        focus('library-' + state.libraryMode, content);
        if (state.libraryMode === 'browsing') browsing.load();
      };
    });
    Array.prototype.forEach.call(content.querySelectorAll('[data-library-type]'),function(control){
      control.onclick=function(){
        var type=control.getAttribute('data-library-type');
        if(type===state.libraryType)return;
        state.libraryType=type;
        state.libraryScroll[state.libraryMode]=0;
        state.librarySelection={};
        state.libraryReturnOrder=null;
        renderLibrary();
        content.scrollTop=0;
        focus('library-type-'+type,content);
      };
    });
  }
  function bindLibraryManagement() {
    Array.prototype.forEach.call(content.querySelectorAll('[data-library-action]'), function (control) {
      control.onclick = function () {
        var action = this.getAttribute('data-library-action');
        if (action === 'manage') {
          state.libraryManage = !state.libraryManage;
          state.librarySelection = {};
          renderLibrary();
          focus('library-manage', content);
        } else if (action === 'select-all') {
          var items = visibleLibraryItems();
          var allSelected = items.length > 0 && items.every(function (item) { return !!state.librarySelection[item.id]; });
          state.librarySelection = {};
          if (!allSelected) items.forEach(function (item) { state.librarySelection[item.id] = true; });
          updateLibrarySelectionUI();
          focus('library-select-all', content);
        } else if (action === 'delete-selected') requestLibraryRemoval(false);
        else if (action === 'delete-all') requestLibraryRemoval(true);
      };
    });
    Array.prototype.forEach.call(content.querySelectorAll('[data-id]'), function (node) {
      node.onclick = function () {
        var id = this.getAttribute('data-id');
        if (state.libraryManage) {
          state.librarySelection[id] = !state.librarySelection[id];
          updateLibrarySelectionUI();
          focus('card-' + id, content);
        } else openLibraryItem(id);
      };
    });
  }
  function updateLibrarySelectionUI() {
    var items = visibleLibraryItems();
    var selectedCount = items.filter(function (item) { return !!state.librarySelection[item.id]; }).length;
    Array.prototype.forEach.call(content.querySelectorAll('.media-card[data-id]'), function (node) {
      var selected = !!state.librarySelection[node.getAttribute('data-id')];
      node.classList.toggle('is-selected', selected);
      if (state.libraryManage) {
        node.setAttribute('role', 'checkbox');
        node.setAttribute('aria-checked', String(selected));
      }
      node.setAttribute('aria-label', node.getAttribute('aria-label').replace(/，已选择$/, '') + (state.libraryManage && selected ? flickText('，已选择') : ''));
      var mark = node.querySelector('.library-selection-mark');
      if (mark) { mark.classList.toggle('is-checked', selected); mark.innerHTML = Selection.mark(selected); }
    });
    var count = content.querySelector('[data-library-selected-count]');
    if (count) count.textContent = flickText('已选 ') + selectedCount + flickText(' 项');
    var selectAll = content.querySelector('[data-library-action="select-all"]');
    if (selectAll) selectAll.textContent = items.length && selectedCount === items.length ? flickText('取消全选') : state.libraryType==='all'?flickText('全选'):flickText('全选本类');
    var deleteSelected = content.querySelector('[data-library-action="delete-selected"]');
    if (deleteSelected) deleteSelected.disabled = selectedCount === 0;
  }
  function visibleLibraryItems() {
    var items = state.libraryMode === 'browsing' ? browsing.items : state.libraryMode === 'all' ? window.FlickLibraryModel.all(state.library,browsing.items) : state.library.filter(function (item) {
      return state.libraryMode !== 'continue' || (item.position > 0 && !item.completed);
    }).sort(function (a,b) { return Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || String(a.id).localeCompare(String(b.id)); });
    return window.FlickLibraryModel.order(window.FlickLibraryModel.filterType(items,state.libraryType),state.libraryReturnOrder);
  }
  function requestLibraryRemoval(removeAll) {
    var items = visibleLibraryItems();
    var selected = removeAll ? items : items.filter(function (item) { return !!state.librarySelection[item.id]; });
    if (!selected.length) { toast(flickText('请先选择要删除的内容')); return; }
    state.libraryDeletePending = { items: selected.slice(), mode:state.libraryMode, focusId: state.focused, removeAll: removeAll, libraryIndex: items.indexOf(selected[0]) };
    var label = state.libraryMode === 'continue' ? flickText('观看记录') : state.libraryMode === 'browsing' ? flickText('最近观看') : flickText('片库内容');
    dialog.hidden = false;
    state.dialog = true;
    dialog.innerHTML = '<section class="dialog-card library-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="library-delete-title"><h2 id="library-delete-title">' + (removeAll ? (state.libraryType==='all'?flickText('全部删除'):flickText('删除本类全部')) : flickText('删除所选')) + flickText('？</h2><p>将从') + label + (state.libraryType==='all'?'':flickText('的「')+escape(libraryTypeLabel())+flickText('」分类')) + flickText('中删除 ') + selected.length + flickText(' 项。此操作无法撤销。</p><div class="dialog-actions">') + button('library-delete-cancel', flickText('取消'), 'cancel') + flickText('<button class="player-button focusable is-danger" data-focus="library-delete-confirm" data-library-delete-confirm>确认删除</button></div></section>');
    dialog.querySelector('[data-action="cancel"]').onclick = function () { closeLibraryDelete(); };
    dialog.querySelector('[data-library-delete-confirm]').onclick = function () { confirmLibraryRemoval(); };
    focus('library-delete-cancel', dialog);
  }
  function closeLibraryDelete() {
    var returnFocus = state.libraryDeletePending && state.libraryDeletePending.focusId;
    state.dialog = false;
    state.libraryDeletePending = null;
    dialog.hidden = true;
    dialog.innerHTML = '';
    focus(returnFocus, content) || focus('library-manage', content);
  }
  function confirmLibraryRemoval() {
    var operation = state.libraryDeletePending;
    if (!operation || state.libraryDeleteBusy) return;
    state.libraryDeleteBusy = true; libraryRequestRevision++;
    var ids = window.FlickLibraryModel.mediaIDs(operation.items);
    var collection = operation.mode === 'continue' ? 'history' : operation.mode === 'browsing' ? 'browsing' : 'media';
    var selectedMap = {};
    ids.forEach(function (id) { selectedMap[id] = true; });
    var torrentIds = [];
    if (collection === 'media') {
      state.library.filter(function (item) { return !!selectedMap[item.id]; }).forEach(function (item) {
        if (!item.torrentId || torrentIds.indexOf(item.torrentId) >= 0) return;
        var allTaskItems = state.library.filter(function (candidate) { return candidate.torrentId === item.torrentId; });
        if (allTaskItems.length && allTaskItems.every(function (candidate) { return !!selectedMap[candidate.id]; })) torrentIds.push(item.torrentId);
      });
    }
    var historyFence = collection === 'browsing' ? null : historyJournal.beforeDelete(window.FlickReliability.deletedMatcher(ids, torrentIds));
    if (collection !== 'browsing' && !historyFence) { state.libraryDeleteBusy = false; toast(flickText('待保存观看记录无法确认，请稍后重试删除')); return; }
    if (torrentIds.length) transferPoll.invalidate();
    dialog.querySelector('[data-library-delete-confirm]').disabled = true;
    Loading.set(dialog.querySelector('[data-library-delete-confirm]'),flickText('正在删除…'),true);
    var completeRemoval = function (error, result) {
      if (historyFence) historyJournal.afterDelete(error);
      if (torrentIds.length) transferPoll.invalidate();
      state.libraryDeleteBusy = false;
      if (state.libraryDeletePending !== operation) { if (!error && collection !== 'browsing') loadLibrary(); return; }
      if (error) {
        toast(flickText('删除失败：') + flickText(error.message));
        closeLibraryDelete();
        return;
      }
      state.dialog = false;
      state.libraryDeletePending = null;
      dialog.hidden = true;
      dialog.innerHTML = '';
      state.librarySelection = {};
      state.libraryManage = false;
      var refresh = collection === 'browsing' ? function (done) { done(null); } : loadLibrary;
      refresh(function (loadError) {
        if (loadError) {
          if (collection === 'history') {
            state.library.forEach(function (item) {
              if (ids.indexOf(item.id) >= 0) { item.position = 0; item.duration = 0; item.completed = false; item.progress = 0; item.started = false; }
            });
          } else {
            var removeMap = {};
            ids.concat(torrentIds.reduce(function (all, torrentId) {
              return all.concat(state.library.filter(function (item) { return item.torrentId === torrentId; }).map(function (item) { return item.id; }));
            }, [])).forEach(function (id) { removeMap[id] = true; });
            state.library = state.library.filter(function (item) { return !removeMap[item.id]; });
          }
        }
        if (state.page !== 'library' || catalog.active || player.item) return;
        renderLibrary();
        var next = visibleLibraryItems();
        if (next.length) {
          var targetIndex = Math.min(Math.max(operation.libraryIndex, 0), next.length - 1);
          focus('card-' + next[targetIndex].id, content) || focus('library-' + state.libraryMode, content);
        } else focus('library-' + state.libraryMode, content);
        toast(loadError ? flickText('已删除，片库刷新失败') : flickText('已删除 ') + operation.items.length + (collection === 'browsing' ? flickText(' 条最近观看记录') : collection === 'history' ? flickText(' 条观看记录') : flickText(' 项片库内容')));
      });
    };
    if (collection === 'browsing') browsing.remove(ids,completeRemoval);
    else request('/api/library/remove', 'POST', { collection: collection, ids: ids, torrentIds: torrentIds, historyWriter: historyFence.historyWriter, historyCutoff: historyFence.historyCutoff }, completeRemoval);
  }
  function openLibraryItem(id) {
    var item = visibleLibraryItems().filter(function (entry) { return entry.id === id; })[0];
    if (!item) return;
    var identity = window.FlickLibraryModel.identity(item);
    if (identity && (state.libraryMode === 'browsing' || item.catalogEntry || item.catalogOnly)) {
      var previous = {focus:state.focused,scroll:content.scrollTop,order:visibleLibraryItems().map(function (entry) { return entry.id; })};
      state.libraryScroll[state.libraryMode] = previous.scroll;
      var playbackMode = window.FlickLibraryModel.playbackMode(item,state.library);
      catalog.openExternal(identity.kind,identity.tmdbId,function () {
        state.libraryReturnOrder = previous.order;
        renderLibrary(); content.scrollTop = previous.scroll;
        focus(previous.focus,content) || focus('library-' + state.libraryMode,content);
      },playbackMode);
    } else openItem(id);
  }
  function openItem(id) {
    var item = state.library.filter(function (v) { return v.id === id; })[0]; if (!item) return;
    var presentation = window.FlickMediaPresentation, key = presentation.groupKey(item);
    var queue = key ? state.library.filter(function (v) { return !v.catalogOnly && presentation.groupKey(v) === key; }) : [item];
    queue.sort(function (a, b) {
      var aContext = a.subtitleContext || {}, bContext = b.subtitleContext || {};
      return Number(aContext.season || a.season || 0) - Number(bContext.season || b.season || 0) ||
        Number(aContext.episode || a.episode || 0) - Number(bContext.episode || b.episode || 0);
    });
    player.open(item, queue);
  }
  function sidebarCardSelector(page) {
    if(page==='movies'||page==='shows')return '.catalog-browser .catalog-card[data-tmdb-id], .catalog-browser .home-continue-card';
    if(page==='library')return '.library-grid .media-card';
    if(page==='transfers')return '.transfer-list .transfer-row';
    return '';
  }
  function trySidebarEntry(){
    var pending=sidebarEntry;
    if(!pending)return false;
    if(pending.page!==state.page||pending.revision!==interactionRevision||document.hidden||state.dialog||player.item||state.focused!==pending.anchor||!document.activeElement||document.activeElement.getAttribute('data-focus')!==pending.anchor){sidebarEntry=null;return false;}
    var selector=sidebarCardSelector(pending.page);
    var cards=selector?Array.prototype.filter.call(content.querySelectorAll(selector),visible):[];
    var remembered=sidebarCardFocus[pending.page];
    var target=cards.filter(function(node){return node.getAttribute('data-focus')===remembered;})[0]||cards[0];
    if(!target){
      if((pending.page==='movies'||pending.page==='shows')&&(catalog.loading||(catalog.view&&catalog.view.mode==='feed'&&catalog.tvHome.loading)))return false;
      if(pending.page==='library'&&state.libraryMode==='browsing'&&browsing.loading)return false;
      if(pending.page==='transfers'&&pending.awaitTransfers)return false;
      if(pending.page==='movies'||pending.page==='shows'){
        target=content.querySelector('[data-focus="catalog-retry"],[data-focus^="tv-home-retry-"]');
        if(!target||!visible(target))target=document.querySelector('[data-focus="catalog-search-toggle"]');
      }else if(pending.page==='library'){
        target=content.querySelector('[data-focus="library-browsing-retry"]')||
          (state.libraryType!=='all'?content.querySelector('[data-focus="library-type-all"]'):content.querySelector('[data-focus="empty-browse"]'))||
          content.querySelector('[data-library-mode="'+state.libraryMode+'"]');
      }else if(pending.page==='transfers')target=content.querySelector('[data-focus="torrent-add"]');
      if(!target||!visible(target))target=focusables(content)[0];
    }
    sidebarEntry=null;
    return focusNode(target);
  }
  function navigate(page, enterContent) {
    sidebarEntry=null;state.homeContinueReturn=null;
    if (state.phoneInput) closeDialog();
    if (player.item) player.close(true);
    catalog.unmount();
    state.libraryReturnOrder = null;
    state.pageScroll[state.page] = content.scrollTop;
    if (state.page === 'library') state.libraryScroll[state.libraryMode] = content.scrollTop;
    state.page = page; state.focused = 'nav-' + page; renderPage();
    content.scrollTop = state.pageScroll[page] || 0;
    if(page!=='settings'||!focusSelectedSettingsCategory())focusNav(page);
    if(enterContent&&page!=='settings')sidebarEntry={page:page,anchor:'nav-'+page,revision:interactionRevision,awaitTransfers:page==='transfers'};
    if(page==='transfers'){
      var entry=sidebarEntry;
      if(entry)refreshTransfers(function(error){
        if(sidebarEntry!==entry)return;
        entry.awaitTransfers=false;
        if(error&&error.code!=='cancelled')toast(flickText('任务加载失败：')+flickText(error.message));
        trySidebarEntry();
      });
      else refreshTransfers();
    }else transferPoll.tick(transferPollingNeeded());
    if(page==='library')browsing.load();
    trySidebarEntry();
  }
  function renderPage() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-page]'), function (node) {
      var active = node.getAttribute('data-page') === state.page;
      node.classList.toggle('is-active', active);
      if (active) node.setAttribute('aria-current', 'page'); else node.removeAttribute('aria-current');
    });
    document.getElementById('page-title').textContent = { movies: flickText('电影'), shows: flickText('电视剧'), library: flickText('我的片库'), transfers: flickText('种子播放'), settings: flickText('设置') }[state.page];
    content.setAttribute('data-view', state.page);
    if (state.page === 'movies' || state.page === 'shows') catalog.mount(state.page === 'movies' ? 'movie' : 'tv');
    else if (state.page === 'transfers') renderTransfers(); else if (state.page === 'settings') renderSettings(); else renderLibrary();
  }
  function renderTransfers() {
    var allSelected = state.transfers.length && state.transfers.every(function (item) { return !!state.transferSelection[item.id]; });
    content.innerHTML = flickText('<div class="torrent-input"><input id="torrent-input" class="focusable" data-focus="torrent-input" aria-label="Magnet 或 Torrent 链接" placeholder="粘贴 magnet 或 HTTPS .torrent 地址" value="') + escape(state.torrentInput) + '">' + button('torrent-add', flickText('选择视频'), 'resolve') + (desktopHost ? '' : button('torrent-scan', flickText('扫码添加'), 'scan-torrent')) + flickText('</div><p class="menu-note torrent-note">先选择视频，再边加载边播放。播放使用内存缓存，不保存完整视频。</p><div class="transfer-management" role="group" aria-label="管理种子任务"><button class="transfer-manage-button focusable" data-focus="transfer-manage" data-transfer-action="manage">') + (state.transferManage ? flickText('完成') : flickText('管理')) + '</button>' + (state.transferManage ? '<button class="transfer-manage-button focusable" data-focus="transfer-select-all" data-transfer-action="select-all"' + (state.transfers.length ? '' : ' disabled') + '>' + (allSelected ? flickText('取消全选') : flickText('全选')) + flickText('</button><span class="transfer-selection-count" data-transfer-selected-count role="status">已选 0 项</span><button class="transfer-manage-button is-danger focusable" data-focus="transfer-delete-selected" data-transfer-action="delete-selected" disabled>删除所选</button><button class="transfer-manage-button is-danger focusable" data-focus="transfer-delete-all" data-transfer-action="delete-all"') + (state.transfers.length ? '' : ' disabled') + flickText('>全部删除</button>') : '') + '</div><div class="transfer-list"></div>';
    var input = content.querySelector('#torrent-input');
    input.oninput = function () { state.torrentInput = this.value; };
    content.querySelector('[data-action="resolve"]').onclick = function () { resolveTorrent(input.value); };
    var scan = content.querySelector('[data-action="scan-torrent"]');
    if (scan) scan.onclick = function () { openPhoneInput('torrent', 'torrent-scan', function (value) { input.value = value; state.torrentInput = value; resolveTorrent(value, 'torrent-scan'); }); };
    bindTransferManagement();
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
      if (!list.querySelector('.empty-state')) list.innerHTML = flickText('<div class="empty-state"><h2>还没有添加种子</h2><p>') + (desktopHost ? flickText('粘贴磁力链接或 HTTPS .torrent 地址开始观看。') : flickText('粘贴磁力链接，或扫码添加视频开始观看。')) + '</p></div>';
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
          if (state.transferManage) {
            state.transferSelection[id] = !state.transferSelection[id];
            updateTransferSelectionUI();
            focus('transfer-' + id, content);
            return;
          }
          var items = state.library.filter(function (libraryItem) { return libraryItem.torrentId === id; });
          if (items.length) player.open(items[0], items); else toast(flickText('此任务还没有选定的视频文件'));
        });
      }
      var movie = state.library.filter(function (libraryItem) {
        return libraryItem.torrentId === item.id && libraryItem.index === item.fileIndex;
      })[0];
      var label = item.files && item.files.filter(function (file) { return file.selected; })[0];
      var filePath = label && (label.relative_path || label.path);
      var displayName = movie && movie.title || filePath && filePath.split(/[\\/]/).pop() || item.name;
      var cacheProgress = item.cacheMode === 'ram' ? Math.min(100, Math.round(item.cacheBytes / Math.max(1, item.cacheLimitBytes) * 100)) : Math.round(item.progress * 100);
      var cacheLabel = item.cacheMode === 'ram' ? flickText('内存缓存 ') + bytes(item.cacheBytes) : Math.round(item.progress * 100) + '% · ' + bytes(item.verifiedBytes) + ' / ' + bytes(item.totalBytes);
      var selected = !!state.transferSelection[item.id];
      row.setAttribute('role', state.transferManage ? 'checkbox' : 'button');
      row.setAttribute('aria-checked', state.transferManage ? String(selected) : 'false');
      row.setAttribute('aria-label', displayName + '，' + transferState(item.state) + '，' + cacheLabel + (state.transferManage && selected ? flickText('，已选择') : ''));
      row.classList.toggle('is-selected', state.transferManage && selected);
      row.innerHTML = '<div class="transfer-icon">' + (state.transferManage ? '<span class="transfer-selection-mark' + (selected ? ' is-checked' : '') + '">' + Selection.mark(selected) + '</span>' : '▶') + '</div><div class="transfer-main"><div class="transfer-name">' + escape(displayName) + '</div><div class="transfer-sub">' + escape(item.error || transferState(item.state)) + ' · ' + item.peers + flickText(' 个连接 · ') + bytes(item.downloadBytesPerSecond) + '/s</div></div><div class="transfer-progress"><div class="transfer-sub">' + cacheLabel + '</div><div class="progress-track"><div class="progress-value" style="width:' + cacheProgress + '%"></div></div></div>';
      if (list.children[index] !== row) list.insertBefore(row, list.children[index] || null);
      delete existing[item.id];
    });
    Object.keys(existing).forEach(function (id) { existing[id].remove(); });
    if (hadRowFocus && !list.querySelector('[data-id="' + focusSelectorValue(activeId) + '"]')) {
      var fallback = list.querySelector('.transfer-row.focusable');
      if (fallback) focusNode(fallback); else focus('torrent-add', content);
    }
  }
  function bindTransferManagement() {
    Array.prototype.forEach.call(content.querySelectorAll('[data-transfer-action]'), function (control) {
      control.onclick = function () {
        var action = this.getAttribute('data-transfer-action');
        if (action === 'manage') {
          state.transferManage = !state.transferManage; state.transferSelection = {};
          renderTransfers(); focus('transfer-manage', content);
        } else if (action === 'select-all') {
          var all = state.transfers.length && state.transfers.every(function (item) { return !!state.transferSelection[item.id]; });
          state.transferSelection = {};
          if (!all) state.transfers.forEach(function (item) { state.transferSelection[item.id] = true; });
          updateTransferSelectionUI(); focus('transfer-select-all', content);
        } else if (action === 'delete-selected') requestTransferRemoval(false);
        else if (action === 'delete-all') requestTransferRemoval(true);
      };
    });
  }
  function updateTransferSelectionUI() {
    var count = state.transfers.filter(function (item) { return !!state.transferSelection[item.id]; }).length;
    Array.prototype.forEach.call(content.querySelectorAll('.transfer-row'), function (row) {
      var selected = !!state.transferSelection[row.getAttribute('data-id')];
      row.classList.toggle('is-selected', selected);
      row.setAttribute('aria-checked', String(selected));
      row.setAttribute('aria-label', row.getAttribute('aria-label').replace(/，已选择$/, '') + (selected ? flickText('，已选择') : ''));
      var mark = row.querySelector('.transfer-selection-mark');
      if (mark) { mark.classList.toggle('is-checked', selected); mark.innerHTML = Selection.mark(selected); }
    });
    var countNode = content.querySelector('[data-transfer-selected-count]');
    if (countNode) countNode.textContent = flickText('已选 ') + count + flickText(' 项');
    var deleteButton = content.querySelector('[data-transfer-action="delete-selected"]');
    if (deleteButton) deleteButton.disabled = count === 0;
    var selectAll = content.querySelector('[data-transfer-action="select-all"]');
    if (selectAll) selectAll.textContent = count === state.transfers.length && count > 0 ? flickText('取消全选') : flickText('全选');
  }
  function requestTransferRemoval(removeAll) {
    var selected = removeAll ? state.transfers.slice() : state.transfers.filter(function (item) { return !!state.transferSelection[item.id]; });
    if (!selected.length) { toast(flickText('请先选择要删除的种子任务')); return; }
    state.transferDeletePending = { items: selected, focusId: state.focused, transferIndex: state.transfers.indexOf(selected[0]) };
    state.dialog = true; dialog.hidden = false;
    dialog.innerHTML = '<section class="dialog-card library-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="transfer-delete-title"><h2 id="transfer-delete-title">' + (removeAll ? flickText('全部删除种子任务') : flickText('删除所选种子任务')) + flickText('？</h2><p>将删除 ') + selected.length + flickText(' 个任务及其观看记录，并释放对应的播放缓存。此操作无法撤销。</p><div class="dialog-actions">') + button('transfer-delete-cancel', flickText('取消'), 'cancel') + flickText('<button class="player-button focusable is-danger" data-focus="transfer-delete-confirm">确认删除</button></div></section>');
    dialog.querySelector('[data-action="cancel"]').onclick = closeDialog;
    dialog.querySelector('[data-focus="transfer-delete-confirm"]').onclick = confirmTransferRemoval;
    focus('transfer-delete-cancel', dialog);
  }
  function confirmTransferRemoval() {
    var operation = state.transferDeletePending;
    if (!operation || state.transferDeleteBusy) return;
    state.transferDeleteBusy = true; libraryRequestRevision++;
    var ids = operation.items.map(function (item) { return item.id; });
    var historyFence = historyJournal.beforeDelete(window.FlickReliability.deletedMatcher([], ids));
    if (!historyFence) { state.transferDeleteBusy = false; toast(flickText('待保存观看记录无法确认，请稍后重试删除')); return; }
    transferPoll.invalidate();
    var confirm = dialog.querySelector('[data-focus="transfer-delete-confirm"]');
    confirm.disabled = true; Loading.set(confirm,flickText('正在删除…'),true);
    request('/api/torrent/remove', 'POST', { ids: ids, historyWriter: historyFence.historyWriter, historyCutoff: historyFence.historyCutoff }, function (error, result) {
      historyJournal.afterDelete(error);
      transferPoll.invalidate();
      state.transferDeleteBusy = false;
      state.dialog = false; state.transferDeletePending = null; dialog.hidden = true; dialog.innerHTML = '';
      if (error) { focus(operation.focusId, content) || focus('transfer-manage', content); toast(flickText('删除失败：') + flickText(error.message)); return; }
      state.transferSelection = {}; state.transferManage = false;
      state.transfers = state.transfers.filter(function (item) { return ids.indexOf(item.id) < 0; });
      state.library = state.library.filter(function (item) { return ids.indexOf(item.torrentId) < 0; });
      renderTransfers();
      focus('transfer-manage', content);
      loadLibrary(function (libraryError) {
        refreshTransfers(function (transferError) {
          if (state.page === 'transfers' && !player.item && !state.dialog) renderTransferRows();
          var rows = content.querySelectorAll('.transfer-row.focusable');
          if (rows.length && document.activeElement && document.activeElement.getAttribute('data-focus') === 'transfer-manage') {
            focusNode(rows[Math.min(Math.max(operation.transferIndex, 0), rows.length - 1)]);
          }
          if (libraryError || transferError) toast(flickText('已删除并释放缓存，但列表刷新失败'));
          else toast(flickText('已释放并删除 ') + (result && result.removed || ids.length) + flickText(' 个种子任务'));
        });
      });
    });
  }
  function transferPollingNeeded() {
    if (state.transferDeleteBusy || state.libraryDeleteBusy) return false;
    var foreground = !document.hidden && updateForeground;
    return !!((foreground && state.page === 'transfers' && !player.item) ||
      (player.item && player.item.torrentId && (foreground || (window.FlickDesktop && player.model && player.model.phase === 'playing'))));
  }
  var transferPoll = new window.FlickReliability.TransferPoll({
    request: request,
    error: function (error) { if (!document.hidden && state.page === 'transfers' && !player.item) toast(flickText('任务加载失败：') + flickText(error.message)); },
    context: function () { return player.item && player.item.torrentId ? String(player.session) + ':' + player.item.torrentId : ''; },
    update: function (response, context) {
      state.transfers = response.items || [];
      var activeSelection = {};
      state.transfers.forEach(function (item) { if (state.transferSelection[item.id]) activeSelection[item.id] = true; });
      state.transferSelection = activeSelection;
      if (state.page === 'transfers' && !player.item && !state.dialog) renderTransferRows();
      if (player.item && player.item.torrentId && context === String(player.session) + ':' + player.item.torrentId) {
        var current = state.transfers.filter(function (item) { return item.id === player.item.torrentId; })[0];
        var node = player.root.querySelector('.player-buffer-detail');
        if (current && node) node.textContent = current.peers + flickText(' 个连接 · ') + bytes(current.downloadBytesPerSecond) + '/s · ' + (current.cacheMode === 'ram' ? flickText('内存缓存 ') + bytes(current.cacheBytes) : flickText('已验证 ') + bytes(current.verifiedBytes));
        if (current && current.error) player.event('failed', current.error);
      }
    }
  });
  function refreshTransfers(done) { transferPoll.refresh(done, !!done || !transferPollingNeeded()); }
  function applyLibrarySnapshot(data) {
    state.library = data.items || []; historyJournal.applyPending(state.library); refreshWatchedPosters();
    if(catalog&&!player.item&&!state.dialog)catalog.renderContinueRow();
  }
  function loadLibrary(done, speculative) {
    var revision = ++libraryRequestRevision, sequence = historyJournal.sequence;
    request('/api/library', 'GET', null, function (error, data) {
      var applied = !error && (!speculative || (revision === libraryRequestRevision && sequence === historyJournal.sequence && !state.libraryDeleteBusy && !state.transferDeleteBusy));
      if (applied) applyLibrarySnapshot(data);
      if (done) done(error, applied);
    });
  }
  // Only the underlying torrent-results card is softened; the active modal stays sharp.
  function setSourceBackdropCovered(covered) {
    var layer = catalog && catalog.sourceLayer;
    if (!layer) return;
    var enabled = !!(covered && catalog.sourceOpen && !catalog.sourceSuspended && catalog.sourceMode === 'torrent' && !layer.hidden);
    layer.classList.toggle('is-covered-by-dialog', enabled);
    if (enabled) layer.setAttribute('aria-hidden', 'true');
    else layer.removeAttribute('aria-hidden');
  }
  function closeDialog(restoreFocus) {
    if (state.continueActions) { if(state.continueActions.stage==='deleting')return; state.continueActions=null; dialog.classList.remove('source-action-layer'); }
    if (state.sourceActions) { cancelSourceActionRequest(); state.sourceActions = null; dialog.classList.remove('source-action-layer'); }
    setSourceBackdropCovered(false);
    if (state.phoneInput) { phoneInput.close(); state.phoneInput = null; }
    if (state.libraryDeletePending) { closeLibraryDelete(); return; }
    if (state.transferDeletePending) {
      var returnFocus = state.transferDeletePending.focusId;
      state.dialog = false; state.transferDeletePending = null; dialog.hidden = true; dialog.innerHTML = '';
      focus(returnFocus, content) || focus('transfer-manage', content);
      return;
    }
    if (state.preparing) { preparation.cancel(); state.preparing = null; player.endDesktopPlaybackWindow(); catalog.resumeSources(); }
    state.resolveGeneration += 1; state.dialog = false; state.busy = false; dialog.hidden = true; dialog.innerHTML = '';
    var target = (typeof restoreFocus === 'string' && restoreFocus) || state.dialogReturnFocus || 'torrent-input';
    state.dialogReturnFocus = '';
    if (!focus(target, modalScope() || content) && !focus('catalog-source-close', modalScope() || content) && !focus('torrent-input', content)) focusNav(state.page);
  }
  // The card's normal click is unchanged. Long press or desktop context menu
  // opens an optional action drawer; never starts a torrent playback reader.
  function sourceActionCandidate(node) {
    if (state.dialog || player.item || !catalog.sourceOpen || catalog.sourceSuspended || catalog.sourceMode !== 'torrent' || !node || !catalog.sourceLayer.contains(node)) return null;
    while (node && node !== catalog.sourceLayer && !(node.hasAttribute && (node.hasAttribute('data-source') || node.hasAttribute('data-source-resume-index')))) node=node.parentNode;
    if (!node || node===catalog.sourceLayer) return null;
    var item;
    if (node.hasAttribute('data-source')) item=catalog.visibleSources[Number(node.getAttribute('data-source'))];
    else { var entry=(catalog.sourceResumeItems||[])[Number(node.getAttribute('data-source-resume-index'))]; item=entry&&entry.item; }
    if (!item || !item.magnet) return null;
    return {item:item, focus:node.getAttribute('data-focus'), node:node};
  }
  function cancelSourceActionRequest() {
    var a=state.sourceActions;
    if (!a) return;
    a.revision += 1;
    if(a.request&&a.request.abort)a.request.abort();
    a.request=null;
  }
  function cardActionDrawer(title,name,markup,actions,focusId,backHandler) {
    dialog.classList.add('source-action-layer');
    dialog.hidden=false;
    dialog.innerHTML='<section class="dialog-card source-action-drawer" role="dialog" aria-modal="true" aria-labelledby="source-action-title"><header class="source-action-header"><h2 id="source-action-title">'+escape(title)+'</h2><p class="source-action-name">'+escape(name)+'</p></header><div class="source-action-scroll">'+markup+'</div><div class="dialog-actions">'+actions+'</div></section>';
    var backButton=dialog.querySelector('[data-action="source-action-back"]');
    if(backButton)backButton.onclick=backHandler;
    var close=dialog.querySelector('[data-action="source-action-close"]');
    if(close)close.onclick=closeDialog;
    focus(focusId,dialog);
  }
  function sourceDrawer(title,markup,actions,focusId) {
    var a=state.sourceActions;
    if(a)cardActionDrawer(title,a.item.title||a.item.filename||flickText('种子资源'),markup,actions,focusId,sourceActionBack);
  }
  function sourceActionBack() {
    var a=state.sourceActions;
    if(!a)return;
    if(a.stage==='menu')closeDialog();
    else if(a.stage==='info'&&a.files&&a.files.length>1)renderMediaFiles();
    else renderSourceActions();
  }
  function renderSourceActions() {
    cancelSourceActionRequest();
    var a=state.sourceActions;
    if(!a)return;a.stage='menu';
    sourceDrawer(flickText('种子操作'),
      flickText('<button class="player-button source-action-option focusable" data-focus="source-media-info" data-action="source-media-info"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg><span>媒体信息<small>查看视频、音轨与内嵌字幕</small></span></button><p class="source-action-note">按需查询第三方媒体信息服务，仅发送种子哈希和文件编号。</p>'),
      button('source-action-close',flickText('关闭'),'source-action-close'),'source-media-info');
    dialog.querySelector('[data-action="source-media-info"]').onclick=resolveMediaInfo;
  }
  function openSourceActions(candidate) {
    if(!candidate||state.dialog||state.busy)return false;
    state.dialogReturnFocus=candidate.focus; state.dialog=true;
    state.sourceActions={item:candidate.item,focus:candidate.focus,revision:0,request:null,stage:'menu',files:null,hash:''};
    setSourceBackdropCovered(true); renderSourceActions(); return true;
  }
  function mediaInfoLoading(message,detail) {
    sourceDrawer(flickText('媒体信息'),'<div class="source-info-loading" role="status" aria-live="polite"><div class="loading-spinner" aria-hidden="true"></div><strong>'+escape(message)+'</strong><p>'+escape(detail||flickText('可随时取消，不影响正常播放'))+'</p></div>',button('source-action-back',flickText('取消'),'source-action-back'),'source-action-back');
  }
  function mediaInfoError(message,retry) {
    sourceDrawer(flickText('媒体信息'),flickText('<div class="source-info-status" role="status"><strong>暂未获取到媒体信息</strong><p>')+escape(message||flickText('请重试，不影响正常播放。'))+'</p></div>',button('source-action-back',flickText('返回'),'source-action-back')+(retry?button('source-info-retry',flickText('重试'),'source-info-retry'):''),retry?'source-info-retry':'source-action-back');
    var node=dialog.querySelector('[data-action="source-info-retry"]');if(node)node.onclick=retry;
  }
  function resolveMediaInfo() {
    cancelSourceActionRequest();var a=state.sourceActions;if(!a)return;a.stage='resolve';a.files=null;
    var revision=a.revision;mediaInfoLoading(flickText('正在识别种子文件…'),flickText('资源较冷门时可能需要稍等，可随时取消'));
    a.request=request('/api/torrent/resolve','POST',{input:a.item.magnet,purpose:'media-info'},function(error,resolved){
      if(state.sourceActions!==a||a.revision!==revision)return;a.request=null;
      if(error||!resolved||!resolved.infohash){mediaInfoError(error&&flickText(error.message),resolveMediaInfo);return;}
      var expected=window.FlickSourceModel.hash(a.item);
      if(expected&&/^[a-f0-9]{40}$/i.test(expected)&&String(resolved.infohash).toLowerCase()!==expected.toLowerCase()&&!state.capabilities.fixture){mediaInfoError(flickText('种子哈希与所选资源不一致。'),resolveMediaInfo);return;}
      a.hash=String(resolved.infohash);
      a.files=(resolved.files||[]).filter(function(file){return /\.(mp4|mkv|webm|mov|avi|m4v|mpeg|mpg|ts|m2ts|mts|wmv|flv|ogv|3gp|vob)$/i.test(file.relative_path||file.path||'')&&Number(file.index)>=0&&Math.floor(Number(file.index))===Number(file.index);});
      if(!a.files.length){mediaInfoError(flickText('此种子没有可检查的视频文件。'),null);return;}
      if(a.files.length===1){queryMediaInfo(a.files[0]);return;}renderMediaFiles();
    });
  }
  function renderMediaFiles() {
    cancelSourceActionRequest();var a=state.sourceActions;if(!a||!a.files)return;a.stage='files';
    sourceDrawer(flickText('选择检查的视频'),flickText('<p class="source-action-note">合集中的文件可能具有不同的音轨和字幕。</p><div class="source-action-files">')+a.files.map(function(f,i){
      return '<button class="player-button focusable source-action-file" data-focus="source-info-file-'+i+'" data-info-file="'+i+'"><span>'+escape(f.title||f.relative_path||f.path)+'</span><small>'+escape(bytes(f.length))+'</small></button>';
    }).join('')+'</div>',button('source-action-back',flickText('返回'),'source-action-back'),'source-info-file-0');
    Array.prototype.forEach.call(dialog.querySelectorAll('[data-info-file]'),function(n){n.onclick=function(){queryMediaInfo(a.files[Number(n.getAttribute('data-info-file'))]);};});
  }
  function mediaInfoLanguage(code) {
    code=String(code||'').trim().toLowerCase();
    var names={eng:flickText('英语'),en:flickText('英语'),chi:flickText('中文'),zho:flickText('中文'),cmn:flickText('普通话'),yue:flickText('粤语'),zh:flickText('中文'),'zh-hans':flickText('简体中文'),'zh-hant':flickText('繁体中文'),jpn:flickText('日语'),ja:flickText('日语'),kor:flickText('韩语'),ko:flickText('韩语'),fre:flickText('法语'),fra:flickText('法语'),fr:flickText('法语'),ger:flickText('德语'),deu:flickText('德语'),de:flickText('德语'),spa:flickText('西班牙语'),es:flickText('西班牙语'),rus:flickText('俄语'),ru:flickText('俄语'),hin:flickText('印地语'),tha:flickText('泰语'),por:flickText('葡萄牙语'),ita:flickText('意大利语'),ara:flickText('阿拉伯语')};
    if(!code||code==='und'||code==='zxx')return flickText('未标注语言');
    return names[code]||code.toUpperCase();
  }
  function mediaInfoRate(n) { n=Number(n)||0;return n>0?(n>=1000000?(n/1000000).toFixed(2)+' Mbps':Math.round(n/1000)+' kbps'):''; }
  function mediaInfoCodec(v) { var code=String(v||'').toLowerCase();return ({h264:'H.264',hevc:'HEVC',av1:'AV1',vp8:'VP8',vp9:'VP9',ac3:'AC-3',eac3:'E-AC-3',truehd:'TrueHD',subrip:'SRT',ass:'ASS',hdmv_pgs_subtitle:'PGS',dvd_subtitle:'VobSub'})[code]||String(v||flickText('未知格式')).toUpperCase(); }
  function renderMediaInfo(file,result) {
    var a=state.sourceActions;if(!a)return;a.stage='info';var all=result.tracks||[];
    var sections=[['video',flickText('视频')],['audio',flickText('音轨')],['subtitle',flickText('内嵌字幕')]];
    var name=file.title||file.relative_path||file.path||flickText('视频文件');
    var markup='<p class="source-info-file-name">'+escape(name)+'</p><p class="source-info-provenance">'+(result.cached?flickText('已缓存 · '):'')+flickText('第三方媒体信息 · 仅用于选源参考</p>')+sections.map(function(def){
      var tracks=all.filter(function(t){return t.type===def[0];});
      return '<section class="source-info-group"><h3>'+def[1]+'<span>'+tracks.length+'</span></h3>'+(!tracks.length?flickText('<p class="source-info-empty">未检测到')+def[1]+'</p>':tracks.map(function(t,i){
        var caption=t.type==='video'?mediaInfoCodec(t.codec):mediaInfoLanguage(t.language);
        var parts=t.type==='video'?[t.width&&t.height?t.width+' × '+t.height:'',t.profile,t.transfer==='smpte2084'?'PQ':t.transfer==='arib-std-b67'?'HLG':'',mediaInfoRate(t.bitRate)]:[mediaInfoCodec(t.codec),t.channels?(t.channelLayout||t.channels+flickText(' 声道')):'',mediaInfoRate(t.bitRate),t.title];
        return '<div class="source-info-track"><span class="source-info-index">'+(i+1)+'</span><span><strong>'+escape(caption)+'</strong><small>'+parts.filter(Boolean).map(escape).join(' · ')+'</small></span></div>';
      }).join(''))+'</section>';
    }).join('');
    sourceDrawer(flickText('媒体信息'),markup,button('source-action-back',flickText('返回'),'source-action-back'),'source-action-back');
    var region=dialog.querySelector('.source-action-scroll');
    if(region&&region.scrollHeight>region.clientHeight){region.setAttribute('role','region');region.setAttribute('aria-label',flickText('媒体信息详情'));var footer=dialog.querySelector('.dialog-actions'),hint=document.createElement('span');hint.className='source-info-scroll-hint';hint.textContent=desktopHost?flickText('滚动查看详情'):flickText('上下键滚动查看');footer.insertBefore(hint,footer.firstChild);}
  }
  function queryMediaInfo(file,retried) {
    cancelSourceActionRequest();var a=state.sourceActions;if(!a)return;a.stage='info';
    var revision=a.revision;mediaInfoLoading(retried?flickText('正在再次获取媒体信息…'):flickText('正在检查媒体信息…'),retried?flickText('首次分析尚未返回，已自动重试一次，可随时取消'):flickText('首次分析可能需要约一分钟，可随时取消'));
    a.request=request('/api/torrent/media-info','POST',{hash:a.hash,index:Number(file.index)},function(error,result){
      if(state.sourceActions!==a||a.revision!==revision)return;a.request=null;
      if(error||!result||!Array.isArray(result.tracks)||!result.tracks.length){
        if(!retried&&error&&(error.status===502||error.status===503||error.status===504||error.code==='connection'||error.code==='timeout')){queryMediaInfo(file,true);return;}
        mediaInfoError(error&&flickText(error.message),function(){queryMediaInfo(file);});return;
      }
      renderMediaInfo(file,result);
    });
  }
  // Keep history actions separate from torrent actions. Both use the same
  // right-side drawer, D-pad routing and 600ms hold/desktop context gesture.
  function continueActionCandidate(node) {
    if(state.dialog||state.busy||state.libraryDeleteBusy||player.item||!catalog.active||catalog.detail||catalog.sourceOpen||!node||!content.contains(node)||(state.page!=='movies'&&state.page!=='shows'))return null;
    while(node&&node!==content&&!(node.hasAttribute&&node.hasAttribute('data-home-resume')))node=node.parentNode;
    if(!node||node===content||!visible(node))return null;
    var key=node.getAttribute('data-home-resume'),model=window.FlickLibraryModel;
    var records=model.continueWatching(state.library,catalog.kind),item=records.filter(function(row){var id=model.identity(row);return id&&id.key===key;})[0];
    if(!item)return null;
    return {type:'history',key:key,kind:catalog.kind,item:item,focus:node.getAttribute('data-focus'),node:node,index:records.indexOf(item)};
  }
  function libraryHistoryActionCandidate(node){
    if(state.dialog||state.busy||state.libraryDeleteBusy||player.item||catalog.active||state.page!=='library'||state.libraryManage||state.libraryMode==='all'||!node||!content.contains(node))return null;
    while(node&&node!==content&&!(node.hasAttribute&&node.hasAttribute('data-id')))node=node.parentNode;
    if(!node||node===content||!node.classList.contains('media-card')||!visible(node))return null;
    var id=node.getAttribute('data-id'),item=visibleLibraryItems().filter(function(row){return row.id===id;})[0];
    if(!item)return null;
    var nodes=content.querySelectorAll('.library-grid .media-card[data-id]');
    return {type:'history',scope:'library',mode:state.libraryMode,id:id,item:item,focus:node.getAttribute('data-focus'),node:node,index:Array.prototype.indexOf.call(nodes,node)};
  }
  function cardActionCandidate(node){return continueActionCandidate(node)||libraryHistoryActionCandidate(node)||sourceActionCandidate(node);}
  function continueRemovalIDs(a){
    if(a.scope!=='library')return window.FlickLibraryModel.titleHistoryIDs(state.library,a.key);
    var records=a.mode==='browsing'?browsing.items:state.library;
    return records.some(function(row){return row.id===a.id&&(a.mode==='browsing'||row.position>0&&!row.completed);})?[a.id]:[];
  }
  function openCardActions(candidate){return candidate&&candidate.type==='history'?openContinueActions(candidate):openSourceActions(candidate);}
  function openContinueActions(candidate){
    if(!candidate||state.dialog||state.busy||state.libraryDeleteBusy)return false;
    state.dialog=true;state.dialogReturnFocus=candidate.focus;
    state.continueActions={key:candidate.key,kind:candidate.kind,scope:candidate.scope||'home',mode:candidate.mode,id:candidate.id,focus:candidate.focus,index:candidate.index,title:candidate.scope==='library'&&candidate.mode==='continue'?window.FlickMediaPresentation.displayTitle(candidate.item):window.FlickMediaPresentation.title(candidate.item),stage:'menu'};
    renderContinueActions();return true;
  }
  function renderContinueActions(){
    var a=state.continueActions;if(!a)return;a.stage='menu';
    cardActionDrawer(flickText('观看操作'),a.title,
      '<button class="player-button source-action-option focusable is-danger" data-focus="continue-delete" data-action="continue-delete"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg><span>'+escape(flickText('删除观看记录'))+'<small>'+escape(a.mode==='browsing'?flickText('仅从最近观看中移除，保留播放进度'):a.scope==='library'?flickText('删除此卡片对应的播放记录'):flickText('从继续观看和播放历史中移除'))+'</small></span></button>',
      button('source-action-close',flickText('关闭'),'source-action-close'),'continue-delete',continueActionBack);
    dialog.querySelector('[data-action="continue-delete"]').onclick=renderContinueConfirm;
  }
  function continueActionBack(){var a=state.continueActions;if(!a||a.stage==='deleting')return;if(a.stage==='confirm')renderContinueActions();else closeDialog();}
  function renderContinueConfirm(){
    var a=state.continueActions;if(!a||a.stage==='deleting')return;
    var ids=continueRemovalIDs(a);
    if(!ids.length){closeDialog();return;}
    a.stage='confirm';a.ids=ids;
    var note=a.mode==='browsing'?flickText('将删除这张卡片的最近观看记录，保留播放进度。'):a.scope==='library'?flickText('将删除这张卡片对应的一条播放记录。'):a.kind==='tv'?flickText('将删除本剧全部 ')+ids.length+flickText(' 条观看记录。'):flickText('将删除本片的 ')+ids.length+flickText(' 条观看记录。');
    cardActionDrawer(flickText('确认删除'),a.title,
      '<div class="continue-delete-copy"><p>'+escape(note)+'</p><p class="source-action-note">'+escape(flickText('此操作无法撤销，不会删除种子、视频或其他片库内容。'))+'</p></div>',
      button('source-action-back',flickText('取消'),'source-action-back')+'<button class="player-button focusable is-danger" data-focus="continue-delete-confirm" data-action="continue-delete-confirm">'+escape(flickText('确认删除'))+'</button>','source-action-back',continueActionBack);
    dialog.querySelector('[data-action="continue-delete-confirm"]').onclick=confirmContinueRemoval;
  }
  function confirmContinueRemoval(){
    var a=state.continueActions;
    if(!a||a.stage!=='confirm'||state.libraryDeleteBusy)return;
    // If a background snapshot changed the deletion set, obtain fresh consent.
    var ids=continueRemovalIDs(a);
    if(ids.length!==a.ids.length||ids.some(function(id){return a.ids.indexOf(id)<0;})){renderContinueConfirm();return;}
    state.libraryDeleteBusy=true;libraryRequestRevision++;
    var watched=a.mode==='browsing',fence=watched?null:historyJournal.beforeDelete(window.FlickReliability.deletedMatcher(ids,[]));
    if(!watched&&!fence){state.libraryDeleteBusy=false;toast(flickText('待保存观看记录无法确认，请稍后重试删除'));return;}
    a.stage='deleting';var confirm=dialog.querySelector('[data-action="continue-delete-confirm"]');Loading.set(confirm,flickText('正在删除…'),true);confirm.setAttribute('aria-disabled','true');
    function done(error){
      if(fence)historyJournal.afterDelete(error);state.libraryDeleteBusy=false;
      if(state.continueActions!==a){if(!error)loadLibrary();return;}
      if(error){a.stage='confirm';renderContinueConfirm();toast(flickText('删除失败：')+flickText(error.message));return;}
      a.stage='done';closeDialog();
      // Immediately clear the confirmed title's progress; never hide media or
      // wait for a successful refresh to remove the home card.
      if(!watched)state.library.forEach(function(item){if(ids.indexOf(item.id)>=0){item.position=0;item.duration=0;item.completed=false;item.progress=0;item.started=false;}});
      refreshWatchedPosters();
      if(a.scope==='library'){
        state.libraryScroll[state.libraryMode]=content.scrollTop;renderLibrary();
        var libraryCards=content.querySelectorAll('.library-grid .media-card[data-id]'),next=libraryCards[Math.min(a.index,libraryCards.length-1)];
        if(next)focus(next.getAttribute('data-focus'),content);else focus('library-'+state.libraryMode,content);
      }else{
        catalog.renderContinueRow();
        var host=content.querySelector('.home-continue-rail'),cards=host?host.querySelectorAll('[data-home-resume]'):[];
        var alternative=cards[Math.min(a.index,cards.length-1)]||content.querySelector('.catalog-grid .catalog-card,.catalog-tv-home-section .catalog-card');
        if(alternative)focus(alternative.getAttribute('data-focus'),content);else focusNav(state.page);
      }
      toast(flickText('已删除观看记录'));if(!watched)loadLibrary(null,true);
    }
    if(watched)browsing.remove(ids,done);
    else request('/api/library/remove','POST',{collection:'history',ids:ids,torrentIds:[],historyWriter:fence.historyWriter,historyCutoff:fence.historyCutoff},function(error,result){if(!error&&(!result||result.collection!=='history'||Number(result.removed)!==ids.length))error=new Error(flickText('删除结果未能确认'));done(error);});
  }
  function cancelSourceHold() { if(sourceHold){window.clearTimeout(sourceHold.timer);sourceHold.cancelled=true;} }
  function selectKey(down,repeat) {
    if(!down){if(!sourceHold)return true;var hold=sourceHold;sourceHold=null;window.clearTimeout(hold.timer);
      var selected=cardActionCandidate(document.activeElement);
      if(!hold.opened&&!hold.cancelled&&selected&&selected.focus===hold.focus)key(23);
      return true;}
    if(sourceHold)return true;
    var candidate=cardActionCandidate(document.activeElement);
    if(!candidate){if(!repeat)key(23);return true;}
    if(repeat)return true;
    var h={focus:candidate.focus,opened:false,cancelled:false,timer:0};sourceHold=h;
    h.timer=window.setTimeout(function(){
      if(sourceHold!==h||h.cancelled)return;var selected=cardActionCandidate(document.activeElement);
      if(selected&&selected.focus===h.focus)h.opened=openCardActions(selected);
    },600);
    return true;
  }
  window.FlickTVSelectKey=selectKey;
  window.FlickTVSelectCancel=function(){cancelSourceHold();sourceHold=null;};
  document.addEventListener('contextmenu',function(event){var selected=cardActionCandidate(event.target);if(selected){cancelSourceHold();event.preventDefault();openCardActions(selected);}});
  document.addEventListener('visibilitychange',function(){if(document.hidden){window.FlickTVSelectCancel();if(state.sourceActions||state.continueActions)closeDialog();}});
  function preparePlayback(item, queue, ready, returnTarget) {
    if (state.capabilities.fixture && !state.capabilities.torrentSidecar) { ready(); return; }
    var resumeAt = state.preferences.resume ? window.FlickPlayerModel.resume(Number(item.position)||0,Number(item.duration)||0,item.completed) : 0;
    var resumeTime = Math.floor(resumeAt/60) + ':' + (Math.floor(resumeAt%60)<10?'0':'') + Math.floor(resumeAt%60);
    state.preparing = item; state.preparingDirect = false; state.dialog = true; state.busy = true; state.dialogReturnFocus = returnTarget || state.focused;
    var art = tmdbArtworkURL(window.FlickMediaPresentation.preparationPoster(item));
    var identity = item.subtitleContext || {};
    var prepareTitle = identity.displayTitle || identity.title || item.title || flickText('未知影片');
    var prepareSeason = Number(item.season || identity.season) || 0;
    var prepareEpisode = Number(item.episode || identity.episode) || 0;
    var isSeries = identity.kind === 'tv' || !!item.series;
    var prepareMetadata = isSeries && prepareSeason > 0 && prepareEpisode > 0
      ? flickText('第 ') + prepareSeason + flickText(' 季 · 第 ') + prepareEpisode + flickText(' 集')
      : identity.year || (isSeries ? flickText('剧集资源') : flickText('影片资源'));
    dialog.hidden = false;
    dialog.innerHTML = '<section class="dialog-card playback-prepare-card" role="dialog" aria-modal="true" aria-labelledby="prepare-heading">' +
      '<div class="prepare-art"' + (art ? ' style="background-image:url(&quot;' + escape(art) + '&quot;)"' : '') + '><div class="prepare-art-shade"></div>' + (art ? '' : '<span class="prepare-art-mark" aria-hidden="true">✦</span>') + '<div class="prepare-film"><p>' + escape(prepareMetadata) + '</p></div></div>' +
      flickText('<div class="prepare-body"><div class="prepare-ring" data-prepare-ring role="progressbar" aria-label="播放准备" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><svg viewBox="0 0 120 120" aria-hidden="true"><circle class="prepare-ring-track" cx="60" cy="60" r="52"/><circle class="prepare-ring-fill" cx="60" cy="60" r="52" stroke-dasharray="326.73" stroke-dashoffset="326.73"/></svg><div class="prepare-percentage"><strong data-prepare-percent>···</strong><span>播放准备</span></div></div><h3 class="prepare-heading" id="prepare-heading"><strong class="prepare-heading-title" title="') + escape(prepareTitle) + '">' + escape(prepareTitle) + flickText('</strong></h3><p class="prepare-caption" data-prepare-caption>准备完成后自动播放，也可立即播放</p><div class="prepare-stats"><div><span>已缓冲</span><strong data-prepare-bytes>—</strong></div><div><span>接收速度</span><strong data-prepare-speed>—</strong></div><div><span>资源连接</span><strong data-prepare-peers>—</strong></div></div><p class="prepare-error" data-prepare-error hidden></p><div class="dialog-actions prepare-actions">') + button('prepare-now', flickText('立即播放'), 'play-now') + button('prepare-cancel', flickText('取消播放'), 'cancel') + flickText('<button class="player-button focusable prepare-retry" data-focus="prepare-retry" data-action="retry" hidden>重新准备</button></div></div></section>');
    dialog.querySelector('[data-action="cancel"]').onclick = closeDialog;
    dialog.querySelector('[data-action="retry"]').onclick = function () { preparePlayback(item, queue, ready, returnTarget); };
    dialog.querySelector('[data-action="play-now"]').onclick = function () { state.preparingDirect = true; this.disabled = true; Loading.set(this,flickText('正在进入…'),true); preparation.playNow(); };
    focus('prepare-now');
    setSourceBackdropCovered(true);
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
      dialog.querySelector('[data-prepare-caption]').textContent = failed ? flickText('可以重新准备，或返回选择其他资源') : resumeAt>0 ? flickText('从 ') + resumeTime + flickText(' 继续 · ') + (status.stage==='locating' ? flickText('正在定位播放位置') : flickText('准备完成后自动播放，也可立即播放')) : flickText('准备完成后自动播放，也可立即播放');
      dialog.querySelector('[data-prepare-bytes]').textContent = bytes(status.bufferedBytes || 0) + (status.targetBytes ? ' / ' + bytes(status.targetBytes) : '');
      dialog.querySelector('[data-prepare-speed]').textContent = bytes(status.downloadBytesPerSecond || 0) + '/s';
      dialog.querySelector('[data-prepare-peers]').textContent = (status.peers || 0) + flickText(' 个');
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
    }, resumeAt);
  }
  document.addEventListener('visibilitychange', function () { if (document.hidden && state.preparing && window.FlickTVApp) closeDialog(); });
  window.addEventListener('pagehide', function () { if (state.preparing) preparation.cancel(); });
  function resolveTorrent(input, returnTarget, subtitleContext, resumeTarget) {
    if (state.busy) return;
    input = String(input || '').trim(); if (!/^(magnet:|https:\/\/)/.test(input)) { toast(flickText('请输入 magnet 链接或 HTTPS .torrent 地址')); return; }
    state.dialogReturnFocus = returnTarget || state.focused;
    state.busy = true; state.dialog = true; var generation = ++state.resolveGeneration;
    dialog.hidden = false; dialog.innerHTML = flickText('<div class="dialog-card" role="dialog" aria-modal="true"><h2>正在识别视频</h2><div class="loading-spinner"></div><p>正在获取 Torrent 元数据，请稍候…</p>') + button('resolve-cancel', flickText('取消'), 'cancel') + '</div>';
    dialog.querySelector('[data-action="cancel"]').onclick = closeDialog; focus('resolve-cancel');
    setSourceBackdropCovered(true);
    request('/api/torrent/resolve', 'POST', { input: input }, function (error, resolved) {
      if (generation !== state.resolveGeneration) return;
      state.busy = false;
      if (error) { dialog.querySelector('p').textContent = flickText('识别失败：') + flickText(error.message); var ring=dialog.querySelector('.loading-spinner');if(ring)ring.hidden=true;return; }
      var videos = (resolved.files || []).filter(function (file) { return /\.(mp4|mkv|webm|mov|avi|m4v|mpeg|mpg|ts|m2ts|mts|wmv|flv|ogv|3gp|vob)$/i.test(file.relative_path || file.path || ''); });
      var matchedResumeFile = window.FlickSourceModel.resumeFile(resolved.infohash,resumeTarget,videos,window.FlickPlayerModel.torrentEpisodeInfo);
      var resumeIndex = matchedResumeFile ? Number(matchedResumeFile.index) : null;
      var requestedSeason = Number(matchedResumeFile && resumeTarget.season) || Number(subtitleContext && subtitleContext.season) || 0;
      // Do not let stale detail selection override a matched history file.
      // Keep history identity out of persisted subtitle context unless this
      // exact file is actually selected and confirmed by the backend.
      var parsedEpisodes = videos.map(function (file) {
        return { index: Number(file.index), info: window.FlickPlayerModel.torrentEpisodeInfo(file, requestedSeason) };
      });
      var episodeByFileIndex = {};
      parsedEpisodes.forEach(function (entry) { episodeByFileIndex[entry.index] = entry.info; });
      var packedEpisodes = parsedEpisodes.filter(function (entry) { return entry.info.season === requestedSeason && entry.info.episode > 0; });
      var packedEpisodeNumbers = {};
      packedEpisodes.forEach(function (entry) { packedEpisodeNumbers[entry.info.episode] = true; });
      var isSeasonPack = subtitleContext && subtitleContext.kind === 'tv' && requestedSeason > 0 && Object.keys(packedEpisodeNumbers).length > 1;
      var initiallySelected = {};
      if ((!resumeTarget || matchedResumeFile) && isSeasonPack) packedEpisodes.forEach(function (entry) { initiallySelected[entry.index] = true; });
      if (matchedResumeFile) initiallySelected[resumeIndex] = true;
      var requiresChoice = videos.length !== 1 || (!!resumeTarget && !matchedResumeFile);
      if (requiresChoice) {
        var selectionNote = resumeTarget ? (matchedResumeFile ?
          flickText('已定位上次观看的文件，保留勾选即可从该文件继续播放。') + (isSeasonPack ? flickText(' 可取消不想加入连续播放的集。') : '') :
          flickText('无法准确匹配上次观看的文件，请手动选择要播放的视频。')) :
          isSeasonPack ? flickText('已识别为第 ') + requestedSeason + flickText(' 季合集，默认选中该季各集，可取消不想加入连续播放的集。') : flickText('勾选想看的视频，可按顺序连续观看。');
        dialog.innerHTML = '<div class="dialog-card" role="dialog" aria-modal="true"><h2>' + escape(resolved.name || flickText('选择视频')) + '</h2><p>' + selectionNote + '</p><div class="file-choices">' + videos.map(function (file, index) {
          var selected = resumeTarget ? !!initiallySelected[Number(file.index)] : isSeasonPack ? !!initiallySelected[Number(file.index)] : index === 0;
          return '<label class="file-choice"><span class="file-selection-control"><input class="focusable focus-row-control" data-focus="file-' + file.index + '" type="checkbox" value="' + file.index + '" aria-label="' + escape(file.title || file.relative_path || file.path) + '" ' + (selected ? 'checked' : '') + '>'+Selection.icon()+'</span><span>' + escape(file.title || file.relative_path || file.path) + '</span><small>' + bytes(file.length) + '</small></label>';
        }).join('') + (!videos.length ? flickText('<p>这个 Torrent 中没有可播放的视频。</p>') : '') + '</div><div class="dialog-actions">' + button('files-cancel', flickText('取消'), 'cancel') + (videos.length ? button('files-play', flickText('开始播放'), 'play') : '') + '</div><p class="menu-error" data-resolve-error></p></div>';
        dialog.querySelector('[data-action="cancel"]').onclick = closeDialog;
      } else {
        dialog.innerHTML = flickText('<div class="dialog-card" role="dialog" aria-modal="true"><h2>正在准备播放</h2><div class="loading-spinner"></div><p data-resolve-error>已找到视频，正在准备播放资源…</p><div class="dialog-actions">') + button('resolve-cancel', flickText('取消'), 'cancel') + flickText('<button class="player-button focusable" data-focus="files-play" data-action="play" hidden>重试</button></div></div>');
        dialog.querySelector('[data-action="cancel"]').onclick = closeDialog;
      }
      var start = dialog.querySelector('[data-action="play"]');
      function startSelected(selected) {
        if (state.busy) return;
        if (!selected.length) { toast(flickText('请选择至少一个视频')); return; }
        var resumePicked = matchedResumeFile && selected.indexOf(resumeIndex) >= 0;
        var playbackContext=subtitleContext;
        if(resumeTarget && subtitleContext){
          playbackContext=Object.assign({},subtitleContext);
          playbackContext.season=resumePicked ? Number(resumeTarget.season)||0 : Number((subtitleContext.torrentRelease||{}).season)||0;
          playbackContext.episode=resumePicked ? Number(resumeTarget.episode)||0 : 0;
          playbackContext.episodeName='';
        }
        state.busy = true; if (start) { start.disabled = true; Loading.set(start,flickText('正在准备播放…'),true); }
        var ring=dialog.querySelector('.loading-spinner:not(.loading-spinner-small)');if(ring)ring.hidden=false;
        request('/api/torrent/start', 'POST', { input: input, files: selected }, function (error, result) {
          if (generation !== state.resolveGeneration) return;
          if (error) { selectionFailure(flickText('启动失败：') + flickText(error.message)); return; }
          if(resumePicked && (!result || window.FlickSourceModel.hash({hash:result.infohash})!==window.FlickSourceModel.hash({hash:resumeTarget.hash}))){
            selectionFailure(flickText('启动结果与上次观看的种子不一致，请重新选择'));return;
          }
          loadLibrary(function (error) {
            if (generation !== state.resolveGeneration) return;
            if (error) { selectionFailure(flickText('媒体库加载失败，请重试')); return; }
            var queue = state.library.filter(function (item) { return item.torrentId === result.infohash && selected.indexOf(item.index) >= 0; });
            var exactResumeItem=resumePicked && queue.filter(function(item){return Number(item.index)===resumeIndex;})[0];
            if(resumePicked && !exactResumeItem){selectionFailure(flickText('未能加载上次观看的文件，请重试'));return;}
            if (playbackContext) queue.forEach(function (item) {
              var historicalIdentity=resumePicked && item===exactResumeItem;
              item.subtitleContext = Object.assign({},playbackContext);
              if (item.subtitleContext.kind === 'tv') {
                // On an explicit manual choice after a failed match, parse
                // using the original seed season, not the mismatched history.
                var parsedEpisode = resumeTarget && !resumePicked ? window.FlickPlayerModel.torrentEpisodeInfo(item,playbackContext.season) :
                  episodeByFileIndex[Number(item.index)] || window.FlickPlayerModel.torrentEpisodeInfo(item, playbackContext.season);
                var episodeSeason = (historicalIdentity && Number(resumeTarget.season)) || Number(parsedEpisode.season) || Number(item.season) || Number(playbackContext.season) || 0;
                var episodeNumber = (historicalIdentity && Number(resumeTarget.episode)) || Number(parsedEpisode.episode) || Number(item.episode) || (selected.length === 1 ? Number(playbackContext.episode) : 0);
                item.season = episodeSeason; item.episode = episodeNumber;
                item.torrentEpisodeSeason = episodeSeason; item.torrentEpisodeNumber = episodeNumber;
                if (episodeSeason) item.subtitleContext.season = episodeSeason;
                if (episodeNumber) item.subtitleContext.episode = episodeNumber;
                else delete item.subtitleContext.episode;
                if ((playbackContext.season && item.subtitleContext.season !== playbackContext.season) ||
                    (playbackContext.episode && item.subtitleContext.episode !== playbackContext.episode)) item.subtitleContext.episodeName = '';
              }
              if (playbackContext.torrentRelease) item.torrentRelease = Object.assign({}, playbackContext.torrentRelease);
            });
            if (!queue.length) { selectionFailure(flickText('未能加载选定的视频，请重试')); return; }
            queue.sort(function (a, b) {
              return (Number(a.season || (a.subtitleContext || {}).season) || 0) - (Number(b.season || (b.subtitleContext || {}).season) || 0) ||
                (Number(a.episode || (a.subtitleContext || {}).episode) || 0) - (Number(b.episode || (b.subtitleContext || {}).episode) || 0) ||
                String(a.title || '').localeCompare(String(b.title || ''));
            });
            queue.torrentEpisodeQueue = queue.length > 0 && queue.every(function (item) {
              return item.subtitleContext && item.subtitleContext.kind === 'tv' && Number(item.torrentEpisodeSeason) === Number(playbackContext && playbackContext.season) && Number(item.torrentEpisodeNumber) > 0;
            });
            queue.torrentEpisodeSeason = Number(playbackContext && playbackContext.season) || 0;
            queue.torrentEpisodeChoices = queue;
            var initialItem = exactResumeItem || queue.filter(function (item) {
              return Number(item.torrentEpisodeSeason) === Number(playbackContext && playbackContext.season) &&
                Number(item.torrentEpisodeNumber) === Number(playbackContext && playbackContext.episode);
            })[0] || queue[0];
            closeDialog(returnTarget || 'torrent-add'); transferPoll.invalidate(); refreshTransfers();
            player.open(initialItem, queue);
          });
        });
      }
      function selectionFailure(message) {
        state.busy=false;if(start){start.disabled=false;Loading.set(start,flickText('开始播放'),false);}
        dialog.querySelector('[data-resolve-error]').textContent = message;
        if (!requiresChoice) { var spinner = dialog.querySelector('.loading-spinner'); if (spinner) spinner.hidden = true; start.hidden = false; start.textContent = flickText('重试'); start.onclick = function () { startSelected([videos[0].index]); }; focus('files-play'); }
      }
      if (!requiresChoice) { startSelected([videos[0].index]); return; }
      if (start) start.onclick = function () {
        startSelected(Array.prototype.map.call(dialog.querySelectorAll('input:checked'), function (node) { return Number(node.value); }));
      };
      focus(matchedResumeFile?'file-' + resumeIndex:videos.length ? 'file-' + videos[0].index : 'files-cancel');
    });
  }
  function renderSettings() {
    var p = state.preferences, choices = {};
    var previousPane = content.querySelector('.settings-pane'), previousScroll = previousPane ? previousPane.scrollTop : 0;
    function aria2Address(endpointValue) {
      var match = String(endpointValue || '').match(/^https?:\/\/(\d{1,3}(?:\.\d{1,3}){3})(?::(\d+))?(?:\/jsonrpc)?\/?$/i);
      if (!match) return {ip:'',port:6800};
      var parts = match[1].split('.');
      var port = match[2] ? Number(match[2]) : 6800;
      return parts.every(function (part) { return Number(part) >= 0 && Number(part) <= 255; }) && port >= 1 && port <= 65535 ? {ip:match[1],port:port} : {ip:'',port:6800};
    }
    function select(id, field, label, values, current) {
      choices[id] = { field: field, label: label, values: values };
      var selected = values.filter(function (v) { return String(v[0]) === String(current); })[0] || values[0];
      return '<div id="' + id + '" class="settings-choice" data-setting-field="' + field + '" role="group" aria-labelledby="' + id + '-title"><div class="settings-choice-heading"><span id="' + id + '-title" class="settings-choice-title">' + escape(label) + '</span><span class="settings-choice-feedback" data-setting-feedback aria-hidden="true"></span></div><div class="settings-inline-options">' + values.map(function (value, index) {
        var active = String(value[0]) === String(selected[0]);
        return '<button type="button" class="player-button settings-option focusable" data-focus="' + id + '-' + index + '" data-setting-value="' + escape(value[0]) + '" aria-pressed="' + active + '">' + Selection.label(escape(value[1]),active) + '</button>';
      }).join('') + '</div></div>';
    }
    var client = p.downloadClient || 'none', cfg = state.downloaders[client] || {}, isQB = client === 'qbittorrent', isAria = client === 'aria2';
    var secretConfigured = isQB ? cfg.passwordConfigured : cfg.tokenConfigured;
    var ariaAddress = aria2Address(cfg.endpoint);
    var endpointMarkup = isAria ? flickText('<label class="downloader-field"><span>Aria2 IP 地址</span><span class="downloader-endpoint"><span>http://</span><input type="text" inputmode="decimal" class="focusable downloader-input" data-focus="downloader-endpoint" autocomplete="off" placeholder="192.168.1.20" value="') + escape(ariaAddress.ip) + flickText('"><span>/jsonrpc</span></span></label><label class="downloader-field"><span>Aria2 端口</span><input type="number" inputmode="numeric" min="1" max="65535" class="focusable downloader-input downloader-port" data-focus="downloader-port" aria-label="Aria2 端口" value="') + escape(ariaAddress.port) + '"></label>' : flickText('<label class="downloader-field"><span>qBittorrent Web UI 地址</span><input type="url" class="focusable downloader-input" data-focus="downloader-endpoint" autocomplete="off" placeholder="http://192.168.1.20:8080" value="') + escape(cfg.endpoint || '') + '"></label>';
    var downloadConfigMarkup = flickText('<section class="settings-card downloader-settings" aria-labelledby="settings-downloader-title"><h2 id="settings-downloader-title">种子下载</h2><div class="settings-list">') +
      select('setting-download-client','downloadClient',flickText('下载器'),[['none',flickText('暂不配置')],['qbittorrent','qBittorrent'],['aria2','Aria2']],client) +
      flickText('<p class="settings-help">Flick 只提交磁力链接；下载任务和播放由下载器及外部播放器处理。</p>') +
      '<div class="downloader-config"' + (client === 'none' ? ' hidden' : '') + '>' +
      endpointMarkup +
      (isQB ? flickText('<label class="downloader-field"><span>账号</span><input type="text" class="focusable downloader-input" data-focus="downloader-username" autocomplete="off" value="') + escape(cfg.username || '') + flickText('"></label><label class="downloader-field"><span>密码</span><input type="password" class="focusable downloader-input" data-focus="downloader-secret" autocomplete="new-password" placeholder="') + (cfg.passwordConfigured ? flickText('已配置；留空保持不变') : flickText('未设置')) + '"></label>' : isAria ? flickText('<label class="downloader-field"><span>RPC 密钥</span><input type="password" class="focusable downloader-input" data-focus="downloader-secret" autocomplete="new-password" placeholder="') + (cfg.tokenConfigured ? flickText('已配置；留空保持不变') : flickText('未设置')) + '"></label>' : '') +
      flickText('<label class="downloader-field"><span>下载目录（可选）</span><input type="text" class="focusable downloader-input" data-focus="downloader-directory" autocomplete="off" placeholder="留空使用下载器默认目录" value="') + escape(cfg.directory || '') + '"></label>' +
      '<div class="downloader-actions">' + (desktopHost ? '' : button('downloader-scan',flickText('扫码配置'),'scan-downloader')) + button('downloader-test',flickText('测试连接'),'test-downloader') + (secretConfigured ? button('downloader-clear-auth',flickText('清除认证信息'),'clear-downloader-auth') : '') + '</div>' +
      '<p class="downloader-status" data-downloader-status role="status" aria-live="polite">' + escape(state.downloaderStatus || (client === 'none' ? flickText('请选择并配置一个下载器。') : flickText('下载器设置会在离开输入框后自动保存。'))) + flickText('</p><p class="settings-help">扫码后可在手机一次填写全部配置并回传电视；Aria2 可分别输入 IP 和端口。</p></div></div></section>');
    var onlineProviders = state.onlineProviders || [];
    function providerOptions(group) { return onlineProviders.filter(function (row) { return row.group === group; }).map(function (row) { return [row.id, row.name]; }); }
    var regionalDefaults = providerOptions('regional'), onlineDefaults = providerOptions('online');
    var onlineConfigMarkup = regionalDefaults.length && onlineDefaults.length ? flickText('<section class="settings-card" aria-labelledby="settings-online-title"><h2 id="settings-online-title">在线视频</h2><div class="settings-list">') + select('setting-regional-source','defaultRegionalProvider',flickText('亚洲影片默认源'),regionalDefaults,p.defaultRegionalProvider) + select('setting-online-source','defaultOnlineProvider',flickText('其他影片默认源'),onlineDefaults,p.defaultOnlineProvider) + flickText('</div><p class="settings-help">按出品地区自动选择；跨地区合拍或地区不明时使用其他影片默认源。手动选源仅记在当前电影或整部剧。</p></section>') : '';
    var categories = [
      {id:'display',label:flickText('界面与导航'),markup:flickText('<section class="settings-card" aria-labelledby="settings-display-title"><h2 id="settings-display-title">界面与导航</h2><div class="settings-list">') + select('setting-sidebar','sidebarMode',flickText('菜单显示'),[['expanded',flickText('图标和文字')],['icons',flickText('仅显示图标')]],p.sidebarMode || 'expanded') + select('setting-language','uiLanguage',flickText('界面语言'),[['system',flickText('跟随系统')],['zh-CN','简体中文'],['zh-TW','繁體中文'],['en-US','English']],p.uiLanguage || 'system') + '</div></section>'}
    ];
    if (onlineConfigMarkup) categories.push({id:'online',label:flickText('在线视频'),markup:onlineConfigMarkup});
    categories.push({id:'download',label:flickText('种子下载'),markup:downloadConfigMarkup});
    categories.push({id:'subtitles',label:flickText('字幕'),markup:
      flickText('<section class="settings-card global-subtitle-card" aria-labelledby="global-subtitle-title"><h2 id="global-subtitle-title">字幕</h2><div class="global-subtitle-layout"><div class="global-subtitle-controls"><div id="global-subtitle-size-setting" class="settings-choice subtitle-size-setting" data-setting-field="subtitleSize"><div class="settings-choice-heading"><label for="global-subtitle-size" class="settings-choice-title">字幕字号</label><span data-setting-feedback class="settings-choice-feedback" aria-hidden="true"></span><output data-global-subtitle-value for="global-subtitle-size">')+escape(p.subtitleSize||28)+flickText('</output></div><div class="subtitle-size-control" data-global-subtitle-control><span aria-hidden="true">小</span><div class="subtitle-size-slider"><div class="subtitle-size-track" aria-hidden="true"><div data-global-subtitle-fill></div></div><input id="global-subtitle-size" class="subtitle-size-range focusable" data-focus="global-subtitle-size" type="range" min="16" max="56" step="1" aria-label="字幕字号" value="')+escape(p.subtitleSize||28)+flickText('"></div><span aria-hidden="true">大</span></div><div class="subtitle-size-reset">')+button('global-subtitle-reset',flickText('恢复默认字号（28）'),'global-subtitle-reset')+flickText('</div></div><p class="settings-help">设置会同步应用到播放器的文字字幕。</p></div><div class="global-subtitle-preview-wrap"><div class="global-subtitle-preview" aria-label="按画面比例预览字幕"><div class="global-subtitle-preview-surface"><span data-global-subtitle-sample>这是一段字幕预览</span></div></div><p class="settings-help">字幕预览 · 按画面比例显示</p></div></div></section>')});
    categories.push({id:'tmdb',label:flickText('TMDB 连接'),markup:flickText('<section class="settings-card" aria-labelledby="settings-tmdb-title"><h2 id="settings-tmdb-title">TMDB 连接</h2><div class="settings-list">') + select('setting-tmdb-connection','tmdbConnection',flickText('连接方式'),[['auto',flickText('自动')],['direct',flickText('官方直连')],['proxy',flickText('代理优先')]],p.tmdbConnection||'auto') + flickText('</div><div class="tmdb-test-block"><p class="settings-help">直连失败依次尝试 CUB、Skaz；代理可能接收 TMDB 密钥。</p><div class="downloader-actions">') + button('settings-tmdb-test',flickText('测试连接'),'tmdb-test') + '</div><p class="settings-help" data-tmdb-connection-status role="status"></p></div></section>'});
    categories.push({id:'system',label:flickText('系统与更新'),markup:flickText('<section class="settings-card" aria-labelledby="settings-system-title"><h2 id="settings-system-title">系统与更新</h2><div class="settings-version"><span>当前版本</span><strong data-current-version></strong></div><p class="settings-help" data-update-message role="status"></p><p class="settings-help" data-update-notes hidden></p><div class="downloader-actions" data-update-actions>') + button('settings-check-update',flickText('检查更新'),'check-update') + button('settings-download-update',flickText('下载更新'),'download-update') + button('settings-cancel-update',flickText('取消下载'),'cancel-update') + button('settings-install-update',flickText('安装更新'),'install-update') + button('settings-copy-update',flickText('复制发行页'),'copy-update') + '</div><p class="settings-help" data-update-download role="status" hidden></p><p class="settings-help" data-update-link hidden></p><div class="settings-list">' + select('setting-update-proxy','updateProxy',flickText('更新连接'),updateProxyChoices,p.updateProxy || updateProxyChoices[0][0]) + flickText('</div><p class="settings-help">优先使用选中的代理，失败后依次尝试其余代理，最后直连 GitHub。选择直接连接则只使用 GitHub。更新检查不自动下载或安装。</p><div data-update-asset-links hidden></div></section>')});
    if (!categories.some(function(c){return c.id===state.settingsCategory;})) state.settingsCategory=categories[0].id;
    content.innerHTML = flickText('<div class="settings-workspace"><nav class="settings-rail" aria-label="设置分类">') + categories.map(function(c){return '<button type="button" class="settings-category focusable" data-focus="settings-category-'+c.id+'" data-settings-category="'+c.id+'" aria-pressed="'+(state.settingsCategory===c.id)+'">'+c.label+(c.id==='system'?'<span class="update-badge" aria-hidden="true" hidden><svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M15.5 6.6a6 6 0 1 0 .3 6.3M15.5 6.6V2.7m0 3.9h-4"/></svg></span>':'')+'</button>';}).join('') + '</nav><div class="settings-pane">' + categories.map(function(c){return '<div data-settings-panel="'+c.id+'"'+(state.settingsCategory===c.id?'':' hidden')+'>'+c.markup+'</div>';}).join('') + flickText('<div class="settings-persistence-error" hidden><span>设置已在本次使用中生效，但尚未保存。</span>') + button('settings-retry',flickText('重试'),'retry-settings') + '</div></div></div><span class="settings-status" id="settings-status" role="status" aria-live="polite"></span>';
    Array.prototype.forEach.call(content.querySelectorAll('[data-settings-category]'),function(node){
      node.onclick=function(){ selectSettingsCategory(node.getAttribute('data-settings-category'));focusNode(node); };
    });
    content.querySelector('.settings-pane').scrollTop=previousScroll;bindGlobalSubtitle();paintTMDBStatus();refreshTMDBStatus(true);
    content.querySelector('[data-action="tmdb-test"]').onclick=function(){
      if(tmdbTestBusy||preferenceStore.status('tmdbConnection')==='saving'||preferenceStore.status('tmdbConnection')==='error')return;
      tmdbTestBusy=true;this.setAttribute('aria-busy','true');paintTMDBStatus();
      request('/api/catalog/connection','POST',null,function(error,result){
        tmdbTestBusy=false;if(!error&&result&&result.api&&result.image)tmdbStatus=result;else if(!error)error=new Error(flickText('连接状态无效'));
        var current=content.querySelector('[data-action="tmdb-test"]');if(current)current.removeAttribute('aria-busy');
        paintTMDBStatus();if(error)toast(flickText('TMDB 连接测试失败，请重试'));
      });
    };
    content.querySelector('[data-action="check-update"]').onclick=function(){if(this.getAttribute('aria-disabled')!=='true')checkUpdates(true);};
    content.querySelector('[data-action="copy-update"]').onclick=function(){
      var status=state.updateStatus;
      copyUpdateAddress(status&&(status.known?status.known.releaseUrl:status.releasePage));
    };
    content.querySelector('[data-action="download-update"]').onclick=function(){if(this.getAttribute('aria-disabled')!=='true')changeUpdateDownload('download');};
    content.querySelector('[data-action="cancel-update"]').onclick=function(){if(this.getAttribute('aria-disabled')!=='true')changeUpdateDownload('cancel-download');};
    content.querySelector('[data-action="install-update"]').onclick=function(){
      var status=state.updateStatus, download=status&&status.download;
      if(window.FlickUpdateCanInstall(download&&download.name)&&window.FlickTVApp&&window.FlickTVApp.installUpdate){
        window.FlickTVApp.installUpdate(download.name);
      }
    };
    paintUpdateStatus();
    Object.keys(choices).forEach(function (id) {
      var choice = document.getElementById(id), definition = choices[id];
      Array.prototype.forEach.call(choice.querySelectorAll('[data-setting-value]'),function(node,index){
        node.onclick=function(){
          var value=definition.values[index][0], field=definition.field, target=node.getAttribute('data-focus');
          if(String(state.preferences[field])===String(value))return;
          state.preferences[field]=value;
          state.lastSettingFocus=target;
          if(field==='downloadClient'){
            state.downloaderStatus='';
            renderSettings();
            focus(target,content);
          } else {
            paintSettingChoice(choice);
            focusNode(node);
          }
          preferenceStore.save();
        };
      });
    });
    content.querySelector('[data-action="retry-settings"]').onclick = function () {
      if(!focus(state.lastSettingFocus,content)){var current=focusables(content.querySelector('.settings-pane'))[0];if(current)focusNode(current);}
      preferenceStore.retry();
    };
    bindDownloaderSettings();
    updateSettingsFeedback();
  }
  function focusSelectedSettingsCategory() {
    var rail=content.querySelector('.settings-rail');
    return rail?focusNode(rail.querySelector('[aria-pressed="true"]')||rail.querySelector('.settings-category')):false;
  }
  function selectSettingsCategory(id) {
    if (state.settingsCategory===id) return;
    state.settingsCategory=id;
    Array.prototype.forEach.call(content.querySelectorAll('[data-settings-panel]'),function(node){node.hidden=node.getAttribute('data-settings-panel')!==id;});
    Array.prototype.forEach.call(content.querySelectorAll('[data-settings-category]'),function(node){node.setAttribute('aria-pressed',String(node.getAttribute('data-settings-category')===id));});
    content.querySelector('.settings-pane').scrollTop=0;
    paintGlobalSubtitlePreview();
  }
  function paintGlobalSubtitlePreview(){
    var input=content.querySelector('#global-subtitle-size'),box=content.querySelector('.global-subtitle-preview');
    if(!input||!box)return;
    var size=Math.max(16,Math.min(56,Math.round(Number(state.preferences.subtitleSize)||28)));
    input.value=size;input.setAttribute('aria-valuetext',String(size));
    content.querySelector('[data-global-subtitle-value]').textContent=size;
    content.querySelector('[data-global-subtitle-fill]').style.width=((size-16)/40*100)+'%';
    if(box.clientWidth){var reference=desktopHost?Math.max(1,stage.offsetWidth):1280;content.querySelector('[data-global-subtitle-sample]').style.fontSize=(size*box.clientWidth/reference)+'px';}
  }
  function bindGlobalSubtitle(){
    var input=content.querySelector('#global-subtitle-size');if(!input)return;
    var control=content.querySelector('[data-global-subtitle-control]');
    function save(){var size=Math.max(16,Math.min(56,Math.round(Number(input.value)||28)));var changed=state.preferences.subtitleSize!==size;state.preferences.subtitleSize=size;state.lastSettingFocus=state.focused;paintGlobalSubtitlePreview();if(changed)preferenceStore.save();}
    input.addEventListener('focus',function(){control.classList.add('is-size-focused');});
    input.addEventListener('blur',function(){control.classList.remove('is-size-focused');});
    input.addEventListener('input',save);
    content.querySelector('[data-action=global-subtitle-reset]').onclick=function(){input.value=28;save();};
    paintGlobalSubtitlePreview();
  }
  function downloaderEndpointValue(client, raw) {
    var value = String(raw || '').trim();
    if (client !== 'aria2') return value;
    var parts = value.split('.');
    var port = Number(arguments.length > 2 ? arguments[2] : 6800);
    if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value) || !parts.every(function (part) { return Number(part) >= 0 && Number(part) <= 255; }) || !isFinite(port) || Math.floor(port) !== port || port < 1 || port > 65535) return null;
    return 'http://' + value + ':' + port + '/jsonrpc';
  }
  function bindDownloaderSettings() {
    var client = state.preferences.downloadClient;
    var endpoint = content.querySelector('[data-focus="downloader-endpoint"]');
    var port = content.querySelector('[data-focus="downloader-port"]');
    var username = content.querySelector('[data-focus="downloader-username"]');
    var secret = content.querySelector('[data-focus="downloader-secret"]');
    var directory = content.querySelector('[data-focus="downloader-directory"]');
    function status(text, failed) {
      if (state.preferences.downloadClient !== client) return;
      state.downloaderStatus = text;
      var node = content.querySelector('[data-downloader-status]');
      if (node) {
        node.textContent = text; node.classList.toggle('is-error', !!failed); node.classList.toggle('is-success', !failed && text.indexOf('连接成功') === 0);
        var actions = content.querySelector('.downloader-actions');
        if (state.page === 'settings' && actions && actions.contains(document.activeElement)) reveal(node);
      }
    }
    function save(fields, done) {
      state.downloaderQueue.push({client:client,fields:fields,done:done,status:status});
      runDownloaderConfigQueue();
    }
    if (endpoint) endpoint.onchange = function () {
      var value = downloaderEndpointValue(client,this.value,port && port.value);
      if (value === null) { status(flickText('请输入有效的 Aria2 IPv4 地址。'),true); return; }
      save({endpoint:value});
    };
    if (port) port.onchange = function () {
      var value = downloaderEndpointValue(client,endpoint && endpoint.value,this.value);
      if (value === null) { status(flickText('请输入有效的 Aria2 IPv4 地址和端口。'),true); return; }
      save({endpoint:value});
    };
    if (username) username.onchange = function () { save({username:this.value}); };
    if (directory) directory.onchange = function () { save({directory:this.value}); };
    if (secret) secret.onchange = function () {
      var value=this.value;
      if (!value) return;
      var payload = client === 'aria2' ? {token:value} : {password:value};
      save(payload, function (error) {
        if (error || !secret) return;
        secret.value=''; secret.placeholder=flickText('已配置；留空保持不变');
      });
    };
    var test = content.querySelector('[data-action="test-downloader"]');
    var scan = content.querySelector('[data-action="scan-downloader"]');
    if (scan) scan.onclick = function () {
      if (client !== 'qbittorrent' && client !== 'aria2') { status(flickText('请先选择 qBittorrent 或 Aria2。'),true); focus('setting-download-client',content); return; }
      if (preferenceStore.status('downloadClient') === 'saving' || preferenceStore.confirmed.downloadClient !== client) { status(flickText('下载器选择正在保存，请稍候再扫码。')); return; }
      var cfg = state.downloaders[client] || {}, initial;
      if (client === 'aria2') initial = {ip:endpoint && endpoint.value || '',port:Number(port && port.value) || 6800,directory:directory && directory.value || '',secretConfigured:!!cfg.tokenConfigured};
      else initial = {endpoint:endpoint && endpoint.value || '',username:username && username.value || '',directory:directory && directory.value || '',secretConfigured:!!cfg.passwordConfigured};
      openPhoneInput('downloader-' + client,'downloader-scan',function(value){ applyPhoneDownloaderConfig('downloader-' + client,value); },initial);
    };
    if (test) test.onclick = function () {
      if (test.getAttribute('aria-busy') === 'true') return;
      if (client === 'none') { status(flickText('先选择 qBittorrent 或 Aria2。'),true); return; }
      var fields = {};
      if (endpoint) {
        fields.endpoint=downloaderEndpointValue(client,endpoint.value,port && port.value);
        if (fields.endpoint === null) { status(flickText('请输入有效的 Aria2 IPv4 地址和端口。'),true); return; }
      }
      if (username) fields.username=username.value;
      if (directory) fields.directory=directory.value;
      if (secret && secret.value) fields[client === 'aria2' ? 'token' : 'password']=secret.value;
      var clientName = client === 'aria2' ? 'Aria2' : 'qBittorrent';
      test.setAttribute('aria-disabled','true'); Loading.set(test,flickText('正在保存…'),true);
      status(flickText('正在保存下载器配置…'));
      save(fields,function (saveError) {
        if (saveError) { test.removeAttribute('aria-disabled'); Loading.set(test,flickText('测试连接'),false); return; }
        if (secret) { secret.value=''; secret.placeholder=flickText('已配置；留空保持不变'); }
        Loading.set(test,flickText('正在测试…'),true);
        status(flickText('配置已保存，正在测试与') + clientName + flickText('的连接…'));
        request('/api/downloaders/test?client=' + encodeURIComponent(client),'POST',{},function(error,result){
          test.removeAttribute('aria-disabled'); Loading.set(test,flickText('测试连接'),false);
          status(error ? flickText('连接失败：')+flickText(error.message) : flickText('连接成功 · ')+clientName+' '+(result&&result.version||''),!!error);
        });
      });
    };
    var clearAuth = content.querySelector('[data-action="clear-downloader-auth"]');
    if (clearAuth) clearAuth.onclick = function () {
      save({clearAuth:true},function(error){
        if(error || state.page !== 'settings' || state.preferences.downloadClient !== client)return;
        state.downloaderStatus='';
        renderSettings();
        focus('downloader-endpoint',content);
      });
    };
  }
  function applyPhoneDownloaderConfig(kind, raw) {
    var client = kind === 'downloader-qbittorrent' ? 'qbittorrent' : kind === 'downloader-aria2' ? 'aria2' : '';
    var config;
    try { config = JSON.parse(raw); } catch (_) { config = null; }
    function status(text, failed) {
      if (state.preferences.downloadClient !== client) return;
      state.downloaderStatus = text;
      var node = content.querySelector('[data-downloader-status]');
      if (node) { node.textContent = text; node.classList.toggle('is-error',!!failed); }
    }
    if (!client || !config || state.preferences.downloadClient !== client || typeof config.endpoint !== 'string') { status(flickText('配置未能读取，请重新扫码提交。'),true); return; }
    var fields = { endpoint:config.endpoint, directory:config.directory || '' };
    if (client === 'qbittorrent') {
      fields.username = config.username || '';
      if (config.password) fields.password = config.password;
    } else if (config.token) fields.token = config.token;
    state.downloaderQueue.push({client:client,fields:fields,status:status,done:function(error){
      if(error)return;
      status(flickText('配置已保存，正在测试连接…'));
      request('/api/downloaders/test?client=' + encodeURIComponent(client),'POST',{},function(testError,testResult){
        status(testError ? flickText('配置已保存，连接失败：')+testError.message : flickText('配置已保存 · 连接成功 · ')+(client==='aria2'?'Aria2 ':'qBittorrent ')+(testResult&&testResult.version||''),!!testError);
        if (state.page === 'settings' && state.preferences.downloadClient === client) { renderSettings(); focus('downloader-scan',content); }
      });
    }});
    runDownloaderConfigQueue();
  }
  function runDownloaderConfigQueue() {
    if (state.downloaderSaving || !state.downloaderQueue.length) return;
    var operation=state.downloaderQueue.shift();state.downloaderSaving=true;operation.status(flickText('正在保存下载器设置…'));
    request('/api/downloaders/config?client=' + encodeURIComponent(operation.client),'PUT',operation.fields,function(error,result){
      state.downloaderSaving=false;
      if(error)operation.status(flickText('保存失败：')+flickText(error.message),true);
      else{if(result)state.downloaders[operation.client]=result;operation.status(flickText('下载器设置已保存。'));}
      if(operation.done)operation.done(error||null);
      runDownloaderConfigQueue();
    });
  }
  function updateSettingsFeedback() {
    if (!preferenceStore) return;
    if(window.FlickI18n&&state.page==='settings'&&!preferenceStore.saving&&!preferenceStore.error&&preferenceStore.confirmed.uiLanguage&&preferenceStore.status('uiLanguage')==='saved'&&window.FlickI18n.sync(preferenceStore.confirmed.uiLanguage,true))return;
    if (player && player.item) player.updateSubtitlePreferencesStatus();
    var sidebarFailed = preferenceStore.error && preferenceStore.status('sidebarMode') === 'error';
    applySidebarMode(sidebarFailed ? preferenceStore.confirmed.sidebarMode : state.preferences.sidebarMode);
    if (state.page !== 'settings') {
      if (preferenceStore.error && !(player && player.item)) toast(flickText('设置尚未保存，可在设置页重试'));
      return;
    }
    var status = content.querySelector('#settings-status');
    if (!status) return;
    Array.prototype.forEach.call(content.querySelectorAll('[data-setting-field]'), function (node) {
      var field = node.getAttribute('data-setting-field'), phase = preferenceStore.status(field);
      var text = { saving:flickText('正在保存…'),error:flickText('尚未保存'),saved:flickText('已保存'),idle:'' }[phase];
      Loading.set(node.querySelector('[data-setting-feedback]'),text,phase==='saving');
      node.setAttribute('data-save-state', phase);
      paintSettingChoice(node);
    });
    content.querySelector('.settings-persistence-error').hidden = !preferenceStore.error;
    content.querySelector('.settings-persistence-error > span').textContent = sidebarFailed ? flickText('菜单显示尚未保存，暂时保留原来的样式。') : flickText('设置已在本次使用中生效，但尚未保存。');
    paintUpdateStatus();
    if(preferenceStore.status('tmdbConnection')==='saved')refreshTMDBStatus(true);
    status.textContent = preferenceStore.error ? flickText('设置尚未保存，请重试') : preferenceStore.saving ? flickText('正在保存设置') : Object.keys(preferenceStore.touched).length ? flickText('设置已保存') : '';
  }
  function paintSettingChoice(group) {
    var field=group.getAttribute('data-setting-field'), current=String(state.preferences[field]);
    var options=group.querySelectorAll('[data-setting-value]');
    var matched=Array.prototype.some.call(options,function(node){return node.getAttribute('data-setting-value')===current;});
    Array.prototype.forEach.call(options,function(node,index){
      var selected=node.getAttribute('data-setting-value')===current || (!matched && index===0);
      node.setAttribute('aria-pressed',String(selected));
      node.querySelector('.selection-check').innerHTML=Selection.mark(selected);
    });
  }
  function focusSettingChoice(id){
    var group=document.getElementById(id);
    return group && focusNode(group.querySelector('[aria-pressed="true"]') || group.querySelector('.focusable'));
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
  function focusNav(page) {
    return focus('nav-' + page, document.getElementById('nav'));
  }
  function moveNav(current, direction) {
    var nav = navItems(), index = focusIndex(nav, current);
    if (direction === 'up' || direction === 'down') {
      index = window.FlickFocusModel.sidebar(index, nav.length, direction);
      if (index >= 0 && nav[index]) focusNode(nav[index]);
      return true;
    }
    if (direction === 'right') {
      if(state.page==='settings'&&focusSelectedSettingsCategory())return true;
      if (contentFocus[state.page] && focus(contentFocus[state.page], content)) return true;
      var first = content.querySelector('.home-continue-rail .focusable, .catalog-grid .focusable, .card-grid .focusable') || focusables(content)[0];
      if (first) focusNode(first);
      return true;
    }
    return true;
  }
  function moveLibraryTab(current, direction) {
    var tabs = content.querySelectorAll('[data-library-mode]'), index = focusIndex(tabs, current);
    if (direction === 'left' || direction === 'right') {
      var nextIndex = window.FlickFocusModel.adjacent(index, tabs.length, direction);
      if (nextIndex >= 0) return focusNode(tabs[nextIndex]);
      if (direction === 'left' && index === 0) focusNav('library');
      return true;
    }
    if (direction === 'up') { focusNav('library'); return true; }
    if (direction === 'down') {
      focus('library-type-'+state.libraryType,content);
      return true;
    }
    return true;
  }
  function moveLibraryToolbar(current, direction) {
    var toolbar=content.querySelector('.library-toolbar'),controls=focusables(toolbar),index=focusIndex(controls,current);
    if(direction==='left'||direction==='right'){
      var next=window.FlickFocusModel.adjacent(index,controls.length,direction);
      if(next>=0)focusNode(controls[next]);else if(direction==='left'&&index===0)focusNav('library');
      return true;
    }
    // If management wraps on small windows, traverse its real second row
    // before leaving the toolbar. Normal TV layout has a single row.
    if(focusNearest(toolbar,current,direction))return true;
    if(direction==='up')focus('library-'+state.libraryMode,content);
    else if(direction==='down'){
      var first=content.querySelector('.card-grid .focusable')||content.querySelector('.library-notice .focusable')||content.querySelector('.empty-actions .focusable');
      if(first)focusNode(first);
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
      var nextColumns = Number(nextGrid.getAttribute('data-focus-columns')) || 4;
      var column = Math.min(index % columns,nextColumns - 1), start = direction === 'up' ? Math.floor((nextGrid.children.length - 1) / nextColumns) * nextColumns : 0;
      if (nextGrid.children.length) focusNode(nextGrid.children[Math.min(start + column, nextGrid.children.length - 1)]);
    } else if (direction === 'up') {
      if (state.page === 'library' && gridIndex === 0) focus(state.libraryManage ? 'library-manage' : 'library-type-' + state.libraryType, content);
      else focusNav(state.page);
    }
    return true;
  }
  function moveTransferList(current, direction) {
    var rows = content.querySelectorAll('.transfer-row.focusable'), index = focusIndex(rows, current);
    if (direction === 'up' || direction === 'down') {
      var target = window.FlickFocusModel.adjacent(index, rows.length, direction);
      if (target >= 0) focusNode(rows[target]);
      else if (direction === 'up') focus(state.transferManage ? 'transfer-manage' : 'torrent-add', content);
      return true;
    }
    if (direction === 'left') focusNav('transfers');
    return true;
  }
  function moveTransferManagement(current, direction) {
    var controls = Array.prototype.filter.call(content.querySelectorAll('.transfer-management .focusable'), visible), index = focusIndex(controls, current);
    if (direction === 'left' || direction === 'right') {
      var nextIndex = window.FlickFocusModel.adjacent(index, controls.length, direction);
      if (nextIndex >= 0) return focusNode(controls[nextIndex]);
      if (direction === 'left' && index === 0) focusNav('transfers');
      return true;
    }
    if (direction === 'up') { focus('torrent-add', content); return true; }
    if (direction === 'down') {
      var first = content.querySelector('.transfer-row.focusable');
      if (first) focusNode(first);
      return true;
    }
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
      var manage = content.querySelector('[data-focus="transfer-manage"]');
      var first = content.querySelector('.transfer-row.focusable');
      if (manage) focusNode(manage);
      else if (first) focusNode(first);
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
  function moveSettings(current, direction) {
    if (state.page !== 'settings' || !content.contains(current)) return false;
    var rail=content.querySelector('.settings-rail'), pane=content.querySelector('.settings-pane');
    var category=ancestor(current,'settings-category',content), rows=focusables(pane);
    if(category){
      if(direction==='left') focusNav('settings');
      else if(direction==='right') {selectSettingsCategory(category.getAttribute('data-settings-category')); rows=focusables(pane);if(rows.length){var group=ancestor(rows[0],'settings-choice',pane);if(group)focusSettingChoice(group.id);else focusNode(rows[0]);}}
      else if(direction==='up'||direction==='down'){
        var cats=focusables(rail),next=window.FlickFocusModel.adjacent(focusIndex(cats,current),cats.length,direction);
        if(next>=0){selectSettingsCategory(cats[next].getAttribute('data-settings-category'));focusNode(cats[next]);}
      }
      return true;
    }
    var group=ancestor(current,'settings-choice',pane);
    if(group){
      if(direction==='left'||direction==='right'){
        if(!focusAdjacent(focusables(group),current,direction)&&direction==='left')focus('settings-category-'+state.settingsCategory,rail);
        return true;
      }
      // Move within a wrapped row first, then go to the adjacent logical
      // setting rather than skipping inputs whose centers are farther right.
      if(focusNearest(group,current,direction))return true;
      var siblings=focusables(group), edgeIndex=focusIndex(rows,direction==='up'?siblings[0]:siblings[siblings.length-1]);
      var nextRow=window.FlickFocusModel.adjacent(edgeIndex,rows.length,direction);
      if(nextRow>=0){
        var nextGroup=ancestor(rows[nextRow],'settings-choice',pane);
        if(nextGroup)focusSettingChoice(nextGroup.id);else focusNode(rows[nextRow]);
      }else if(direction==='up')pane.scrollTop=0;
      else if(direction==='down')pane.scrollTop=pane.scrollHeight-pane.clientHeight;
      return true;
    }
    var actions = ancestor(current,'downloader-actions',content);
    if (actions && (direction === 'left' || direction === 'right')) {
      var controls = focusables(actions), target = window.FlickFocusModel.adjacent(focusIndex(controls,current),controls.length,direction);
      if (target >= 0) focusNode(controls[target]);
      else if (direction === 'left') focus('settings-category-'+state.settingsCategory,rail);
      return true;
    }
    var index=focusIndex(rows,current);
    if(actions && (direction==='up'||direction==='down')){
      var buttons=focusables(actions);index=focusIndex(rows,direction==='up'?buttons[0]:buttons[buttons.length-1]);
    }
    if(direction==='left') focus('settings-category-'+state.settingsCategory,rail);
    else if(direction==='up'||direction==='down'){
      var next=window.FlickFocusModel.adjacent(index,rows.length,direction);
      if(next>=0){var targetGroup=ancestor(rows[next],'settings-choice',pane);if(targetGroup&&targetGroup!==group)focusSettingChoice(targetGroup.id);else focusNode(rows[next]);}
      var edge=next>=0?next:index;
      if(edge===0 && direction==='up'){
        if(next<0 || rows[0].getBoundingClientRect().bottom-pane.getBoundingClientRect().top+pane.scrollTop<=pane.clientHeight*(pane.getBoundingClientRect().height/pane.offsetHeight)) pane.scrollTop=0;
      }
      if(edge===rows.length-1 && direction==='down'){
        var before=pane.scrollTop, bottom=pane.scrollHeight-pane.clientHeight;
        pane.scrollTop=bottom;
        if(next>=0 && rows[edge].getBoundingClientRect().top<pane.getBoundingClientRect().top+8*(pane.getBoundingClientRect().height/pane.offsetHeight)) pane.scrollTop=before;
      }
    }
    return true;
  }
  function moveDialog(current, direction) {
    if(state.sourceActions||state.continueActions){
      var footer=dialog.querySelector('.dialog-actions');
      if(footer&&footer.contains(current)&&(direction==='left'||direction==='right'))return focusAdjacent(focusables(footer),current,direction)||true;
      var region=dialog.querySelector('.source-action-scroll');
      if(region && region.querySelector('.source-info-group') && (direction==='up'||direction==='down')){
        var step=Math.max(50,region.clientHeight*0.65);
        region.scrollTop+=direction==='down'?step:-step;return true;
      }
      var available=focusables(dialog);
      if(direction==='up'||direction==='down')return focusAdjacent(available,current,direction)||true;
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
    if (moveSettings(current, direction)) return true;
    if (ancestor(current, 'library-switch', content)) return moveLibraryTab(current, direction);
    if (ancestor(current, 'library-toolbar', content)) return moveLibraryToolbar(current, direction);
    if (ancestor(current, 'transfer-management', content)) return moveTransferManagement(current, direction);
    if (ancestor(current, 'media-card', content)) return moveCard(current, direction);
    if (ancestor(current, 'transfer-row', content)) return moveTransferList(current, direction);
    if (ancestor(current, 'torrent-input', content)) return moveTorrentInput(current, direction);
    if (!content.contains(current)) return true;
    var moved = focusNearest(content, current, direction);
    if (!moved && (direction === 'left' || direction === 'up')) focusNav(state.page);
    return moved || true;
  }
  function key(code) {
    if(code!==23&&code!==66)cancelSourceHold();
    if (code === 23 || code === 66 || code === 32) interactionRevision += 1;
    if (player.item && player.key(code)) return true;
    var node = document.activeElement;
    if ((code === 21 || code === 22) && node && node.tagName === 'INPUT' && ['range', 'checkbox'].indexOf(node.type) >= 0) {
      if (node.type === 'range') { node.value = Number(node.value) + (code === 21 ? -1 : 1) * Number(node.step || 1); var change = document.createEvent('Event'); change.initEvent('input', true, true); node.dispatchEvent(change); return true; }
    }
    var directions = { 19: 'up', 20: 'down', 21: 'left', 22: 'right' };
    if(directions[code])sidebarEntry=null;
    if (directions[code]) { var before = state.focused; move(directions[code]); if (before !== state.focused) interactionRevision += 1; return true; }
    if (code === 23 || code === 66) { if(node && node.hasAttribute('data-settings-category')) return moveSettings(node,'right'); if (node && !node.disabled) node.click(); return true; }
    return false;
  }
  function back() {
    sidebarEntry=null;interactionRevision += 1;
    if (state.continueActions) { cancelSourceHold(); continueActionBack(); return true; }
    if (state.sourceActions) { cancelSourceHold(); sourceActionBack(); return true; }
    if (state.dialog) { closeDialog(); return true; }
    if (player.back()) return true;
    if (catalog.back()) return true;
    if(state.page==='library'&&state.homeContinueReturn){var returned=state.homeContinueReturn;navigate(returned.page);content.scrollTop=returned.scroll;focus(returned.focus,content);return true;}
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
  document.addEventListener('keyup',function(event){
    if((event.key==='Enter'||event.keyCode===13)&&sourceHold){event.preventDefault();selectKey(false,false);}
  });
  document.addEventListener('keydown', function (event) {
    if((event.key==='Enter'||event.keyCode===13)&&(sourceHold||cardActionCandidate(document.activeElement))){event.preventDefault();selectKey(true,!!event.repeat);return;}
    if((event.key==='ContextMenu'||(event.shiftKey&&event.key==='F10'))&&cardActionCandidate(document.activeElement)){event.preventDefault();openCardActions(cardActionCandidate(document.activeElement));return;}
    var scope = modalScope();
    if (scope && event.key === 'Tab') {
      var choices = focusables(scope), index = choices.indexOf(document.activeElement);
      var before = state.focused;
      if (choices.length) focusNode(choices[(index + (event.shiftKey ? -1 : 1) + choices.length) % choices.length]);
      if (before !== state.focused) interactionRevision += 1;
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
    if (editing && node && node.id === 'torrent-input' && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      move(event.key === 'ArrowDown' ? 'down' : 'up'); event.preventDefault(); return;
    }
    if (editing && node && node.classList && node.classList.contains('downloader-input') && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      move(event.key === 'ArrowDown' ? 'down' : 'up'); event.preventDefault(); return;
    }
    if (editing && event.key !== 'Escape') return;
    if (event.key === 'Escape' || event.key === 'Backspace') { if (back()) event.preventDefault(); return; }
    var code = { ArrowUp: 19, ArrowDown: 20, ArrowLeft: 21, ArrowRight: 22, Enter: 23, ' ': 32 }[event.key];
    if (code && key(code)) event.preventDefault();
  });
  // Scrolling can emit pointerover beneath a stationary pointer. Only pointer
  // movement should replace a focus target chosen with the remote or a button.
  document.addEventListener(window.PointerEvent ? 'pointermove' : 'mousemove', function (event) { if(desktopHost)return; var node = event.target; while (node && node !== document && !(node.classList && node.classList.contains('focusable'))) node = node.parentNode; if (node && node !== document && node !== focusedNode && visible(node)) { if (state.focused !== node.getAttribute('data-focus')) interactionRevision += 1; focusNode(node); } });
  ['mousedown','touchstart'].forEach(function (name) { document.addEventListener(name, function (event) {
    interactionRevision += 1;
    // Desktop hover is a visual affordance, not navigation. Actual clicks
    // still update the shared focus/return target even in macOS WebKit.
    if(desktopHost){var node=event.target;while(node&&node!==document&&!(node.classList&&node.classList.contains('focusable')))node=node.parentNode;if(node&&node!==document&&node!==focusedNode&&visible(node))focusNode(node);}
  }); });
  if(desktopHost)document.addEventListener('focusin',function(event){
    var node=event.target;
    if(node&&node!==focusedNode&&node.classList&&node.classList.contains('focusable')&&visible(node)){interactionRevision+=1;focusNode(node);}
  });
  document.addEventListener('wheel', function (event) {
    interactionRevision += 1;
    var container = event.target, active = document.activeElement;
    while (container && container !== stage) {
      if (container.classList && scrollRegions.some(function (name) { return container.classList.contains(name); }) && container.scrollHeight > container.clientHeight) break;
      container = container.parentNode;
    }
    if (desktopHost || !container || container === stage || container.classList.contains('settings-pane') || !container.contains(active)) return;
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
  Array.prototype.forEach.call(document.querySelectorAll('[data-page]'), function (node) { node.onclick = function () { navigate(this.getAttribute('data-page'),true); }; });
  function bytes(value) { var n = Number(value) || 0; return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : n >= 1024 ? (n / 1024).toFixed(0) + ' KB' : Math.round(n) + ' B'; }
  function transferState(value) { return { checking: flickText('正在校验'), downloading: flickText('正在加载'), paused: flickText('已暂停'), seeding: flickText('可播放'), error: flickText('加载失败') }[value] || value; }
  var updateProxyChoices=[['https://gh-proxy.com/','gh-proxy.com'],['https://v4.gh-proxy.org/','v4.gh-proxy.org'],['https://gh-proxy.org/','gh-proxy.org'],['https://ghfast.top/','ghfast.top'],['direct',flickText('GitHub 直连')]];
  var updateDownloadInFlight=false, updateDownloadPollInFlight=false, updateDownloadPoll=0;
  window.FlickUpdateCanInstall=function(name){
    var status=state.updateStatus, download=status&&status.download, known=status&&status.known;
    return !!(state.page==='settings'&&state.settingsCategory==='system'&&updateSafe()&&known&&known.asset&&download&&download.state==='ready'&&download.versionCode===known.versionCode&&download.sha256===known.asset.sha256&&name===download.name);
  };
  function copyUpdateAddress(address) {
    if (!address) return;
    if(window.FlickTVApp&&window.FlickTVApp.copyUpdateLink){window.FlickTVApp.copyUpdateLink(address);}
    else if(window.runtime&&window.runtime.ClipboardSetText){window.runtime.ClipboardSetText(address).then(function(){toast(flickText('已复制下载地址'));},function(){toast(flickText('请手动复制下载地址'));});}
    else if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(address).then(function(){toast(flickText('已复制下载地址'));},function(){toast(flickText('请手动复制下载地址'));});}
    else toast(flickText('请手动复制下载地址'));
  }
  function updateProxyReady(){
    if(typeof preferenceStore==='undefined'||!preferenceStore)return true;
    var phase=preferenceStore.status('updateProxy');return phase!=='saving'&&phase!=='error';
  }
  function updateFallbackLinks(status){
    var asset=status&&status.known&&status.known.asset, origin=asset&&asset.download_url;
    if(!origin||origin.indexOf('https://github.com/aston314/flick-tv/releases/download/')!==0)return [];
    var selected=state.preferences&&state.preferences.updateProxy||updateProxyChoices[0][0];
    if(selected==='direct')return [[flickText('GitHub 直连'),origin]];
    var routes=updateProxyChoices.filter(function(row){return row[0]!=='direct';});
    routes=routes.filter(function(row){return row[0]===selected;}).concat(routes.filter(function(row){return row[0]!==selected;}));
    return routes.map(function(row){return [row[1],row[0]+origin];}).concat([[flickText('GitHub 直连'),origin]]);
  }
  function changeUpdateDownload(action){
    if(updateDownloadInFlight||action==='download'&&(updateInFlight||!updateProxyReady()||!updateSafe()))return;
    updateDownloadInFlight=true;updateRevision++;paintUpdateStatus();
    request(updatePath(action,false),'POST',{},function(error,result){
      updateDownloadInFlight=false;
      if(!error&&result)state.updateStatus=result;
      if(error)toast(flickText('更新下载操作未完成，请重试'));
      paintUpdateStatus();
    });
  }
  function pollUpdateDownload(){
    var status=state.updateStatus;
    if(!status||!status.download||!status.download.active||updateDownloadInFlight||updateDownloadPollInFlight||updateInFlight||Date.now()-updateDownloadPoll<2000)return;
    // Status reads must not block an explicit cancel. Ignore an older
    // snapshot when a later download action or check has superseded it.
    var revision=updateRevision;
    updateDownloadPoll=Date.now();updateDownloadPollInFlight=true;
    request(updatePath('status',false),'GET',null,function(error,result){
      updateDownloadPollInFlight=false;
      if(!error&&result&&revision===updateRevision&&!updateDownloadInFlight&&!updateInFlight){state.updateStatus=result;paintUpdateStatus();}
    });
  }
  var updateInFlight=false, updateDueTick=0, updateShownCode=0, updateStarted=false, updateForeground=true, updateRevision=0;
  function updatePath(action,manual){
    var params=window.location.search||'';
    var fixturePlatform=params.indexOf('updatePlatform=desktop')>=0?'macos-arm64':'android';
    return '/api/updates?action='+action+'&platform='+fixturePlatform+(params.indexOf('updateFixture=1')>=0?'&demo=1':'')+(manual?'&manual=1':'');
  }
  function updateBadge(){
    var known=state.updateStatus && state.updateStatus.known;
    Array.prototype.forEach.call(document.querySelectorAll('.update-badge'),function(node){node.hidden=!known;});
  }
  function paintUpdateStatus(){
    updateBadge();
    if(state.page!=='settings')return;
    var version=content.querySelector('[data-current-version]'), message=content.querySelector('[data-update-message]');
    if(!version||!message)return;
    var status=state.updateStatus, known=status&&status.known, notes=content.querySelector('[data-update-notes]'), link=content.querySelector('[data-update-link]'), check=content.querySelector('[data-action="check-update"]');
    version.textContent=status?status.currentVersion+' · '+status.currentCode:flickText('读取中…');
    message.textContent=updateInFlight?flickText('正在检查更新…'): !status?flickText('尚未检查'):!status.supported?flickText('当前预览环境不提供更新检查'):known?flickText('发现新版本 ')+known.versionName+(status.failure?flickText('（本次检查失败，保留上次结果）'):''):status.failure?flickText('暂时无法检查，稍后重试。'):status.attempt?flickText('已是最新版本'):flickText('尚未检查');
    notes.hidden=!known||!known.notes;notes.textContent=known&&known.notes||'';
    link.hidden=!status||!status.supported;
    link.textContent=status&&status.supported?flickText('也可以手动打开官方发行页：')+(known?known.releaseUrl:status.releasePage):'';
    var download=status&&status.download, active=!!(download&&download.active), available=!!(known&&known.asset&&known.asset.download_url), ready=!!(download&&download.state==='ready'&&known&&download.versionCode===known.versionCode&&available&&download.sha256===known.asset.sha256);
    var priorUpdateFocus=document.activeElement;
    var dl=content.querySelector('[data-action="download-update"]'), cancel=content.querySelector('[data-action="cancel-update"]'), install=content.querySelector('[data-action="install-update"]'), detail=content.querySelector('[data-update-download]');
    // Native disabled removes DOM focus in WebView. Keep temporarily busy
    // actions navigable; their click handlers and request gates suppress repeats.
    check.hidden=!!status&&!status.supported; check.setAttribute('aria-disabled',String(active||updateInFlight||!updateProxyReady()));
    dl.hidden=!available||active; dl.setAttribute('aria-disabled',String(updateInFlight||updateDownloadInFlight||!updateProxyReady()));
    dl.textContent=ready?flickText('重新校验下载包'):flickText('下载更新');
    cancel.hidden=!active; cancel.setAttribute('aria-disabled',String(updateDownloadInFlight));
    install.hidden=!(ready&&status.platform==='android'&&window.FlickTVApp&&window.FlickTVApp.installUpdate);
    var copy=content.querySelector('[data-action="copy-update"]'); copy.hidden=!status||!status.supported;
    check.setAttribute('aria-busy',String(updateInFlight));
    detail.hidden=!download||!download.state;
    detail.textContent=active?flickText('正在下载 ')+Math.min(100,Math.floor(100*(download.downloaded||0)/(download.size||1)))+flickText('%（可以取消）'):ready?(status.platform==='android'?flickText('下载和 SHA256 校验完成，选择安装更新将核对 APK 签名并打开系统确认。'):flickText('下载已校验并保存至：')+download.path+flickText('。请退出 Flick，手动解压替换程序。')):download&&download.state==='failed'?flickText('下载或校验失败，仍保留更新信息。可重试或复制资产链接。'):download&&download.state==='canceled'?flickText('下载已取消。'):'';
    var routes=updateFallbackLinks(status), fallback=content.querySelector('[data-update-asset-links]');
    fallback.hidden=!routes.length;
    var routeKey=JSON.stringify(routes);
    if(fallback.getAttribute('data-route-key')!==routeKey){
      fallback.setAttribute('data-route-key',routeKey);
      fallback.innerHTML=flickText('<p class="settings-help">手动下载地址（下载后请自行验证 SHA256：')+escape(available?known.asset.sha256:'')+'）</p><div class="downloader-actions">'+routes.map(function(row,i){return button('settings-asset-'+i,flickText('复制 ')+escape(row[0]),'copy-asset');}).join('')+'</div>';
      Array.prototype.forEach.call(fallback.querySelectorAll('[data-action="copy-asset"]'),function(node,i){node.onclick=function(){copyUpdateAddress(routes[i][1]);};});
    }
    if((priorUpdateFocus===dl&&dl.hidden)||(priorUpdateFocus===cancel&&cancel.hidden)||(priorUpdateFocus===install&&install.hidden)||(priorUpdateFocus===check&&check.hidden)||(priorUpdateFocus===copy&&copy.hidden)){
      if(!install.hidden)focusNode(install);else if(!dl.hidden)focusNode(dl);else if(!cancel.hidden)focusNode(cancel);else if(!check.hidden)focusNode(check);else focus('settings-category-system',content);
    }
  }
  function updateSafe(){
    var active=document.activeElement;
    return updateStarted&&updateForeground&&!document.hidden&&!player.item&&!state.busy&&!modalScope()&&!(active&&(active.tagName==='INPUT'||active.tagName==='TEXTAREA'||active.tagName==='SELECT'));
  }
  function maybeUpdateReminder(){
    var status=state.updateStatus, known=status&&status.known;
    var seconds=Math.floor(Date.now()/1000);
    if(!known||updateInFlight||status.busy||status.download&&status.download.active||status.failure||!status.attempt||seconds<status.attempt||seconds-status.attempt>=3600||!updateSafe()||known.versionCode<=Math.max(status.notified||0,updateShownCode))return;
    updateShownCode=known.versionCode;
    state.dialogReturnFocus=state.focused;state.dialog=true;dialog.hidden=false;
    dialog.innerHTML=flickText('<section class="dialog-card update-dialog" role="dialog" aria-modal="true"><h2>发现新版本 ')+escape(known.versionName)+flickText('</h2><p class="settings-help">可在设置 · 系统与更新中查看发行信息，手动更新。</p><div class="dialog-actions">')+button('update-later',flickText('稍后'),'update-later')+button('update-settings',flickText('查看更新'),'update-settings')+'</div></section>';
    dialog.querySelector('[data-action="update-later"]').onclick=closeDialog;
    dialog.querySelector('[data-action="update-settings"]').onclick=function(){closeDialog();navigate('settings');selectSettingsCategory('system');focus('settings-category-system',content);};
    focus('update-later',dialog);
    markUpdateSeen(known.versionCode);
  }
  function markUpdateSeen(code){
    var revision=updateRevision;
    request(updatePath('seen',false),'POST',{versionCode:code},function(error,result){
      if(!error&&result&&revision===updateRevision&&!updateInFlight&&!updateDownloadInFlight){state.updateStatus=result;paintUpdateStatus();}
    });
  }
  function checkUpdates(manual){
    if(updateInFlight||updateDownloadInFlight||!updateProxyReady()||state.updateStatus&&state.updateStatus.download&&state.updateStatus.download.active||(!manual&&!updateSafe()))return;
    updateInFlight=true; updateRevision++; paintUpdateStatus();
    request(updatePath('check',manual),'POST',{},function(error,result){
      updateInFlight=false;
      if(!error&&result)state.updateStatus=result;
      if(error&&state.updateStatus)state.updateStatus.failure=true;
      paintUpdateStatus();
      if(manual&&error)toast(flickText('暂时无法检查更新，请重试'));
      if(manual&&!error&&result&&result.known){
        updateShownCode=result.known.versionCode;
        markUpdateSeen(updateShownCode);
      }
      if(!manual)window.setTimeout(maybeUpdateReminder,500);
    });
  }
  function updateTick(){
    if(!updateStarted||!updateForeground||document.hidden)return;
    pollUpdateDownload();
    if(!updateSafe()||state.updateStatus&&state.updateStatus.download&&state.updateStatus.download.active)return;
    var now=Date.now();
    if(now<updateDueTick||now-updateDueTick>=60000){
      updateDueTick=now;
      var status=state.updateStatus, seconds=Math.floor(now/1000);
      if(!status||status.supported&&(!status.attempt||seconds<status.attempt||seconds-status.attempt>=3600)){checkUpdates(false);return;}
    }
    maybeUpdateReminder();
  }
  window.FlickUpdateForeground=function(active){updateForeground=!!active;if(active){updateDueTick=0;updateTick();}};
  document.addEventListener('visibilitychange',function(){if(!document.hidden){updateDueTick=0;updateTick();}});
  window.addEventListener('focus',function(){updateDueTick=0;updateTick();});
  function start() {
    fit(); historyJournal.load();
    libraryRequestRevision++;
    window.FlickStartup.readInitial(request, function (error, snapshot) {
      if (error) { window.FlickStartup.fail(error); return; }
      var settings = snapshot.settings;
      state.preferences = settings.preferences;
      if(window.FlickI18n && state.preferences.uiLanguage && window.FlickI18n.sync(state.preferences.uiLanguage))return;
      state.onlineProviders = settings.onlineProviders || [];
      state.downloaders = settings.downloaderProfiles || {};
      preferenceStore.load(state.preferences);
      applySidebarMode(state.preferences.sidebarMode);
      state.capabilities = snapshot.capabilities;
      applyLibrarySnapshot(snapshot.library);
      document.getElementById('app').hidden = false;
      if(window.FlickI18n&&window.FlickI18n.takeReturn()){state.page='settings';renderPage();focusSettingChoice('setting-language');}else{renderPage();focus('nav-movies');}
      refreshTransfers(); historyJournal.drain();
      (window.requestAnimationFrame || window.setTimeout)(function () { window.FlickStartup.ready(); if (historyJournal.storageError) toast(flickText('播放进度待保存记录无法持久保存，请勿立即退出')); else if(window.FlickTVApp&&!state.capabilities.fixture&&!state.capabilities.torrentSidecar) toast(flickText('种子服务暂未就绪，在线功能可用；可重启应用后重试')); updateStarted=true; updateTick(); browsing.load(); });
    });
  }
  window.addEventListener('resize', fit); window.addEventListener('pageshow', fit);
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) historyJournal.defer(); else {historyJournal.drain();scheduleLibraryArtwork();}
    transferPoll.tick(transferPollingNeeded());
  });
  window.setInterval(function () { updateTick(); transferPoll.tick(transferPollingNeeded()); if (!document.hidden && updateForeground) historyJournal.tick(); }, 3000);
  start();
}());

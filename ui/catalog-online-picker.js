/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
/* Load one selected website and playback line. Keep optional title choices separate. ES5. */
(function () {
  'use strict';
  var Catalog = window.FlickCatalog, proto = Catalog.prototype;
  var Selection = window.FlickSelection || (typeof require === 'function' ? require('./selection-mark.js') : null);
  var Loading = window.FlickLoading || (typeof require === 'function' ? require('./loading.js') : null);
  var RequestPolicy = window.FlickOnlineRequestPolicy || (typeof require === 'function' ? require('./online-request-policy.js') : null);
  var cancel = proto.cancelOnline, back = proto.back;
  function icon(name) {
    var paths = {
      choose:'<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="9" cy="18" r="2"/>',
      site:'<rect x="3" y="5" width="18" height="15" rx="3"/><path d="M3 10h18m-11 0v10M7 3v4m10-4v4"/>',
      line:'<circle cx="5" cy="6" r="2"/><circle cx="19" cy="18" r="2"/><path d="M7 6h8a4 4 0 0 1 0 8H9a4 4 0 0 0 0 8h4"/>',
      refresh:'<path d="M20 7v5h-5M20 12a8 8 0 1 1-2.35-5.65L20 9"/>',
      play:'<circle cx="12" cy="12" r="10"/><path d="m10 7 7 5-7 5z"/>'
    };
    return '<span class="source-filter-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">'+paths[name]+'</g></svg></span>';
  }
  function content(c, name, text) { return '<span class="button-content">'+icon(name)+'<span>'+c.e(text)+'</span></span>'; }
  function valid(c, r) { return c.onlinePicker === r && c.active && c.sourceOpen && c.detail === r.detail && c.onlineGeneration === r.generation; }
  function primary(c, r) { return r.saving ? 'regional-provider' : r.status === 'empty' ? 'regional-switch-provider' : r.items.length ? 'regional-play' : r.error ? 'regional-retry' : r.status === 'choices' ? 'regional-pick' : 'regional-provider'; }
  function untouched(c, wait) {
    return wait && (c.options.focusInteractionVersion ? wait.input === c.options.focusInteractionVersion() : wait.focus === c.options.currentFocus());
  }
  function beginWaiting(c, r) {
    r.resultFocusWait={input:c.options.focusInteractionVersion ? c.options.focusInteractionVersion() : null,focus:c.options.currentFocus()};
    return r.resultFocusWait;
  }
  function restore(c, id) {
    if(c.sourceSuspended)return;
    var wait=c.onlinePicker && c.onlinePicker.resultFocusWait,follow=untouched(c,wait);
    if(c.options.focus(id)!==false && follow)wait.focus=id;
  }
  function waiting(c, r, wait) {
    return valid(c,r) && !c.sourceSuspended && !r.menu && !r.saving && r.resultFocusWait===wait && untouched(c,wait);
  }
  function finishWaiting(c, r, wait, target, eligible) {
    if(r.resultFocusWait!==wait)return;
    r.resultFocusWait=null;
    if(eligible && target && valid(c,r) && !c.sourceSuspended)restore(c,target);
  }
  function returnFromChoice(c, target) {
    var current=c.options.currentFocus();
    // A confirmed choice removes the menu. Repair focus there, while leaving
    // a user who already moved to a persistent toolbar/header control alone.
    if(!current || /^regional-option-\d+$/.test(current) || current==='regional-menu-close')restore(c,target);
  }
  function clearLookupTimers(r) {
    ['slowTimer','lookupTimer'].forEach(function(name){if(r[name]){(window.clearTimeout||clearTimeout)(r[name]);r[name]=null;}});
  }
  function providerChoices(r) {
    var automatic=r.providers.filter(function(site){return site.id===r.defaultProvider;})[0];
    return [{id:'',name:flickText('默认（自动）'),description:automatic?flickText('当前：')+automatic.name:''}].concat(r.providers);
  }
  proto.loadOnlineProviders = function () {
    var c = this, r = this.onlinePicker = {detail:this.detail,generation:this.onlineGeneration,defaultGroup:this.detail.regionalOnlineSources === true ? 'regional' : 'online',selectionMode:'auto',providers:[],items:[],choices:[],lines:[],status:'loading',menu:'',provider:null,revision:0,progress:null,progressRevision:0,progressLoaded:false};
    r.group=r.defaultGroup;
    this.sourceLayer.querySelector('.catalog-sources').innerHTML =
      '<div class="regional-toolbar">'+this.button('regional-title',content(this,'choose',flickText('选片')),'aria-haspopup="listbox"')+
      this.button('regional-provider',content(this,'site',flickText('视频源')),'aria-haspopup="listbox"')+
      this.button('regional-line',content(this,'line',flickText('线路')),'aria-haspopup="listbox" hidden')+
      this.button('source-refresh',content(this,'refresh',flickText('重新获取')))+'</div>'+
      '<p class="regional-status" role="status" aria-live="polite"></p><div class="regional-choice" hidden></div><div class="regional-result"></div>';
    this.sourceLayer.querySelector('.online-source-dialog').classList.add('regional-source-dialog');
    ['title','provider','line'].forEach(function (name) {
      c.sourceLayer.querySelector('[data-focus="regional-'+name+'"]').onclick = function () { c.openOnlineChoice(name === 'title' ? 'candidate' : name); };
    });
    this.sourceLayer.querySelector('[data-focus="source-refresh"]').onclick = function () { c.refreshOnline(); };
    this.renderOnlinePicker(); restore(this,'regional-provider');
    var focusWait=beginWaiting(this,r);
    var identity=this.onlineIdentity,path='/api/player/online/providers?group=all&preferredGroup='+r.defaultGroup+'&kind='+encodeURIComponent(identity.kind)+'&tmdbId='+encodeURIComponent(identity.tmdbId);
    if(identity.kind==='tv')path+='&season='+encodeURIComponent(identity.season);
    this.onlineRequest = this.options.request(path,'GET',null,function (error,result) {
      if (!valid(c,r)) return;
      c.onlineRequest = null;
      r.providers = !error && result && Array.isArray(result.providers) ? result.providers.filter(function (site) { return /^[a-z0-9-]{1,32}$/.test(site.id); }) : [];
      if (!r.providers.length) { r.status='error';r.error=error?RequestPolicy.message(error,flickText('视频源暂时无法加载，请重试')):flickText('视频源暂时无法加载，请重试');c.renderOnlinePicker();finishWaiting(c,r,focusWait);return; }
      var selected = r.providers.filter(function (site) { return site.id === result.selectedProvider; })[0] || r.providers[0];
      r.defaultProvider=result.defaultProvider || selected.id;
      r.selectionMode=result.selectionMode==='manual'?'manual':'auto';
      c.activateOnlineProvider(selected,result.route);
    });
  };
  proto.refreshOnlineProgress = function () {
    var c=this,r=this.onlinePicker,identity=this.onlineIdentity;
    if(!r||!identity||!valid(c,r))return;
    if(r.progressRequest&&r.progressRequest.abort)r.progressRequest.abort();
    var revision=++r.progressRevision,path='/api/catalog/online-progress?kind='+encodeURIComponent(identity.kind)+'&tmdbId='+encodeURIComponent(identity.tmdbId);
    if(identity.kind==='tv')path+='&season='+encodeURIComponent(identity.season)+'&episode='+encodeURIComponent(identity.episode);
    r.progressRequest=this.options.request(path,'GET',null,function(error,result){
      if(!valid(c,r)||r.progressRevision!==revision)return;
      r.progressRequest=null;
      if(error){r.progressError=true;c.renderOnlinePicker();return;}
      r.progress=result&&result.item||null;r.progressError=false;c.renderOnlinePicker();
    });
  };
  proto.activateOnlineProvider = function (site, route) {
    var r = this.onlinePicker;
    if (!r) return;
    if (r.request && r.request.abort) r.request.abort();
    if(r.retryTimer){(window.clearTimeout||clearTimeout)(r.retryTimer);r.retryTimer=null;}
    r.request=null;r.provider=site;r.group=site.group || r.defaultGroup;r.menu='';r.choices=[];r.lines=[];r.candidateId='';r.lineId='';r.expectedLineName='';r.autoRetryCount=0;
    this.resolvePickerSource(route&&route.candidateId,route&&route.lineId,route&&route.lineName);
  };
  proto.resolvePickerSource = function (candidateId, lineId, lineName, options) {
    var c=this,r=this.onlinePicker;
    if (!r || !r.provider) return;
    options=options || {};
    if(!options.retry && !r.resultFocusWait)beginWaiting(this,r);
    var focusWait=r.resultFocusWait;
    clearLookupTimers(r);
    if(!options.retry){r.lookupStartedAt=Date.now();r.autoRetryCount=0;r.slow=false;}
    var budget=options.retry?RequestPolicy.remaining(r.group,r.lookupStartedAt,Date.now()):RequestPolicy.budget(r.group);
    if(budget<100){r.status='error';r.error=flickText('取源等待已达上限，请重试或切换视频源');this.renderOnlinePicker();finishWaiting(c,r,focusWait);return;}
    if (r.request && r.request.abort) r.request.abort();
    if ((candidateId != null && candidateId !== r.candidateId) || (lineId != null && lineId !== '' && lineId !== r.lineId)) r.autoRetryCount=0;
    var revision=++r.revision,body={provider:r.provider.id};
    body.budgetMs=budget;
    if(options.fresh)body.refresh=true;
    Object.keys(this.onlineIdentity).forEach(function (key) { body[key]=c.onlineIdentity[key]; });
    if (candidateId) body.vodId=candidateId;
    if (lineId != null && lineId !== '') body.lineId=lineId;
    if(lineName===undefined)lineName=lineId && lineId===r.lineId?r.expectedLineName:'';
    if(lineName)body.lineName=lineName;
    if (candidateId !== r.candidateId) r.lines=[];
    r.candidateId=candidateId || '';r.lineId=lineId || '';r.expectedLineName=lineName || '';
    r.lastBody=body;r.status='loading';r.error='';r.items=[];r.menu='';this.renderOnlinePicker();
    r.slowTimer=(window.setTimeout||setTimeout)(function(){
      r.slowTimer=null;if(!valid(c,r)||revision!==r.revision)return;r.slow=true;c.renderOnlinePicker();
    },Math.max(0,RequestPolicy.slowAfter-(Date.now()-r.lookupStartedAt)));
    r.lookupTimer=(window.setTimeout||setTimeout)(function(){
      r.lookupTimer=null;if(!valid(c,r)||revision!==r.revision)return;
      if(r.request&&r.request.abort)r.request.abort();r.request=null;r.revision++;clearLookupTimers(r);
      r.status='error';r.error=flickText('取源等待已达上限，请重试或切换视频源');c.renderOnlinePicker();
      finishWaiting(c,r,focusWait);
    },budget+500);
    r.request=this.options.request('/api/player/online','POST',body,function (error,result) {
      if (!valid(c,r) || revision !== r.revision) return;
      clearLookupTimers(r);
      r.request=null;
      if (error) {
        var upstreamName={hexa:'Hexa',vidrock:'Vidrock',cinejoy:'Cinejoy'}[r.provider.id];
        if (upstreamName && RequestPolicy.retry(error,r.autoRetryCount,Date.now()-r.lookupStartedAt,r.group)) {
          r.autoRetryCount=1;r.status='retrying';r.retryProviderName=r.provider.name || upstreamName;r.error='';c.renderOnlinePicker();
          r.retryTimer=(window.setTimeout||setTimeout)(function(){
            r.retryTimer=null;
            if(valid(c,r)&&r.status==='retrying')c.resolvePickerSource(r.candidateId,r.lineId,r.expectedLineName,{retry:true});
          },300);
          return;
        }
        r.status=error.code==='no_resource'?'empty':'error';r.error=RequestPolicy.message(error);c.renderOnlinePicker();finishWaiting(c,r,focusWait);return;
      }
      var focusResult=waiting(c,r,focusWait);
      var items=result && Array.isArray(result.items) ? result.items : [];
      var choices=(result && result.candidates || items).filter(function (item) { return !!item.candidateId; });
      if (choices.length) r.choices=choices;
      r.items=items.filter(function (item) { return !!item.source; });
      r.lines=result && result.lines || [];
      r.candidateId=result && result.candidateId || candidateId || '';
      r.lineId=result && result.lineId || lineId || '';
      r.expectedLineName=r.items[0] && r.items[0].lineName || lineName || '';
      r.status=r.items.length?'ready':r.choices.length?'choices':'error';
      r.autoRetryCount=0;
      if (r.status==='error') r.error=flickText('当前视频源暂无可播放内容，可以切换视频源');
      if (r.status==='choices' && !r.menu) { r.menu='candidate';r.menuReturn='regional-title'; }
      c.renderOnlinePicker();
      finishWaiting(c,r,focusWait,r.status==='ready'?'regional-play':r.status==='choices' && r.menu==='candidate'?'regional-option-0':'',focusResult);
      if(r.items.length&&!r.progressLoaded){r.progressLoaded=true;c.refreshOnlineProgress();}
    });
  };
  proto.refreshOnline = function () {
    var r=this.onlinePicker;
    if (!r) return this.loadOnlineProviders();
    if (r.request || r.saving || this.onlineRequest) return;
    if (!r.provider) { this.loadOnlineProviders();return; }
    if(r.retryTimer){(window.clearTimeout||clearTimeout)(r.retryTimer);r.retryTimer=null;}
    r.autoRetryCount=0;
    beginWaiting(this,r);
    this.resolvePickerSource(r.candidateId,r.lineId,r.expectedLineName,{fresh:true});
  };
  proto.openOnlineChoice = function (kind) {
    var r=this.onlinePicker;
    if (!r || r.saving) return;
    if (kind==='provider' && !r.providers.length) return;
    if (kind==='candidate' && !r.choices.length) {
      if(r.candidateId && !r.request){this.resetOnlineRoute();return;}
      if(this.options.toast)this.options.toast(r.status==='loading'?flickText('正在查找片名，请稍候'):flickText('当前没有可选择的片名'));return;
    }
    if (kind==='line' && r.lines.length<2) return;
    r.menuReturn=kind==='candidate'?'regional-title':kind==='provider'?'regional-provider':'regional-line';
    r.menu=kind;this.renderOnlinePicker();
    var selected=this.sourceLayer.querySelector('.regional-choice [aria-selected="true"]') || this.sourceLayer.querySelector('[data-focus="regional-option-0"]');
    if(selected) restore(this,selected.getAttribute('data-focus'));
  };
  proto.closeOnlineChoice = function () {
    var r=this.onlinePicker;
    if(!r || !r.menu) return false;
    r.menu='';this.renderOnlinePicker();restore(this,r.menuReturn || 'regional-provider');return true;
  };
  proto.chooseOnlineOption = function (index) {
    var c=this,r=this.onlinePicker;
    if(!r || r.saving) return;
    var choice=(r.menu==='provider'?providerChoices(r):r.menu==='line'?r.lines:r.choices)[index];
    if(!choice) return;
    var kind=r.menu,target=r.menuReturn || 'regional-provider';
    if(kind==='provider') {
      if(!choice.id && r.selectionMode==='auto' || choice.id && r.provider && choice.id===r.provider.id && r.selectionMode==='manual'){this.closeOnlineChoice();return;}
      r.savingIndex=index;
      beginWaiting(this,r);
      this.saveOnlineSelection(choice.id,null,function(result){
        var selected=r.providers.filter(function(site){return site.id===result.selectedProvider;})[0];
        returnFromChoice(c,'regional-provider');c.activateOnlineProvider(selected,result.route);
      });
    } else {
      if(kind==='line' && choice.id===r.lineId || kind==='candidate' && choice.candidateId===r.candidateId){this.closeOnlineChoice();return;}
      var route={candidateId:kind==='candidate'?choice.candidateId:r.candidateId,lineId:kind==='line'?choice.id:'',lineName:kind==='line'?choice.name:''};
      r.savingIndex=index;
      beginWaiting(this,r);
      this.saveOnlineSelection(r.provider.id,route,function(){returnFromChoice(c,target);c.resolvePickerSource(route.candidateId,route.lineId,route.lineName);});
    }
  };
  proto.saveOnlineSelection = function (provider, route, done) {
    var c=this,r=this.onlinePicker,identity=this.onlineIdentity;
    if(!r || r.saving)return;
    if(r.retryTimer){
      (window.clearTimeout||clearTimeout)(r.retryTimer);r.retryTimer=null;
      r.status='error';r.error=flickText('连接暂时失败，请重试或切换视频源');
    }
    var body={scope:'choice',provider:provider,kind:identity.kind,tmdbId:identity.tmdbId,preferredGroup:r.defaultGroup};
    if(identity.kind==='tv')body.season=identity.season;
    if(route)body.route=route;
    r.saving={};this.renderOnlinePicker();
    r.saving=this.options.request('/api/player/online/preference','PUT',body,function(error,result){
      if(!valid(c,r))return;
      r.saving=null;r.savingIndex=null;
      if(!error && (!result || !r.providers.some(function(site){return site.id===result.selectedProvider;})))error=new Error(flickText('视频源选择未能确认，请重试'));
      if(error){r.resultFocusWait=null;c.renderOnlinePicker();if(c.options.toast)c.options.toast(flickText(error.message) || flickText('视频源未能保存，请重试'));return;}
      r.selectionMode=result.selectionMode==='manual'?'manual':'auto';
      r.defaultProvider=result.defaultProvider || r.defaultProvider;
      done(result);
    });
  };
  proto.resetOnlineRoute = function () {
    var c=this,r=this.onlinePicker;
    if(!r || r.saving || r.request)return;
    beginWaiting(this,r);
    this.saveOnlineSelection(r.provider.id,{},function(){c.resolvePickerSource('','','',{fresh:true});});
  };
  proto.renderOnlinePicker = function () {
    var c=this,r=this.onlinePicker;
    if(!r)return;
    var scope=this.sourceLayer,current=this.options.currentFocus(),choicePanel=scope.querySelector('.regional-choice'),result=scope.querySelector('.regional-result');
    var hadResultFocus=!!result.querySelector('[data-focus="'+current+'"]'),hadChoiceFocus=!!choicePanel.querySelector('[data-focus="'+current+'"]');
    var source=scope.querySelector('[data-focus="regional-provider"]'),line=scope.querySelector('[data-focus="regional-line"]');
    scope.querySelector('[data-focus="regional-title"]').hidden=r.group!=='regional' && !r.choices.length;
    source.innerHTML=content(this,'site',flickText('视频源')+(r.provider?' '+(r.selectionMode==='auto'?flickText('默认 · '):'')+r.provider.name:''));
    line.hidden=r.lines.length<2;
    var selectedLine=r.lines.filter(function(v){return v.id===r.lineId;})[0];
    line.innerHTML=content(this,'line',flickText('线路')+(selectedLine?' '+selectedLine.name:''));
    var status=scope.querySelector('.regional-status');
    // The centered error panel already carries the failure and retry action.
    // Keep the status row only for non-error guidance such as ambiguous matches.
    status.textContent=r.status==='choices'?flickText('找到多个匹配结果，请选择片名 / 版本'):'';
    status.hidden=!status.textContent;
    ['candidate','provider','line'].forEach(function(kind){scope.querySelector('[data-focus="regional-'+(kind==='candidate'?'title':kind)+'"]').setAttribute('aria-expanded',String(r.menu===kind));});
    choicePanel.hidden=!r.menu;result.hidden=!!r.menu;
    if(r.menu){
      var kind=r.menu,rows=kind==='provider'?providerChoices(r):kind==='line'?r.lines:r.choices;
      choicePanel.innerHTML='<header><h3>'+({provider:flickText('选择视频源'),line:flickText('选择线路'),candidate:flickText('选择片名 / 版本')}[kind])+'</h3>'+this.button('regional-menu-close',flickText('收起'))+'</header><div class="regional-options" role="listbox">'+rows.map(function(row,index){
        var selected=kind==='provider'?r.selectionMode==='auto'?!row.id:r.provider&&row.id===r.provider.id:kind==='line'?row.id===r.lineId:row.candidateId===r.candidateId;
        var busy=!!r.saving && r.savingIndex===index;
        return '<button type="button" class="regional-option focusable" data-focus="regional-option-'+index+'" data-regional-index="'+index+'" role="option" aria-busy="'+busy+'" aria-selected="'+!!selected+'"><span><strong>'+c.e(row.name)+'</strong>'+(row.description?'<span>'+c.e(row.description)+'</span>':'')+'</span><span class="regional-check" aria-hidden="true">'+(busy?Loading.ring():Selection.mark(selected))+'</span></button>';
      }).join('')+'</div>';
      choicePanel.querySelector('[data-focus="regional-menu-close"]').onclick=function(){c.closeOnlineChoice();};
      Array.prototype.forEach.call(choicePanel.querySelectorAll('[data-regional-index]'),function(node){node.onclick=function(){c.chooseOnlineOption(Number(this.getAttribute('data-regional-index')));};});
    } else choicePanel.innerHTML='';
    if(r.saving && !r.menu) result.innerHTML=flickText('<div class="regional-message"><span class="loading-spinner" aria-hidden="true"></span><p>正在保存视频源选择…</p></div>');
    else if(r.status==='loading'||r.status==='retrying') result.innerHTML='<div class="regional-message"><span class="loading-spinner" aria-hidden="true"></span><p>'+(r.slow?flickText('此来源响应较慢，可切换视频源'):r.status==='retrying'?this.e(r.retryProviderName || r.provider.name)+flickText(' 连接暂时失败，正在自动重试…'):flickText('正在查找播放内容…'))+'</p></div>';
    else if(r.status==='empty') result.innerHTML=flickText('<div class="regional-message"><strong>当前视频源暂无对应资源</strong>')+this.button('regional-switch-provider',content(this,'site',flickText('切换视频源')))+'</div>';
    else if(r.status==='error') result.innerHTML=flickText('<div class="regional-message"><strong>暂时无法获取</strong><p>')+this.e(r.error)+'</p><div class="regional-recovery-actions">'+this.button('regional-retry',content(this,'refresh',flickText('重试')))+((r.candidateId||r.lineId)?this.button('regional-reset',flickText('重新选片／线路')):'')+'</div></div>';
    else if(r.status==='choices') result.innerHTML=flickText('<div class="regional-message"><p>请选择匹配的片名或版本</p>')+this.button('regional-pick',content(this,'choose',flickText('选片')))+'</div>';
    else {
      var item=r.items[0],language=item.lang_bcp47&&window.FlickTrackLabels?window.FlickTrackLabels.displayName(item,document.documentElement.lang):item.language;
      var quality=item.quality||'';
      var progress=r.progress&&Number(r.progress.duration)>0&&(Number(r.progress.position)>0||r.progress.completed)?r.progress:null;
      var percent=progress?Math.max(0,Math.min(100,Math.round(Number(progress.progress)*100))):0;
      var progressMarkup=progress?'<span class="regional-play-progress"><span>'+this.e(progress.completed?flickText('已看完 · 100%'):flickText('已观看 ')+percent+flickText('% · 继续上次进度'))+'</span><span class="regional-play-track"><span style="width:'+percent+'%"></span></span></span>':'';
      var mediaMeta=[quality,language].filter(Boolean).join(' · ');
      result.innerHTML='<button type="button" class="regional-play focusable'+(progress?' has-progress':'')+'" data-focus="regional-play"><span class="regional-play-icon">'+icon('play')+'</span><span><strong>'+this.e(this.detail.title)+(this.onlineIdentity.episode?flickText(' · 第 ')+this.onlineIdentity.episode+flickText(' 集'):'')+'</strong>'+(mediaMeta?'<span class="regional-play-quality">'+this.e(mediaMeta)+'</span>':'')+progressMarkup+'</span><span class="regional-play-label">'+(progress&&!progress.completed?flickText('继续播放'):progress&&progress.completed?flickText('重新播放'):flickText('播放'))+'</span></button>';
    }
    var retry=result.querySelector('[data-focus="regional-retry"]'),reset=result.querySelector('[data-focus="regional-reset"]'),switchProvider=result.querySelector('[data-focus="regional-switch-provider"]'),pick=result.querySelector('[data-focus="regional-pick"]'),play=result.querySelector('[data-focus="regional-play"]');
    if(retry)retry.onclick=function(){c.refreshOnline();};
    if(switchProvider)switchProvider.onclick=function(){c.openOnlineChoice('provider');};
    if(reset)reset.onclick=function(){c.resetOnlineRoute();};
    if(pick)pick.onclick=function(){c.openOnlineChoice('candidate');};
    if(play)play.onclick=function(){
      if(!valid(c,r)||c.sourceSuspended)return;
      var item=r.items[0],identity=c.onlineIdentity;
      c.onlineSelectionFocus='regional-play';
      var progress=r.progress&&Number(r.progress.duration)>0&&(Number(r.progress.position)>0||r.progress.completed)?r.progress:null;
      c.options.playOnline({id:'online-'+identity.kind+'-'+identity.tmdbId+(identity.episode!=null?'-s'+identity.season+'-e'+identity.episode:''),title:c.detail.title,source:item.source,headers:item.headers,format:item.format,hdr:!!item.hdr,player:item.player,meta:r.provider.name+' · '+(item.lineName||item.name),posterUrl:c.detail.posterUrl,backdropThumbnailUrl:c.detail.backdropThumbnailUrl,position:progress?Number(progress.position):0,duration:progress?Number(progress.duration):0,completed:!!(progress&&progress.completed),subtitleContext:c.onlineContext,onlinePlayback:{providerId:r.provider.id,providerName:r.provider.name,providerGroup:r.group,candidateSeason:identity.kind==='tv'?Number(identity.season):null,candidateId:r.candidateId||item.candidateId||'',lineId:r.lineId||item.lineId||'',lineName:item.lineName||item.name||'',languageCode:item.lang_bcp47||'',language:item.language||'',seasons:(c.detail.seasons||[]).map(function(season){return{season_number:Number(season.season_number)||0,name:season.name||'',episode_count:Number(season.episode_count)||0};})}});
    };
    if(hadResultFocus)restore(this,primary(this,r));
    else if(hadChoiceFocus){if(!this.options.focus(current))restore(this,r.menu?'regional-menu-close':r.menuReturn);}
  };
  proto.moveOnline = function (current,direction) {
    var r=this.onlinePicker;
    if(!r)return false;
    var id=current.getAttribute('data-focus'),scope=this.sourceLayer;
    var toolbar=Array.prototype.filter.call(scope.querySelectorAll('.regional-toolbar .focusable'),function(n){return !n.hidden;}),index=toolbar.indexOf(current);
    if(r.menu && /^(regional-option-\d+|regional-menu-close)$/.test(id)){
      var options=scope.querySelectorAll('.regional-option'),option=/regional-option-(\d+)/.exec(id),n=option?Number(option[1]):-1;
      if(direction==='up') restore(this,n>=2?'regional-option-'+(n-2):'regional-menu-close');
      else if(direction==='down')restore(this,n<0?'regional-option-0':n+2<options.length?'regional-option-'+(n+2):id);
      else if(direction==='left' && n%2===1)restore(this,'regional-option-'+(n-1));
      else if(direction==='right' && n>=0 && n%2===0 && n+1<options.length)restore(this,'regional-option-'+(n+1));
      return true;
    }
    if(index>=0){
      if(direction==='left'||direction==='right'){var next=index+(direction==='left'?-1:1);if(toolbar[next])restore(this,toolbar[next].getAttribute('data-focus'));}
      else if(direction==='up')restore(this,'catalog-source-close');
      else if(direction==='down')restore(this,r.menu?'regional-option-0':primary(this,r));
      return true;
    }
    var header=Array.prototype.slice.call(scope.querySelectorAll('.source-header-actions .focusable')),headerIndex=header.indexOf(current);
    if(headerIndex>=0){
      if(direction==='down')restore(this,'regional-provider');
      else if(direction==='left'||direction==='right'){var adjacent=header[headerIndex+(direction==='left'?-1:1)];if(adjacent)restore(this,adjacent.getAttribute('data-focus'));}
      return true;
    }
    if(id==='regional-retry' && direction==='right' && scope.querySelector('[data-focus="regional-reset"]')){restore(this,'regional-reset');return true;}
    if(id==='regional-reset' && direction==='left'){restore(this,'regional-retry');return true;}
    if(direction==='up')restore(this,'regional-provider');
    return true;
  };
  proto.back = function () {
    if(this.sourceOpen && this.onlinePicker && this.closeOnlineChoice())return true;
    return back.call(this);
  };
  proto.cancelOnline = function () {
    var r=this.onlinePicker;
    this.onlinePicker=null;
    if(r){clearLookupTimers(r);if(r.retryTimer)(window.clearTimeout||clearTimeout)(r.retryTimer);if(r.request&&r.request.abort)r.request.abort();if(r.saving&&r.saving.abort)r.saving.abort();if(r.progressRequest&&r.progressRequest.abort)r.progressRequest.abort();}
    return cancel.call(this);
  };
})();

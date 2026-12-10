const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout(fn,ms){const t=setTimeout(fn,ms);t.unref();return t;},clearTimeout};require('./catalog.js');require('./catalog-online-picker.js');
const Catalog=window.FlickCatalog;
const sites=[{id:'ffzy',name:'非凡'},{id:'maoyan',name:'佚名'},{id:'yzzy',name:'优质'},{id:'lzi',name:'量子'},{id:'rycj',name:'如意'}];
function harness(english=false){
 const requests=[],focus=[],nodes={},layer={querySelector(s){return nodes[s]||(nodes[s]={innerHTML:'',classList:{add(){}}});}};
 let interaction=0;
 const c=Object.create(Catalog.prototype);Object.assign(c,{active:true,sourceOpen:true,sourceMode:'online',onlineGeneration:1,detail:{regionalOnlineSources:!english},onlineIdentity:{kind:'tv',tmdbId:93405,season:2,episode:3},sourceLayer:layer,options:{escape:String,focus:id=>{focus.push(id);return true;},currentFocus:()=>focus.at(-1)||'',request(path,method,body,done){const r={path,method,body,done,abort(){this.aborted=true;}};requests.push(r);return r;}},renderOnlinePicker(){}});
 c.options.focusInteractionVersion=()=>interaction;
 c.loadOnlineProviders();return{c,requests,focus,userFocus(id){interaction++;c.options.focus(id);}};
}
const ready=(line='0')=>({candidateId:'42',lineId:line,lines:[{id:'0',name:'主线'},{id:'1',name:'备用线'}],items:[{id:'line',source:'https://cdn.example/one.m3u8'}]});
const saved=(provider,route)=>({selectedProvider:provider,selectionMode:'manual',route});
function identity(body){const {budgetMs,refresh,...value}=body;return value;}
function fakeClock(run){
 const original={setTimeout:window.setTimeout,clearTimeout:window.clearTimeout,now:Date.now},timers=[];let now=1000;
 window.setTimeout=(fn,ms)=>{const timer={fn,ms};timers.push(timer);return timer;};window.clearTimeout=t=>{t.cleared=true;};Date.now=()=>now;
 try{run({timers,advance(ms){now+=ms;}});}finally{window.setTimeout=original.setTimeout;window.clearTimeout=original.clearTimeout;Date.now=original.now;}
}
test('the current first playback result gains focus once, without playing or re-focusing on progress',()=>{
 const h=harness(true);let played=0;h.c.options.playOnline=()=>played++;
 h.requests[0].done(null,{providers:[{id:'hexa',name:'Hexa'}],selectedProvider:'hexa'});
 h.requests[1].done(null,ready());assert.equal(h.focus.at(-1),'regional-play');
 const count=h.focus.length;h.requests[2].done(null,{item:{position:10,duration:100}});
 assert.equal(h.focus.length,count);assert.equal(played,0);h.c.cancelOnline();
});
test('navigation during registry loading or lookup, including moving away and back, suppresses result autofocus',()=>{
 for(const phase of ['registry','lookup','back-to-same']){
  const h=harness(true);
  if(phase==='registry')h.userFocus('catalog-source-close');
  h.requests[0].done(null,{providers:[{id:'hexa',name:'Hexa'}],selectedProvider:'hexa'});
  if(phase==='lookup')h.userFocus('source-refresh');
  if(phase==='back-to-same'){h.userFocus('source-refresh');h.userFocus('regional-provider');}
  const focus=h.focus.at(-1),count=h.focus.length;h.requests[1].done(null,ready());
  assert.equal(h.focus.at(-1),focus);assert.equal(h.focus.length,count);h.c.cancelOnline();
 }
});
test('an open source menu, suspended picker or closed dialog cannot be stolen by a late playback result',()=>{
 for(const phase of ['menu','suspended','closed']){
  const h=harness(true);h.requests[0].done(null,{providers:[{id:'hexa',name:'Hexa'}],selectedProvider:'hexa'});
  if(phase==='menu'){h.c.onlinePicker.menu='provider';h.userFocus('regional-option-1');}
  if(phase==='suspended')h.c.sourceSuspended=true;
  if(phase==='closed')h.c.cancelOnline();
  const count=h.focus.length;h.requests[1].done(null,ready());assert.equal(h.focus.length,count);
  if(phase!=='closed')h.c.cancelOnline();
 }
});
test('domestic candidates receive initial focus but require confirmation before playback results are focused',()=>{
 const h=harness(),c=h.c;h.requests[0].done(null,{providers:sites,selectedProvider:'ffzy'});
 h.requests[1].done(null,{candidates:[{candidateId:'31',name:'版本一'},{candidateId:'32',name:'版本二'}]});
 assert.equal(h.focus.at(-1),'regional-option-0');assert.equal(c.onlinePicker.items.length,0);assert.equal(h.requests.length,2);
 h.userFocus('regional-option-1');c.chooseOnlineOption(1);h.requests[2].done(null,saved('ffzy'));
 assert.equal(h.requests[3].body.vodId,'32');h.requests[3].done(null,ready());
 assert.equal(h.focus.at(-1),'regional-play');c.cancelOnline();
});
test('a navigation during preference saving remains respected through the subsequent lookup',()=>{
 const h=harness(true),c=h.c;h.requests[0].done(null,{providers:[{id:'vidrock',name:'Vidrock'},{id:'hexa',name:'Hexa'}],selectedProvider:'vidrock'});
 c.onlinePicker.menu='provider';h.userFocus('regional-option-2');c.chooseOnlineOption(2);
 h.userFocus('catalog-source-close');h.requests[2].done(null,saved('hexa'));
 assert.equal(h.focus.at(-1),'catalog-source-close');h.requests[3].done(null,ready());
 assert.equal(h.focus.at(-1),'catalog-source-close');c.cancelOnline();
});
test('a previous source reply during saving cannot consume the new source focus intent',()=>{
 const h=harness(true),c=h.c;h.requests[0].done(null,{providers:[{id:'vidrock',name:'Vidrock'},{id:'hexa',name:'Hexa'}],selectedProvider:'vidrock'});
 c.onlinePicker.menu='provider';h.userFocus('regional-option-2');c.chooseOnlineOption(2);
 h.requests[1].done(null,ready());assert.notEqual(h.focus.at(-1),'regional-play');
 h.requests[2].done(null,saved('hexa'));h.requests.at(-1).done(null,ready());
 assert.equal(h.focus.at(-1),'regional-play');c.cancelOnline();
});
test('manual refresh starts a new waiting intent while automatic retry preserves the original navigation guard',()=>fakeClock(clock=>{
 for(const navigated of [false,true]){
  const h=harness(true),c=h.c;h.requests[0].done(null,{providers:[{id:'hexa',name:'Hexa'}],selectedProvider:'hexa'});
  clock.advance(1000);h.requests[1].done(Object.assign(Error('connection'),{code:'connection'}));
  if(navigated)h.userFocus('source-refresh');
  clock.advance(300);clock.timers.filter(t=>t.ms===300&&!t.cleared).at(-1).fn();
  h.requests[2].done(null,ready());assert.equal(h.focus.at(-1),navigated?'source-refresh':'regional-play');
  h.userFocus('source-refresh');c.refreshOnline();h.requests.at(-1).done(null,ready());
  assert.equal(h.focus.at(-1),'regional-play');c.cancelOnline();
 }
}));
test('a slow lookup keeps one request, explains the wait, then expires without accepting late results',()=>fakeClock(clock=>{
 const h=harness(true),c=h.c;
 h.requests[0].done(null,{providers:[{id:'hexa',name:'Hexa'}],selectedProvider:'hexa'});
 assert.equal(h.requests[1].body.budgetMs,30000);
 clock.advance(5000);clock.timers.find(t=>t.ms===5000).fn();assert.equal(c.onlinePicker.slow,true);assert.equal(h.requests.length,2);
 clock.advance(25500);clock.timers.find(t=>t.ms===30500).fn();
 assert.equal(h.requests[1].aborted,true);assert.equal(c.onlinePicker.status,'error');
 h.requests[1].done(null,ready());assert.equal(c.onlinePicker.items.length,0);assert.equal(h.requests.length,2);c.cancelOnline();
}));
test('a 25-second timeout and upstream HTTP failure are shown without a second full wait',()=>fakeClock(clock=>{
 for(const code of ['timeout','upstream_http']){
  const h=harness(true);h.requests[0].done(null,{providers:[{id:'cinejoy',name:'Cinejoy'}],selectedProvider:'cinejoy'});
  if(code==='timeout')clock.advance(25000);
  h.requests[1].done(Object.assign(Error('failed'),{code,status:502}));
  assert.equal(h.c.onlinePicker.status,'error');assert.equal(h.requests.length,2);h.c.cancelOnline();
 }
}));
test('lookup 404 shows no-resource once, clears timers and never starts an automatic retry',()=>fakeClock(clock=>{
 const h=harness(true),c=h.c;
 h.requests[0].done(null,{providers:[{id:'cinejoy',name:'Cinejoy'}],selectedProvider:'cinejoy'});
 h.requests[1].done(Object.assign(Error('HTTP 404'),{code:'no_resource',status:502,upstreamStatus:404}));
 assert.equal(c.onlinePicker.status,'empty');assert.equal(c.onlinePicker.error,'当前视频源暂无对应资源');
 assert.equal(h.requests.length,2);assert.equal(clock.timers.filter(t=>!t.cleared).length,0);
 c.refreshOnline();assert.equal(h.requests.length,3);assert.equal(h.requests[2].body.refresh,true);c.cancelOnline();
}));
test('missing local or fixed upstream endpoints stay interface failures, not empty resources',()=>fakeClock(clock=>{
 let h=harness(true);h.requests[0].done(Object.assign(Error('404 page not found'),{status:404}));
 assert.equal(h.c.onlinePicker.status,'error');assert.match(h.c.onlinePicker.error,/接口不可用/);assert.equal(h.requests.length,1);h.c.cancelOnline();
 h=harness(true);h.requests[0].done(null,{providers:[{id:'hexa',name:'Hexa'}],selectedProvider:'hexa'});
 h.requests[1].done(Object.assign(Error('HTTP 404'),{status:502,code:'endpoint_unavailable',upstreamStatus:404}));
 assert.equal(h.c.onlinePicker.status,'error');assert.match(h.c.onlinePicker.error,/接口不可用/);assert.equal(h.requests.length,2);h.c.cancelOnline();
}));
test('automatic retry uses only the remaining time; manual retry forces fresh metadata',()=>fakeClock(clock=>{
 const h=harness(true),c=h.c;h.requests[0].done(null,{providers:[{id:'vidrock',name:'Vidrock'}],selectedProvider:'vidrock'});
 clock.advance(1200);h.requests[1].done(Object.assign(Error('connection'),{code:'connection'}));
 clock.advance(300);clock.timers.find(t=>t.ms===300).fn();
 assert.equal(h.requests[2].body.budgetMs,28500);assert.equal(h.requests[2].body.provider,'vidrock');
 h.requests[2].done(Object.assign(Error('failed'),{code:'connection'}));assert.equal(c.onlinePicker.status,'error');
 c.refreshOnline();assert.equal(h.requests[3].body.refresh,true);assert.equal(h.requests[3].body.budgetMs,30000);
 c.cancelOnline();assert.equal(h.requests[3].aborted,true);assert.ok(clock.timers.every(t=>t.cleared || t.ms===300));
}));
test('failed provider preference save during retry leaves the previous source retryable',()=>fakeClock(clock=>{
 const h=harness(true),c=h.c;
 h.requests[0].done(null,{providers:[{id:'hexa',name:'Hexa'},{id:'cinejoy',name:'Cinejoy'}],selectedProvider:'hexa'});
 h.requests[1].done(Object.assign(Error('connection'),{code:'connection'}));assert.equal(c.onlinePicker.status,'retrying');
 c.onlinePicker.menu='provider';c.chooseOnlineOption(2);assert.equal(clock.timers.find(t=>t.ms===300).cleared,true);
 h.requests[2].done(Error('save failed'));assert.equal(c.onlinePicker.provider.id,'hexa');assert.equal(c.onlinePicker.status,'error');
 assert.equal(c.onlinePicker.retryTimer,null);c.closeOnlineChoice();c.refreshOnline();assert.equal(h.requests[3].body.provider,'hexa');assert.equal(h.requests[3].body.refresh,true);c.cancelOnline();
}));
test('regional discovery starts only the remembered website; no other site is probed',()=>{
 const {c,requests}=harness();assert.equal(requests.length,1);requests[0].done(null,{providers:sites,selectedProvider:'yzzy'});
 assert.equal(requests.length,2);assert.equal(requests[1].body.provider,'yzzy');assert.equal(c.onlinePicker.provider.id,'yzzy');
 assert.deepEqual(identity(requests[1].body),{provider:'yzzy',kind:'tv',tmdbId:93405,season:2,episode:3});
});
test('opening the site menu is local; selecting a site persists it before loading and cancels stale work',()=>{
 const {c,requests}=harness();requests[0].done(null,{providers:sites});const r=c.onlinePicker;
 assert.equal(requests[1].body.provider,'ffzy');r.menu='provider';r.menuReturn='regional-provider';c.chooseOnlineOption(3);
 assert.equal(requests.length,3);assert.equal(requests[2].path,'/api/player/online/preference');assert.equal(requests[1].aborted,undefined);
 requests[2].done(null,saved('yzzy'));assert.equal(requests[1].aborted,true);assert.equal(requests.length,4);assert.equal(requests[3].body.provider,'yzzy');
 requests[1].done(null,ready());assert.equal(r.status,'loading');assert.equal(r.items.length,0);
 requests[3].done(null,ready());assert.equal(r.status,'ready');assert.equal(r.items.length,1);
});
test('version and line choices are explicit and a failed choice retries the same identity',()=>{
 const {c,requests}=harness();requests[0].done(null,{providers:sites});const r=c.onlinePicker;
 requests[1].done(null,{items:[{candidateId:'41',name:'版本一'},{candidateId:'42',name:'版本二'}]});
 assert.equal(r.menu,'candidate');assert.equal(requests.length,2);c.chooseOnlineOption(1);
 assert.equal(requests[2].body.route.candidateId,'42');requests[2].done(null,saved('ffzy'));
 assert.equal(requests[3].body.vodId,'42');requests[3].done(null,ready());assert.equal(r.items.length,1);assert.equal(r.choices.length,2);
 assert.equal(requests[4].path,'/api/catalog/online-progress?kind=tv&tmdbId=93405&season=2&episode=3');
 r.menu='line';r.menuReturn='regional-line';c.chooseOnlineOption(1);requests[5].done(null,saved('ffzy'));
 assert.equal(requests[6].body.lineId,'1');assert.equal(requests[6].body.vodId,'42');assert.equal(requests[6].body.lineName,'备用线');
 requests[6].done(Error('timeout'));c.refreshOnline();assert.deepEqual(identity(requests[7].body),identity(requests[6].body));assert.equal(requests[7].body.refresh,true);c.refreshOnline();assert.equal(requests.length,8);
});
test('Hexa, Vidrock and Cinejoy timeouts each get one visible automatic retry; later retries remain user controlled',async()=>{
 for(const provider of [{id:'hexa',name:'Hexa'},{id:'vidrock',name:'Vidrock'},{id:'cinejoy',name:'Cinejoy'}]){
  const h=harness(true),c=h.c,r=c.onlinePicker;
  h.requests[0].done(null,{providers:[provider],selectedProvider:provider.id});
  const timeout=()=>{const error=Error('请求超时：'+provider.name+'，请重试');error.status=502;return error;};
  h.requests[1].done(timeout());assert.equal(r.status,'retrying');assert.equal(r.retryProviderName,provider.name);
  await new Promise(resolve=>setTimeout(resolve,350));
  assert.equal(h.requests.length,3);assert.deepEqual(identity(h.requests[2].body),identity(h.requests[1].body));assert.ok(h.requests[2].body.budgetMs<30000);
  h.requests[2].done(timeout());assert.equal(r.status,'error');
  await new Promise(resolve=>setTimeout(resolve,350));assert.equal(h.requests.length,3);
  c.refreshOnline();assert.equal(h.requests.length,4);assert.deepEqual(identity(h.requests[3].body),identity(h.requests[1].body));assert.equal(h.requests[3].body.refresh,true);
 }
});
test('Cinejoy line retry preserves the explicit line and closing cancels its timer',async()=>{
 const h=harness(true),c=h.c;
 h.requests[0].done(null,{providers:[{id:'cinejoy',name:'Cinejoy'}],selectedProvider:'cinejoy'});
 h.requests[1].done(null,{lineId:'cinejoy-nebula',lines:[{id:'cinejoy-nebula',name:'Nebula'},{id:'cinejoy-light',name:'Light'}],items:[{source:'https://cdn.example/one.m3u8'}]});
 c.onlinePicker.menu='line';c.chooseOnlineOption(1);
 h.requests.at(-1).done(null,saved('cinejoy'));
 const request=h.requests.at(-1),error=Object.assign(Error('请求超时：Cinejoy，请重试'),{status:502});
 assert.equal(request.body.lineId,'cinejoy-light');request.done(error);
 assert.equal(c.onlinePicker.status,'retrying');const count=h.requests.length;
 c.cancelOnline();await new Promise(resolve=>setTimeout(resolve,350));assert.equal(h.requests.length,count);
});
test('closing cancels discovery, resolution and persistence; late replies cannot update another dialog',()=>{
 let h=harness();h.c.cancelOnline();assert.equal(h.requests[0].aborted,true);h.requests[0].done(null,{providers:sites});assert.equal(h.requests.length,1);
 h=harness();h.requests[0].done(null,{providers:sites});h.c.onlinePicker.menu='provider';h.c.chooseOnlineOption(1);h.c.cancelOnline();
 assert.equal(h.requests[1].aborted,true);assert.equal(h.requests[2].aborted,true);h.requests[2].done(null,{});assert.equal(h.requests.length,3);
});

test('original English providers also request one default or remembered site and switch explicitly',()=>{
 const providers=[{id:'vidrock',name:'Vidrock'},{id:'hexa',name:'Hexa'}];
 let h=harness(true);assert.match(h.requests[0].path,/providers\?group=all&preferredGroup=online/);h.requests[0].done(null,{providers});
 assert.equal(h.requests.length,2);assert.equal(h.requests[1].body.provider,'vidrock');assert.equal(h.c.onlinePicker.group,'online');
 h.c.onlinePicker.menu='provider';h.c.chooseOnlineOption(2);assert.deepEqual(h.requests[2].body,{scope:'choice',provider:'hexa',kind:'tv',tmdbId:93405,preferredGroup:'online',season:2});
 h.requests[2].done(null,saved('hexa'));assert.equal(h.requests.length,4);assert.equal(h.requests[3].body.provider,'hexa');assert.equal(h.requests[1].aborted,true);
 h=harness(true);h.requests[0].done(null,{providers,selectedProvider:'hexa'});assert.equal(h.requests.length,2);assert.equal(h.requests[1].body.provider,'hexa');
});
test('registry failure stays retryable and save failure keeps the current website',()=>{
 let h=harness();h.requests[0].done(Error('offline'));assert.equal(h.c.onlinePicker.status,'error');h.c.refreshOnline();assert.equal(h.requests.length,2);
 h.c.cancelOnline();h.requests[1].done(null,{providers:sites});assert.equal(h.requests.length,2);
 h=harness();h.requests[0].done(null,{providers:sites});h.c.onlinePicker.menu='provider';h.c.chooseOnlineOption(2);h.requests[2].done(Error('save failed'));
 assert.equal(h.c.onlinePicker.provider.id,'ffzy');assert.equal(h.c.onlinePicker.menu,'provider');assert.equal(h.requests.length,3);assert.equal(h.requests[1].aborted,undefined);
});
test('Cinejoy is selected through the shared website menu and its saved selection is respected',()=>{
 const providers=[{id:'vidrock',name:'Vidrock'},{id:'hexa',name:'Hexa'},{id:'cinejoy',name:'Cinejoy',line:'Nebula'}];
 let h=harness(true);h.requests[0].done(null,{providers});assert.equal(h.requests[1].body.provider,'vidrock');
 h.c.onlinePicker.menu='provider';h.c.chooseOnlineOption(3);
 assert.deepEqual(h.requests[2].body,{scope:'choice',provider:'cinejoy',kind:'tv',tmdbId:93405,preferredGroup:'online',season:2});h.requests[2].done(null,saved('cinejoy'));
 assert.equal(h.requests[1].aborted,true);assert.equal(h.requests[3].body.provider,'cinejoy');
 h=harness(true);h.requests[0].done(null,{providers,selectedProvider:'cinejoy'});
 assert.equal(h.requests.length,2);assert.equal(h.requests[1].body.provider,'cinejoy');
});
test('unified provider choices switch adapter behavior without changing the film default group',()=>{
 const h=harness(),c=h.c,r=c.onlinePicker;
 const providers=[{id:'vidrock',name:'Vidrock',group:'online'},{id:'hexa',name:'Hexa',group:'online'},{id:'cinejoy',name:'Cinejoy',group:'online'},...sites.map(site=>({...site,group:'regional'}))];
 h.requests[0].done(null,{providers,selectedProvider:'maoyan',defaultProvider:'maoyan',selectionMode:'auto'});
 assert.equal(r.group,'regional');assert.equal(h.requests[1].body.provider,'maoyan');
 r.menu='provider';c.chooseOnlineOption(2);
 assert.equal(h.requests[2].body.provider,'hexa');assert.equal(h.requests[2].body.scope,'choice');assert.equal(h.requests[2].body.preferredGroup,'regional');
 h.requests[2].done(null,{...saved('hexa'),defaultProvider:'maoyan'});
 assert.equal(r.group,'online');assert.equal(r.defaultGroup,'regional');assert.equal(r.selectionMode,'manual');
 r.menu='provider';c.chooseOnlineOption(0);assert.equal(h.requests.at(-1).body.provider,'');
 h.requests.at(-1).done(null,{selectedProvider:'maoyan',defaultProvider:'maoyan',selectionMode:'auto',route:null});
 assert.equal(r.group,'regional');assert.equal(r.selectionMode,'auto');assert.equal(h.requests.at(-1).body.provider,'maoyan');
 assert.equal(h.requests.filter(req=>req.path==='/api/settings').length,0);
 assert.equal(h.requests.filter(req=>req.path==='/api/player/online').length,3);
});
test('restored domestic route is scoped to its supplied season and can explicitly restart original title search',()=>{
 const h=harness(true),c=h.c,r=c.onlinePicker;
 h.requests[0].done(null,{providers:[...sites.map(site=>({...site,group:'regional'})),{id:'cinejoy',name:'Cinejoy',group:'online'}],selectedProvider:'ffzy',defaultProvider:'cinejoy',selectionMode:'manual',route:{candidateId:'31',lineId:'1',lineName:'主线'}});
 assert.equal(r.group,'regional');assert.equal(r.defaultGroup,'online');
 assert.deepEqual(identity(h.requests[1].body),{provider:'ffzy',kind:'tv',tmdbId:93405,season:2,episode:3,vodId:'31',lineId:'1',lineName:'主线'});
 h.requests[1].done(Error('版本失效'));c.openOnlineChoice('candidate');
 assert.deepEqual(h.requests.at(-1).body.route,{});assert.equal(h.requests.at(-1).body.season,2);
 h.requests.at(-1).done(null,saved('ffzy'));
 assert.deepEqual(identity(h.requests.at(-1).body),{provider:'ffzy',kind:'tv',tmdbId:93405,season:2,episode:3});
 h.requests.at(-1).done(null,{candidates:[{candidateId:'32',name:'版本一'},{candidateId:'33',name:'版本二'}]});
 assert.equal(r.menu,'candidate');assert.equal(r.items.length,0);assert.equal(r.choices.length,2);
});
test('default source selection save failure preserves the old manual source and route',()=>{
 const h=harness(true),c=h.c,r=c.onlinePicker;
 h.requests[0].done(null,{providers:[{id:'cinejoy',name:'Cinejoy',group:'online'}],selectedProvider:'cinejoy',defaultProvider:'cinejoy',selectionMode:'manual',route:{lineId:'cinejoy-light',lineName:'Light'}});
 r.menu='provider';c.chooseOnlineOption(0);h.requests.at(-1).done(Error('save failed'));
 assert.equal(r.selectionMode,'manual');assert.equal(r.lineId,'cinejoy-light');assert.equal(h.requests.filter(req=>req.path==='/api/player/online').length,1);
});

test('loading copy stays under the ring and duplicate error status is hidden',()=>{
 const nodes={
  '.regional-choice':{hidden:true,innerHTML:'',querySelector(){return null;},querySelectorAll(){return[];}},
  '.regional-result':{hidden:false,innerHTML:'',querySelector(){return null;}},
  '.regional-status':{textContent:'',hidden:false},
  '[data-focus="regional-title"]':{hidden:false,setAttribute(){}},
  '[data-focus="regional-provider"]':{hidden:false,innerHTML:'',setAttribute(){}},
  '[data-focus="regional-line"]':{hidden:false,innerHTML:'',setAttribute(){}},
  '[data-focus="source-refresh"]':{hidden:false,setAttribute(){}}
 };
 const c=Object.create(Catalog.prototype);Object.assign(c,{active:true,sourceOpen:true,sourceSuspended:false,sourceMode:'online',onlineGeneration:1,
  detail:{title:'测试影片',regionalOnlineSources:false},onlineIdentity:{kind:'movie',tmdbId:603},onlineContext:{},
  onlinePicker:{detail:null,generation:1,group:'online',providers:[sites[0]],provider:sites[0],lines:[{id:'alpha',name:'alpha'}],lineId:'alpha',choices:[],items:[],status:'loading',menu:'',error:''},
  sourceLayer:{querySelector:s=>nodes[s]||null},options:{escape:String,currentFocus:()=>''},e:String,
  button:id=>'<button data-focus="'+id+'"></button>'});
 c.onlinePicker.detail=c.detail;
 c.renderOnlinePicker();
 assert.equal(nodes['.regional-status'].textContent,'');assert.equal(nodes['.regional-status'].hidden,true);
 assert.match(nodes['.regional-result'].innerHTML,/正在查找播放内容/);assert.match(nodes['.regional-result'].innerHTML,/loading-spinner/);
 c.onlinePicker.status='retrying';c.onlinePicker.retryProviderName='Hexa';c.renderOnlinePicker();assert.match(nodes['.regional-result'].innerHTML,/Hexa 连接暂时失败，正在自动重试/);
 c.onlinePicker.status='choices';c.renderOnlinePicker();assert.equal(nodes['.regional-status'].textContent,'找到多个匹配结果，请选择片名 / 版本');
 c.onlinePicker.status='empty';c.renderOnlinePicker();
 assert.equal((nodes['.regional-result'].innerHTML.match(/当前视频源暂无对应资源/g)||[]).length,1);
 assert.match(nodes['.regional-result'].innerHTML,/regional-switch-provider/);assert.doesNotMatch(nodes['.regional-result'].innerHTML,/regional-retry/);
 c.onlinePicker.status='error';c.onlinePicker.error='线路暂时不可用';c.renderOnlinePicker();
 assert.equal(nodes['.regional-status'].textContent,'');assert.equal(nodes['.regional-status'].hidden,true);
 assert.match(nodes['.regional-result'].innerHTML,/暂时无法获取/);assert.match(nodes['.regional-result'].innerHTML,/线路暂时不可用/);assert.match(nodes['.regional-result'].innerHTML,/regional-retry/);
 c.onlinePicker.saving={};c.renderOnlinePicker();assert.match(nodes['.regional-result'].innerHTML,/正在保存视频源选择/);assert.match(nodes['.regional-result'].innerHTML,/loading-spinner/);
});
test('empty resource result is reachable from the toolbar and returns upward to source selection',()=>{
 const source={getAttribute:()=> 'regional-provider'},empty={getAttribute:()=> 'regional-switch-provider'},focus=[];
 const c=Object.create(Catalog.prototype);Object.assign(c,{onlinePicker:{status:'empty',items:[],error:'当前视频源暂无对应资源'},sourceLayer:{querySelectorAll(selector){return selector==='.regional-toolbar .focusable'?[source]:[];}},options:{focus:id=>{focus.push(id);return true;}}});
 c.moveOnline(source,'down');c.moveOnline(empty,'up');assert.deepEqual(focus,['regional-switch-provider','regional-provider']);
});

test('online progress is fetched by TMDB identity and passed through for resume on every line',()=>{
 const h=harness(true),c=h.c,r=c.onlinePicker,providers=[{id:'vidrock',name:'Vidrock'},{id:'hexa',name:'Hexa'}];
 c.detail.backdropThumbnailUrl='https://image.tmdb.org/t/p/w780/backdrop.jpg';
 h.requests[0].done(null,{providers,selectedProvider:'hexa'});
 h.requests[1].done(null,ready('delta'));r.items[0].hdr=true;
 const progressRequest=h.requests[2];assert.equal(progressRequest.path,'/api/catalog/online-progress?kind=tv&tmdbId=93405&season=2&episode=3');
 const nodes={};let played=null;
 const result={hidden:false,innerHTML:'',querySelector(selector){return selector==='[data-focus="regional-play"]'?nodes.play:null;}};
 nodes.play={onclick:null};
 const choice={hidden:true,innerHTML:'',querySelector(){return null;},querySelectorAll(){return[];}};
 const toolbar={hidden:false,innerHTML:'',setAttribute(){}};
 const line={hidden:true,innerHTML:'',setAttribute(){}};
 const status={textContent:'',hidden:false};
 Object.assign(c,{onlineContext:{kind:'tv',tmdbId:93405,season:2,episode:3},options:Object.assign({},c.options,{playOnline(item){played=item;}}),
  sourceLayer:{querySelector(selector){return nodes[selector]||null;}}});
 c.detail.seasons=[{season_number:1,name:'第一季',episode_count:8},{season_number:2,name:'第二季',episode_count:6}];
 nodes['.regional-choice']=choice;nodes['.regional-result']=result;nodes['.regional-status']=status;
 nodes['[data-focus="regional-title"]']={hidden:true,setAttribute(){}};nodes['[data-focus="regional-provider"]']=toolbar;
 nodes['[data-focus="regional-line"]']=line;nodes['[data-focus="source-refresh"]']={hidden:false,setAttribute(){}};
 c.e=String;c.button=()=>'<button></button>';
 global.document={documentElement:{lang:'zh-CN'}};
 try {
  progressRequest.done(null,{item:{position:350,duration:1000,progress:.35,completed:false}});
  assert.equal(r.progress.position,350);
  Catalog.prototype.renderOnlinePicker.call(c);assert.match(result.innerHTML,/已观看 35%/);assert.match(result.innerHTML,/继续播放/);assert.doesNotMatch(result.innerHTML,/清晰度未知|可能无法播放/);
  nodes.play.onclick();assert.equal(played.position,350);assert.equal(played.duration,1000);assert.equal(played.completed,false);assert.equal(played.hdr,true);
  assert.equal(played.backdropThumbnailUrl,'https://image.tmdb.org/t/p/w780/backdrop.jpg');
  assert.deepEqual({providerId:played.onlinePlayback.providerId,candidateId:played.onlinePlayback.candidateId,lineId:played.onlinePlayback.lineId,languageCode:played.onlinePlayback.languageCode},
   {providerId:'hexa',candidateId:'42',lineId:'delta',languageCode:''});
  assert.deepEqual(played.onlinePlayback.seasons,[{season_number:1,name:'第一季',episode_count:8},{season_number:2,name:'第二季',episode_count:6}]);
  r.progress={position:1000,duration:1000,progress:1,completed:true};Catalog.prototype.renderOnlinePicker.call(c);assert.match(result.innerHTML,/重新播放/);
 } finally { delete global.document; }
});

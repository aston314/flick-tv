const test=require('node:test'),assert=require('node:assert/strict');
global.window={};require('./catalog.js');require('./catalog-online-picker.js');
const Catalog=window.FlickCatalog;
const sites=[{id:'ffzy',name:'非凡'},{id:'maoyan',name:'佚名'},{id:'yzzy',name:'优质'},{id:'lzi',name:'量子'},{id:'rycj',name:'如意'}];
function harness(english=false){
 const requests=[],focus=[],nodes={},layer={querySelector(s){return nodes[s]||(nodes[s]={innerHTML:'',classList:{add(){}}});}};
 const c=Object.create(Catalog.prototype);Object.assign(c,{active:true,sourceOpen:true,sourceMode:'online',onlineGeneration:1,detail:{torrentSearchAllowed:english},onlineIdentity:{kind:'tv',tmdbId:93405,season:2,episode:3},sourceLayer:layer,options:{escape:String,focus:id=>{focus.push(id);return true;},currentFocus:()=>focus.at(-1)||'',request(path,method,body,done){const r={path,method,body,done,abort(){this.aborted=true;}};requests.push(r);return r;}},renderOnlinePicker(){}});
 c.loadOnlineProviders();return{c,requests,focus};
}
const ready=(line='0')=>({candidateId:'42',lineId:line,lines:[{id:'0',name:'主线'},{id:'1',name:'备用线'}],items:[{id:'line',source:'https://cdn.example/one.m3u8'}]});
test('regional discovery starts only the remembered website; no other site is probed',()=>{
 const {c,requests}=harness();assert.equal(requests.length,1);requests[0].done(null,{providers:sites,selectedProvider:'yzzy'});
 assert.equal(requests.length,2);assert.equal(requests[1].body.provider,'yzzy');assert.equal(c.onlinePicker.provider.id,'yzzy');
 assert.deepEqual(requests[1].body,{provider:'yzzy',kind:'tv',tmdbId:93405,season:2,episode:3});
});
test('opening the site menu is local; selecting a site persists it before loading and cancels stale work',()=>{
 const {c,requests}=harness();requests[0].done(null,{providers:sites});const r=c.onlinePicker;
 assert.equal(requests[1].body.provider,'ffzy');r.menu='provider';r.menuReturn='regional-provider';c.chooseOnlineOption(2);
 assert.equal(requests.length,3);assert.equal(requests[2].path,'/api/player/online/preference');assert.equal(requests[1].aborted,undefined);
 requests[2].done(null,{});assert.equal(requests[1].aborted,true);assert.equal(requests.length,4);assert.equal(requests[3].body.provider,'yzzy');
 requests[1].done(null,ready());assert.equal(r.status,'loading');assert.equal(r.items.length,0);
 requests[3].done(null,ready());assert.equal(r.status,'ready');assert.equal(r.items.length,1);
});
test('version and line choices are explicit and a failed choice retries the same identity',()=>{
 const {c,requests}=harness();requests[0].done(null,{providers:sites});const r=c.onlinePicker;
 requests[1].done(null,{items:[{candidateId:'41',name:'版本一'},{candidateId:'42',name:'版本二'}]});
 assert.equal(r.menu,'candidate');assert.equal(requests.length,2);c.chooseOnlineOption(1);
 assert.equal(requests[2].body.vodId,'42');requests[2].done(null,ready());assert.equal(r.items.length,1);assert.equal(r.choices.length,2);
 r.menu='line';r.menuReturn='regional-line';c.chooseOnlineOption(1);assert.equal(requests[3].body.lineId,'1');assert.equal(requests[3].body.vodId,'42');
 requests[3].done(Error('timeout'));c.refreshOnline();assert.deepEqual(requests[4].body,requests[3].body);c.refreshOnline();assert.equal(requests.length,5);
});
test('closing cancels discovery, resolution and persistence; late replies cannot update another dialog',()=>{
 let h=harness();h.c.cancelOnline();assert.equal(h.requests[0].aborted,true);h.requests[0].done(null,{providers:sites});assert.equal(h.requests.length,1);
 h=harness();h.requests[0].done(null,{providers:sites});h.c.onlinePicker.menu='provider';h.c.chooseOnlineOption(1);h.c.cancelOnline();
 assert.equal(h.requests[1].aborted,true);assert.equal(h.requests[2].aborted,true);h.requests[2].done(null,{});assert.equal(h.requests.length,3);
});

test('original English providers also request one default or remembered site and switch explicitly',()=>{
 const providers=[{id:'vidrock',name:'Vidrock'},{id:'hexa',name:'Hexa'}];
 let h=harness(true);assert.equal(h.requests[0].path,'/api/player/online/providers');h.requests[0].done(null,{providers});
 assert.equal(h.requests.length,2);assert.equal(h.requests[1].body.provider,'vidrock');assert.equal(h.c.onlinePicker.group,'online');
 h.c.onlinePicker.menu='provider';h.c.chooseOnlineOption(1);assert.deepEqual(h.requests[2].body,{provider:'hexa',group:'online'});
 h.requests[2].done(null,{});assert.equal(h.requests.length,4);assert.equal(h.requests[3].body.provider,'hexa');assert.equal(h.requests[1].aborted,true);
 h=harness(true);h.requests[0].done(null,{providers,selectedProvider:'hexa'});assert.equal(h.requests.length,2);assert.equal(h.requests[1].body.provider,'hexa');
});
test('registry failure stays retryable and save failure keeps the current website',()=>{
 let h=harness();h.requests[0].done(Error('offline'));assert.equal(h.c.onlinePicker.status,'error');h.c.refreshOnline();assert.equal(h.requests.length,2);
 h.c.cancelOnline();h.requests[1].done(null,{providers:sites});assert.equal(h.requests.length,2);
 h=harness();h.requests[0].done(null,{providers:sites});h.c.onlinePicker.menu='provider';h.c.chooseOnlineOption(1);h.requests[2].done(Error('save failed'));
 assert.equal(h.c.onlinePicker.provider.id,'ffzy');assert.equal(h.c.onlinePicker.menu,'provider');assert.equal(h.requests.length,3);assert.equal(h.requests[1].aborted,undefined);
});

test('loading copy stays only under the ring; choices and errors keep their useful status text',()=>{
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
  detail:{title:'测试影片',torrentSearchAllowed:true},onlineIdentity:{kind:'movie',tmdbId:603},onlineContext:{},
  onlinePicker:{detail:null,generation:1,group:'online',providers:[sites[0]],provider:sites[0],lines:[{id:'alpha',name:'alpha'}],lineId:'alpha',choices:[],items:[],status:'loading',menu:'',error:''},
  sourceLayer:{querySelector:s=>nodes[s]||null},options:{escape:String,currentFocus:()=>''},e:String,
  button:()=>'<button></button>'});
 c.onlinePicker.detail=c.detail;
 c.renderOnlinePicker();
 assert.equal(nodes['.regional-status'].textContent,'');assert.equal(nodes['.regional-status'].hidden,true);
 assert.match(nodes['.regional-result'].innerHTML,/正在查找播放内容/);assert.match(nodes['.regional-result'].innerHTML,/loading-spinner/);
 c.onlinePicker.status='choices';c.renderOnlinePicker();assert.equal(nodes['.regional-status'].textContent,'找到多个匹配结果，请选择片名 / 版本');
 c.onlinePicker.status='error';c.renderOnlinePicker();assert.equal(nodes['.regional-status'].textContent,'获取失败，可重试或切换视频源');
});

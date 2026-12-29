const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('./player-model.js');

global.window = { FlickPlayerModel: Model, FlickSubtitles: require('./subtitles.js'), FlickTranslation: require('./translation.js') };
global.document = {};
require('./player.js');
const Player = window.FlickPlayer;

function subtitleResults(attrs={}) {
 const summary={innerHTML:'',className:'menu-note',set textContent(value){this.innerHTML=value;}};
 const list={innerHTML:'',appends:0,insertAdjacentHTML(where,html){assert.ok(where==='beforeend'||where==='afterbegin');this.innerHTML=where==='afterbegin'?html+this.innerHTML:this.innerHTML+html;this.appends++;},querySelector:()=>null,querySelectorAll:()=>[]};
 return {
  summary,list,
  get innerHTML(){return summary.innerHTML+list.innerHTML;},
  set innerHTML(value){summary.innerHTML=value;list.innerHTML='';},
  setAttribute:(k,v)=>attrs[k]=v,removeAttribute:k=>delete attrs[k],
  querySelector:s=>s==='[data-subtitle-summary]'?summary:s==='[data-subtitle-items]'?list:null,
  querySelectorAll:()=>[]
 };
}

test('subtitle download keeps focus, suppresses duplicate clicks, cancels on leaving and ignores late results',()=>{
 const calls=[],label={_html:'原始语言',get innerHTML(){return this._html;},set innerHTML(v){this._html=v;},get textContent(){return this._html;},set textContent(v){this._html=v;},setAttribute(){},removeAttribute(){}},attrs={},button={disabled:false,setAttribute:(k,v)=>attrs[k]=v,removeAttribute:k=>delete attrs[k],querySelector:()=>label},other={disabled:false};let applied=0;
 const player=Object.assign(Object.create(Player.prototype),{session:1,menuGeneration:0,menu:'subtitle-download',item:{title:'Film'},subtitleSearchFingerprint:'0123456789abcdef',root:{querySelectorAll:()=>[button,other]},options:{request:(p,m,b,done)=>{const r={done,body:b,aborted:false,abort(){this.aborted=true;}};calls.push(r);return r;}},useDownloadedSubtitle(){applied++;return true;}});
 player.downloadSubtitle({fileId:42},button);player.downloadSubtitle({fileId:42},button);
 assert.equal(calls[0].body.torrentFingerprint,'0123456789abcdef');
 assert.equal(calls.length,1);assert.equal(button.disabled,false);assert.equal(other.disabled,true);assert.equal(attrs['aria-busy'],'true');assert.match(label.innerHTML,/loading-spinner-small/);
 calls[0].done(new Error('字幕下载超时，请重试'));
 assert.equal(other.disabled,false);assert.equal(player.subtitleDownloadRequest,null);assert.match(label.textContent,/超时/);
 player.downloadSubtitle({fileId:42},button);assert.equal(calls.length,2);
 player.cancelSubtitleDownload();assert.equal(calls[1].aborted,true);assert.doesNotMatch(label.innerHTML,/loading-spinner/);assert.equal(other.disabled,false);
 calls[1].done(null,{text:'late',extension:'srt'});assert.equal(applied,0);
});

test('new subtitle searches and closing cancel busy state and reject superseded results',()=>{
 const calls=[],attrs={},results=subtitleResults(attrs);
 const panel={querySelector:s=>s==='.subtitle-results'?results:null};
 const player=Object.assign(Object.create(Player.prototype),{session:1,menuGeneration:0,menu:'subtitle-download',item:{title:'Film',torrentId:'a'.repeat(40),index:2},root:{querySelector:()=>panel},options:{escape:String,preferences:()=>({subtitleLanguages:'en'}),request(p,m,b,done){const r={done,body:b,abort(){this.aborted=true;}};calls.push(r);return r;}}});
 player.searchSubtitles();assert.equal(calls[0].body.torrentId,'a'.repeat(40));assert.equal(calls[0].body.index,2);assert.match(results.innerHTML,/loading-spinner-small/);assert.equal(attrs['aria-busy'],'true');
 player.searchSubtitles();assert.equal(calls[0].aborted,true);
 calls[0].done(null,{items:[]});assert.match(results.innerHTML,/loading-spinner-small/);assert.equal(attrs['aria-busy'],'true');
 calls[1].done(new Error('网络超时'));assert.match(results.innerHTML,/网络超时/);assert.doesNotMatch(results.innerHTML,/loading-spinner/);assert.equal(attrs['aria-busy'],undefined);
 player.searchSubtitles();calls[2].done(null,{items:[]});assert.match(results.innerHTML,/0 个结果/);assert.equal(attrs['aria-busy'],undefined);
 player.searchSubtitles();player.cancelSubtitleDownload();assert.equal(calls[3].aborted,true);assert.equal(results.innerHTML,'');assert.equal(attrs['aria-busy'],undefined);
 calls[3].done(new Error('迟到错误'));assert.equal(results.innerHTML,'');
});

test('subtitle search carries the local file fingerprint and labels a remembered selection',()=>{
 const calls=[],results=subtitleResults(),panel={querySelector:s=>s==='.subtitle-results'?results:null};
 const player=Object.assign(Object.create(Player.prototype),{session:1,menuGeneration:0,menu:'subtitle-download',item:{title:'Film',torrentId:'a'.repeat(40),index:0},options:{escape:String,preferences:()=>({subtitleLanguages:'zh'}),request(p,m,b,done){const call={done,body:b,abort(){}};calls.push(call);return call;}}});
 player.root={querySelector:()=>panel};
 player.searchSubtitles();
 assert.equal(calls[0].body.torrentId,'a'.repeat(40));
 calls[0].done(null,{items:[{fileId:4,release:'Remembered',language:'zh',previousTorrentChoice:true}],matchMode:'imdb',torrentFingerprint:'0123456789abcdef'});
 assert.equal(player.subtitleSearchFingerprint,'0123456789abcdef');
 assert.match(results.innerHTML,/已标记此文件上次选择/);
 assert.match(results.innerHTML,/此文件上次选择/);
 player.searchSubtitles();
 calls[1].done(null,{items:[{fileId:8,release:'Same file',language:'zh',hashMatch:true}],matchMode:'fingerprint',torrentFingerprint:'0123456789abcdef'});
 assert.match(results.innerHTML,/已按当前视频文件指纹筛选/);
 assert.match(results.innerHTML,/文件指纹一致/);
});

test('IMDb subtitle sources load independently with OpenSubtitles first and stable result identities',()=>{
 const calls=[],attrs={},results=subtitleResults(attrs),panel={querySelector:s=>s==='.subtitle-results'?results:null};
 const player=Object.assign(Object.create(Player.prototype),{session:1,menuGeneration:0,menu:'subtitle-download',item:{title:'Film',torrentId:'a'.repeat(40),subtitleContext:{title:'Film',imdbId:'tt0816692',kind:'movie'}},root:{querySelector:()=>panel},options:{escape:String,preferences:()=>({subtitleLanguages:'zh-TW'}),request(p,m,b,done){const call={done,body:b,abort(){this.aborted=true;}};calls.push(call);return call;}}});
 player.searchSubtitles();assert.equal(calls.length,2);
 assert.equal(calls[0].body.torrentId,'a'.repeat(40));assert.equal(calls[1].body.provider,'subtitledb');
 assert.equal(calls[1].body.torrentId,undefined);assert.equal(calls[1].body.languages,'zht');
 calls[1].done(null,{items:[{fileId:42,release:'DB release',language:'zh-TW',downloadsKnown:false}],matchMode:'imdb'});
 const firstRows=results.list.innerHTML;
 assert.match(firstRows,/DB release/);assert.match(firstRows,/SubtitleDB/);assert.doesNotMatch(firstRows,/次下载|undefined/);
 assert.equal(attrs['aria-busy'],'true');assert.equal(results.list.appends,1);
 calls[0].done(null,{items:[{fileId:42,release:'Legacy release',language:'zh',downloads:2}],matchMode:'imdb',torrentFingerprint:'0123456789abcdef'});
 assert.ok(results.list.innerHTML.endsWith(firstRows),'supplementary result identities must remain unchanged');
 assert.ok(results.list.innerHTML.indexOf('Legacy release')<results.list.innerHTML.indexOf('DB release'));
 assert.equal(results.list.appends,2);assert.match(results.innerHTML,/2 个结果/);
 assert.match(results.list.innerHTML,/subtitle-choice-0/);assert.match(results.list.innerHTML,/subtitle-choice-1/);
 assert.equal(player.subtitleSearchFingerprint,'0123456789abcdef');assert.equal(attrs['aria-busy'],undefined);
});

test('Chinese movie searches add Xunlei and Shooter while retaining OpenSubtitles priority',()=>{
 const calls=[],results=subtitleResults(),panel={querySelector:s=>s==='.subtitle-results'?results:null};
 const player=Object.assign(Object.create(Player.prototype),{
  session:1,menuGeneration:0,menu:'subtitle-download',
  item:{title:'测试影片',subtitleContext:{kind:'movie',tmdbId:197346,originalLanguage:'en',title:'Test film',displayTitle:'测试影片'}},
  root:{querySelector:()=>panel},
  options:{escape:String,preferences:()=>({subtitleLanguages:'chi'}),request(p,m,b,done){const call={done,body:b,abort(){}};calls.push(call);return call;}}
 });
 player.searchSubtitles();
 assert.deepEqual(calls.map(call=>call.body.provider||'opensubtitles-public'),['opensubtitles-public','xunlei','shooter']);
 assert.equal(calls[1].body.subtitleContext.tmdbId,197346);
 calls[2].done(null,{items:[{fileId:3,provider:'shooter',release:'Shooter row',language:'zh',languageLabel:'中文字幕'}]});
 calls[1].done(null,{items:[{fileId:2,provider:'xunlei',release:'Xunlei row',language:'zh-TW',languageLabel:'繁体中文'}]});
 calls[0].done(null,{items:[{fileId:1,provider:'opensubtitles-public',release:'OpenSubtitles row',language:'zh'}]});
 assert.ok(results.list.innerHTML.indexOf('OpenSubtitles row')<results.list.innerHTML.indexOf('Xunlei row'));
 assert.ok(results.list.innerHTML.indexOf('OpenSubtitles row')<results.list.innerHTML.indexOf('Shooter row'));
 assert.match(results.list.innerHTML,/繁体中文 · 迅雷/);
 assert.match(results.list.innerHTML,/中文字幕 · 射手/);
});

test('supplemental subtitle providers include identified Chinese searches for a single TV episode only',()=>{
 for(const item of [
  {kind:'tv',originalLanguage:'en',season:1,episode:2,allowed:true},
  {kind:'tv',originalLanguage:'en',season:1},
  {kind:'tv',originalLanguage:'en',season:-1,episode:2},
  {kind:'tv',originalLanguage:'en',season:1,episode:0},
  {kind:'movie',originalLanguage:'zh-Hant'},
  {kind:'movie',originalLanguage:'en',language:'eng'},
  {kind:'movie',originalLanguage:''}
 ]){
  const calls=[],results=subtitleResults(),panel={querySelector:s=>s==='.subtitle-results'?results:null};
  const context={kind:item.kind,originalLanguage:item.originalLanguage,title:'Film',season:item.season,episode:item.episode};
  const player=Object.assign(Object.create(Player.prototype),{
   session:1,menuGeneration:0,menu:'subtitle-download',item:{title:'Film',subtitleContext:context},
   root:{querySelector:()=>panel},
   options:{escape:String,preferences:()=>({subtitleLanguages:item.language||'chi'}),request(p,m,b,done){const call={done,body:b,abort(){}};calls.push(call);return call;}}
  });
  player.searchSubtitles();
  assert.deepEqual(calls.map(call=>call.body.provider||'opensubtitles-public'),item.allowed
   ? ['opensubtitles-public','xunlei','shooter']
   : ['opensubtitles-public']);
 }
});

test('source priority preserves each provider order regardless of response order',()=>{
 for(const order of [[0,1],[1,0]]){
  const calls=[],results=subtitleResults(),panel={querySelector:s=>s==='.subtitle-results'?results:null};
  const player=Object.assign(Object.create(Player.prototype),{session:1,menuGeneration:0,menu:'subtitle-download',item:{title:'Film',subtitleContext:{title:'Film',imdbId:'tt0816692'}},root:{querySelector:()=>panel},options:{escape:String,preferences:()=>({subtitleLanguages:'en'}),request(p,m,b,done){const call={done,abort(){}};calls.push(call);return call;}}});
  player.searchSubtitles();
  for(const provider of order)calls[provider].done(null,{items:[1,2].map(id=>({fileId:id,release:(provider?'DB':'Open')+id,language:'en'})),matchMode:'imdb'});
  assert.deepEqual([...results.list.innerHTML.matchAll(/<strong>(.*?)<\/strong>/g)].map(m=>m[1]),['Open1','Open2','DB1','DB2']);
 }
});

test('late OpenSubtitles results preserve a focused supplementary row and its screen position',()=>{
 const calls=[],results=subtitleResults();let top=100;
 const anchor={getBoundingClientRect:()=>({top})};
 const scrollBody={scrollTop:200,offsetHeight:240,getBoundingClientRect:()=>({height:480})};
 const panel={querySelector:s=>s==='.subtitle-results'?results:s==='.menu-body'?scrollBody:null};
 const player=Object.assign(Object.create(Player.prototype),{session:1,menuGeneration:0,menu:'subtitle-download',item:{title:'Film',subtitleContext:{title:'Film',imdbId:'tt0816692'}},root:{querySelector:()=>panel},options:{escape:String,preferences:()=>({subtitleLanguages:'en'}),request(p,m,b,done){const call={done,abort(){}};calls.push(call);return call;}}});
 player.searchSubtitles();calls[1].done(null,{items:[{fileId:42,release:'DB',language:'en'}]});
 results.list.querySelector=()=>anchor;
 const insert=results.list.insertAdjacentHTML.bind(results.list);
 results.list.insertAdjacentHTML=(where,html)=>{assert.equal(where,'afterbegin');insert(where,html);top+=160;};
 calls[0].done(null,{items:[{fileId:1,release:'Open',language:'en'}]});
 assert.equal(scrollBody.scrollTop,280);assert.equal(results.list.querySelector(),anchor);
 assert.match(results.list.innerHTML,/data-choice="1".*Open/);assert.match(results.list.innerHTML,/data-choice="0".*DB/);
});

test('failure of either subtitle provider preserves other results and cancellation aborts both',()=>{
 for(const failed of [0,1]){
  const calls=[],results=subtitleResults(),panel={querySelector:s=>s==='.subtitle-results'?results:null};
  const player=Object.assign(Object.create(Player.prototype),{session:1,menuGeneration:0,menu:'subtitle-download',item:{title:'Film',subtitleContext:{title:'Film',imdbId:'tt0816692'}},root:{querySelector:()=>panel},options:{escape:String,preferences:()=>({subtitleLanguages:'en'}),request(p,m,b,done){const call={done,body:b,abort(){this.aborted=true;}};calls.push(call);return call;}}});
  player.searchSubtitles();
  calls[1-failed].done(null,{items:[{fileId:9,release:'Usable release',language:'en'}],matchMode:'imdb'});
  calls[failed].done(new Error('provider failed'));
  assert.match(results.innerHTML,/Usable release/);assert.match(results.innerHTML,/部分来源暂不可用/);assert.doesNotMatch(results.innerHTML,/loading-spinner/);
  player.searchSubtitles();const before=results.innerHTML;
  player.cancelSubtitleDownload();assert.equal(calls[2].aborted,true);assert.equal(calls[3].aborted,true);
  calls[2].done(null,{items:[{fileId:42,release:'late'}]});calls[3].done(new Error('late'));
  assert.equal(results.innerHTML,'');assert.notEqual(before,'');
 }
});

test('editing a subtitle title skips IMDb-only sources and downloads forward provider identity',()=>{
 const calls=[],results=subtitleResults(),panel={querySelector:s=>s==='.subtitle-results'?results:{value:'Different film'}};
 const player=Object.assign(Object.create(Player.prototype),{session:1,menuGeneration:0,menu:'subtitle-download',item:{title:'Film',subtitleContext:{title:'Film',imdbId:'tt0816692'}},root:{querySelector:()=>panel,querySelectorAll:()=>[]},options:{escape:String,preferences:()=>({subtitleLanguages:'en'}),request(p,m,b,done){const call={done,body:b,abort(){this.aborted=true;}};calls.push(call);return call;}}});
 player.searchSubtitles();assert.equal(calls.length,1);assert.equal(calls[0].body.query,'Different film');
 const label={innerHTML:'language',setAttribute(){},removeAttribute(){}},button={querySelector:()=>label,setAttribute(){},removeAttribute(){}};
 player.downloadSubtitle({fileId:42,provider:'subtitledb'},button);
 assert.equal(calls[0].aborted,true);assert.equal(calls[1].body.provider,'subtitledb');assert.equal(calls[1].body.fileId,42);
});

test('torrent opens prepare first and creates no native or HTML playback until ready',()=>{
 let ready,presented=0,closed=0;
 const player=Object.assign(Object.create(Player.prototype),{item:null,options:{currentFocus:()=> 'card-film',prepare:(item,queue,done)=>{ready=done;}},close(){closed++;},present(item,queue,focus){presented++;assert.equal(focus,'card-film');}});
 player.open({id:'film',torrentId:'hash'},[]);assert.equal(closed,1);assert.equal(presented,0);
 ready();assert.equal(presented,1);
 player.open({id:'local',source:'clip.mp4'},[]);assert.equal(presented,2);
});

test('icon controls retain accessible names and do not render text labels at rest', () => {
  const html = Player.prototype.button.call({}, 'player-toggle', '暂停', 'toggle');
  assert.match(html, /aria-label="暂停"/);
  assert.match(html, /<svg viewBox=/);
  assert.doesNotMatch(html, /player-control-hint| title=/);
});

test('playback failure moves focus to a horizontal retry/back action row', () => {
  const calls = [], player = Object.assign(Object.create(Player.prototype), {
    item: { id: 'online-source' }, model: { phase: 'playing', position: 12 }, runtime: {},
    clearScrub() {}, render() {}, showControls() {},
    options: { focus: id => { calls.push(id); return true; } }
  });
  player.event('failed', '解码失败');
  assert.equal(player.model.phase, 'failed');
  assert.deepEqual(calls, ['player-retry']);
  player.event('failed', '仍然失败');
  assert.deepEqual(calls, ['player-retry'], 'repeated failure updates must not steal focus');

  const retry = Player.prototype.errorActionButton.call(player, 'player-retry', '重新播放', 'retryPlay', 'retry');
  const back = Player.prototype.errorActionButton.call(player, 'player-error-close', '返回', 'back', 'close');
  for (const markup of [retry, back]) {
    assert.match(markup, /class="player-button focusable player-error-action"/);
    assert.match(markup, /<svg viewBox=/);
  }
  assert.match(retry, /aria-label="重新播放"[\s\S]*player-error-action-label">重新播放/);
  assert.match(back, /aria-label="返回"[\s\S]*player-error-action-label">返回/);
});

test('playback failure actions move horizontally and keep focus bounded vertically', () => {
  let focused = '';
  const retry = { disabled: false, getAttribute: () => 'player-retry' };
  const back = { disabled: false, getAttribute: () => 'player-error-close' };
  const error = { contains: node => node === retry || node === back, querySelectorAll: () => [retry, back] };
  const player = { root: { querySelector: selector => selector === '.player-error' ? error : null }, options: { focus: id => { focused = id; return true; } } };
  Player.prototype.moveFocus.call(player, retry, 'right'); assert.equal(focused, 'player-error-close');
  Player.prototype.moveFocus.call(player, back, 'left'); assert.equal(focused, 'player-retry');
  Player.prototype.moveFocus.call(player, retry, 'down'); assert.equal(focused, 'player-retry');
});

test('Media3 frame cover stays over the reused surface until its first frame or failure', () => {
  const cover = { hidden: false };
  const player = Object.assign(Object.create(Player.prototype), {
    native:true, item:{player:'media3'}, model:Model.create(), root:{querySelector:selector=>selector==='.player-frame-cover'?cover:null},
    runtime:{}, render(){}, save(){}, clearScrub(){}, showControls(){}, options:{focus(){}}
  });
  assert.equal(player.needsFrameCover(player.item),true);
  assert.equal(player.needsFrameCover({player:'mpv'}),false);
  assert.equal(player.needsFrameCover({player:'media3',torrentId:'hash'}),false);
  player.setFrameCover(true); assert.equal(cover.hidden, false);
  player.event('first-frame'); assert.equal(cover.hidden, true);
  cover.hidden=false;player.model=Model.create();
  player.event('failed','codec error');
  assert.equal(cover.hidden, true);
});

test('Media3 diagnostics expose HDR path facts without media URLs or request headers', () => {
  const prior = window.FlickTVApp;
  window.FlickTVApp = { playbackDiagnostics: () => JSON.stringify({
    available:true,device:'NVIDIA SHIELD',android:'11',displayHdrTypes:['HDR10','HLG'],hdrSignalKnown:true,hdrSignalActive:true,sourceHdrHint:true,sourceFormat:'HLS',
    video:{mime:'video/hevc',codec:'HEVC Main 10',width:3832,height:1600,frameRate:23.976,colorSpace:'BT.2020',colorRange:'Limited',colorTransfer:'PQ (ST 2084)',hdrStaticInfo:true},
    videoDecoder:'OMX.Nvidia.h265.decode',decoderCandidates:[{name:'OMX.Nvidia.h265.decode',hardware:true}],surface:'SurfaceView',surfaceGeneration:4,firstFrame:true,state:'playing',positionMs:60000,bufferedMs:4000,
    audio:{encoding:'AAC',offload:false,tunneling:false},error:''
  }) };
  const player = Object.assign(Object.create(Player.prototype), { native:true, model:{phase:'playing'}, options:{escape:String} });
  try {
    const rows = player.diagnosticRows();
    assert.ok(rows.some(row => row[0] === '显示设备支持' && row[1] === 'HDR10、HLG'));
    assert.ok(rows.some(row => row[0] === '当前视频信号' && row[1] === 'HDR · PQ / HLG'));
    assert.ok(rows.some(row => row[0] === '色彩信息' && /PQ/.test(row[1])));
    assert.ok(rows.some(row => row[0] === '视频输出' && /SurfaceView/.test(row[1]) && /表面 #/.test(row[1])));
    const html = player.diagnosticMarkup();
    assert.match(html, /player-diagnostic-row/);
    assert.doesNotMatch(html, /https?:\/\/|cookie|authorization/i);
    window.FlickTVApp.playbackDiagnostics = () => JSON.stringify({available:true,android:'6.0 (API 23)',displayHdrTypes:[],displayHdrStatus:'Android API 23 无法枚举 HDR 能力；视频仍通过 SurfaceView 直出',surface:'SurfaceView',video:{},audio:{}});
    assert.ok(player.diagnosticRows().some(row => row[0] === '显示设备支持' && /SurfaceView 直出/.test(row[1])));
  } finally { window.FlickTVApp = prior; }
});

test('diagnostics reading region scrolls first and then moves focus to copy action', () => {
  let focused = '';
  const copy = { disabled:false, getAttribute:()=> 'diagnostics-copy' };
  const body = { scrollTop:70, scrollHeight:270, clientHeight:200, getAttribute:()=> 'menu-content' };
  const panel = { querySelector:selector=>selector==='[data-focus="diagnostics-copy"]'?copy:null };
  const player = { menu:'playback-diagnostics', root:{querySelector:()=>panel}, options:{focus:id=>{focused=id;return true;}} };
  Player.prototype.moveFocus.call(player,body,'down');
  assert.equal(focused,'diagnostics-copy');
});

test('the explicit playback focus route connects the timeline and control row', () => {
  let focused = '';
  const make = id => ({ disabled: false, offsetWidth: 1, offsetHeight: 1, getAttribute: () => id });
  const rewind = make('player-rewind'), toggle = make('player-toggle'), forward = make('player-forward');
  const seek = make('player-seek'), close = make('player-close');
  const controls = { contains: node => [rewind, toggle, forward].includes(node), querySelectorAll: () => [rewind, toggle, forward] };
  const root = { querySelector: selector => ({ '.player-seek': seek, '.player-controls': controls, '[data-focus="player-close"]': close, '.player-error': null })[selector] };
  const player = { root, menu: '', options: { focus: id => { focused = id; return true; } } };
  Player.prototype.moveFocus.call(player, toggle, 'right');
  assert.equal(focused, 'player-forward');
  Player.prototype.moveFocus.call(player, forward, 'up');
  assert.equal(focused, 'player-seek');
  Player.prototype.moveFocus.call(player, seek, 'down');
  assert.equal(focused, 'player-toggle');
});
test('an Android timeline has a bounded Up route when its header close button is absent',()=>{
 let focused='unchanged';const seek={};const toggle={getAttribute:()=> 'player-toggle'};
 const controls={contains:node=>node===toggle};
 const player={menu:'',root:{querySelector:s=>s==='.player-seek'?seek:s==='.player-controls'?controls:null},options:{focus:id=>{focused=id;return true;}}};
 Player.prototype.moveFocus.call(player,seek,'up');assert.equal(focused,'unchanged');
 seek.disabled=true;Player.prototype.moveFocus.call(player,toggle,'up');assert.equal(focused,'player-toggle');
});

test('Android menus start on an action and Back closes menu then player; browser keeps Close',()=>{
 const first={getAttribute:()=> 'speed-0.5'},panel={hidden:true,innerHTML:'',querySelector:()=>first};let focused='',closed=0;
 const player=Object.assign(Object.create(Player.prototype),{android:true,item:{id:'clip'},menu:'',menuGeneration:0,model:{speed:1},root:{querySelector:()=>panel},options:{focus:id=>focused=id,persistPreferences(){}},bindMenu(){},showControls(){},close(){closed++;}});
 player.showMenu('speed');assert.equal(focused,'speed-0.5');assert.doesNotMatch(panel.innerHTML,/data-player-action="menu-close"/);
 player.back();assert.equal(panel.hidden,true);assert.equal(closed,0);player.back();assert.equal(closed,1);
 player.android=false;assert.match(player.menuHTML('速度',''),/data-player-action="menu-close"/);
});

test('online More menu omits current-film button and retains torrent playlist',()=>{
 for (const android of [true,false]) {
  for (const kind of ['movie','tv']) {
   const first={getAttribute:()=> 'menu-audio'},panel={hidden:true,innerHTML:'',querySelector:()=>first};
   const player=Object.assign(Object.create(Player.prototype),{android,item:{id:'clip',onlinePlayback:{},subtitleContext:{kind,tmdbId:42,season:1,episode:1},player:'media3'},native:true,queue:[{id:'clip'}],menu:'',menuGeneration:0,model:{},root:{querySelector:()=>panel},options:{focus(){},escape:String},bindMenu(){},showControls(){}});
   player.showMenu('more');
   assert.doesNotMatch(panel.innerHTML,/data-focus="menu-current-movie"|data-focus="menu-queue"|当前影片/);
   assert.match(panel.innerHTML,/data-focus="menu-audio"/);
   assert.match(panel.innerHTML,/data-focus="menu-chapters"/);
   assert.match(panel.innerHTML,/data-focus="menu-playback-diagnostics"/);
   assert.match(panel.innerHTML,/data-focus="menu-repeat"/);
   assert.equal(player.isEpisodePlayback(),kind==='tv');
   player.item.onlinePlayback=null;player.item.torrentId='hash';player.queue.push({id:'next'});
   player.showMenu('more');
   assert.match(panel.innerHTML,/data-focus="menu-queue"/);
   assert.match(panel.innerHTML,/播放列表 · 2 个视频/);
  }
 }
});

test('an Android menu without actions has a focused reading region that scrolls with the remote',()=>{
 const attrs={},body={scrollTop:0,clientHeight:200,classList:{add(){}},setAttribute:(k,v)=>attrs[k]=v,getAttribute:k=>attrs[k]};
 const panel={hidden:true,innerHTML:'',querySelector:s=>s==='.menu-body'?body:null};let focused='';
 const player=Object.assign(Object.create(Player.prototype),{android:true,item:{id:'clip'},chapters:[],menu:'',menuGeneration:0,root:{querySelector:()=>panel},options:{focus:id=>focused=id},bindMenu(){},showControls(){}});
 player.showMenu('chapters');assert.equal(focused,'menu-content');player.moveFocus(body,'down');assert.equal(body.scrollTop,120);
});
test('episode chooser focus moves across seasons and down the episode list',()=>{
 const ids=[],node=id=>({disabled:false,getAttribute:name=>name==='data-focus'?id:null});
 const s1=node('episode-season-1'),s2=node('episode-season-2'),e1=node('episode-pick-0'),e2=node('episode-pick-1');
 s2.getAttribute=name=>name==='data-focus'?'episode-season-2':name==='aria-pressed'?'true':null;
 const panel={querySelectorAll(selector){return selector==='[data-episode-season]'?[s1,s2]:selector==='[data-episode-choice]'?[e1,e2]:[];},
  querySelector(selector){return selector==='[data-episode-season][aria-pressed="true"]'?s2:null;}};
 const player={menu:'episodes',root:{querySelector:()=>panel},options:{focus:id=>{ids.push(id);return true;}}};
 Player.prototype.moveFocus.call(player,s1,'right');assert.equal(ids.pop(),'episode-season-2');
 Player.prototype.moveFocus.call(player,s2,'down');assert.equal(ids.pop(),'episode-pick-0');
 Player.prototype.moveFocus.call(player,e1,'down');assert.equal(ids.pop(),'episode-pick-1');
 Player.prototype.moveFocus.call(player,e1,'up');assert.equal(ids.pop(),'episode-season-2');
});

test('episode chooser identifies the current episode as the initial focus target',()=>{
 const active={getAttribute:name=>name==='data-focus'?'episode-pick-117':null};
 const panel={querySelector:selector=>selector==='[data-episode-choice][aria-current="true"]'?active:null};
 assert.equal(Player.prototype.currentEpisodeMenuFocus.call({},panel),'episode-pick-117');
 assert.equal(Player.prototype.currentEpisodeMenuFocus.call({}, {querySelector:()=>null}),'');
});

test('reopening the episode picker resets the season to the currently playing episode',()=>{
 const current={id:'online-tv-42-s3-e117',subtitleContext:{kind:'tv',season:3,episode:117},onlinePlayback:{}};
 const currentChoices=[{id:current.id}],otherChoices=[{id:'online-tv-42-s2-e4'}];let shown='';
 const player=Object.assign(Object.create(Player.prototype),{item:current,episodeMenuSeason:2,episodeQueueCache:{2:{choices:otherChoices,queue:otherChoices},3:{choices:currentChoices,queue:currentChoices}},
  showMenu:name=>{shown=name;}});
 player.openEpisodeMenu();
 assert.equal(shown,'episodes');assert.equal(player.episodeMenuSeason,3);assert.equal(player.episodeMenuChoices,currentChoices);assert.equal(player.episodeMenuFocusCurrent,true);
});

test('TV episode control is a standalone accessible icon button',()=>{
 const html=Player.prototype.button.call({},'player-episodes','选集','episodes');
 assert.match(html,/data-focus="player-episodes"/);assert.match(html,/aria-label="选集"/);assert.match(html,/data-icon="episodes"/);assert.match(html,/<svg viewBox=/);
});

test('remote size adjustment updates preview, value, fill and visible subtitles together',()=>{
 const prior=global.document;const prefs={subtitleSize:28},label={},preview={style:{}},fill={style:{}},events=[];
 const input={tagName:'INPUT',type:'range',min:16,max:56,step:1,value:28,setAttribute(k,v){this[k]=v;},dispatchEvent(){player.updateSubtitleSize(this);}};
 const player=Object.assign(Object.create(Player.prototype),{item:{id:'clip'},menu:'subtitles',model:{position:5},root:{querySelector:s=>({'[data-subtitle-size-value]':label,'[data-subtitle-size-preview]':preview,'[data-subtitle-size-fill]':fill})[s]||null},options:{preferences:()=>prefs},overlay:{configure:(c,s)=>events.push(s),update:t=>events.push(t)},showControls(){}});
 global.document={activeElement:input,createEvent:()=>({initEvent(){}})};
 try {player.key(22);assert.equal(prefs.subtitleSize,29);assert.equal(preview.style.fontSize,'29px');assert.equal(label.textContent,29);assert.equal(input['aria-valuetext'],'29');assert.equal(fill.style.width,'32.5%');assert.deepEqual(events,[29,5]);input.value=56;player.key(22);assert.equal(prefs.subtitleSize,56);}
 finally {global.document=prior;}
});

test('volume remote adjustments keep focus, clamp limits and synchronize native feedback without resending it',()=>{
 const prior=global.document,events={},classes=new Set(),commands=[],label={},fill={style:{}};
 const input={tagName:'INPUT',type:'range',min:0,max:100,step:1,value:100,setAttribute(k,v){this[k]=v;},addEventListener:(name,fn)=>events[name]=fn,dispatchEvent(){events.input.call(this);}};
 const control={classList:{add:name=>classes.add(name),remove:name=>classes.delete(name)}};
 const panel={querySelectorAll:()=>[],querySelector:s=>({'#menu-volume':input,'[data-volume-control]':control})[s]||null};
 const player=Object.assign(Object.create(Player.prototype),{item:{id:'clip'},menu:'audio',runtime:{volume:100},model:Model.create(),
  root:{querySelector:s=>({'.player-menu':panel,'#menu-volume':input,'[data-volume-value]':label,'[data-volume-fill]':fill})[s]||null},
  command:(...args)=>commands.push(args),showControls(){},render(){}});
 global.document={activeElement:input,createEvent:()=>({initEvent(){}})};
 try {
  player.bindMenu();assert.deepEqual(commands,[]);events.focus();assert.equal(classes.has('is-volume-focused'),true);
  player.key(21);assert.equal(input.value,99);assert.equal(label.textContent,'99%');assert.equal(fill.style.width,'99%');assert.equal(input['aria-valuetext'],'99%');assert.deepEqual(commands.at(-1),['volume',99]);assert.equal(player.runtime.volume,99);
  input.value=0;player.key(21);assert.equal(input.value,0);assert.equal(label.textContent,'0%');
  input.value=100;player.key(22);assert.equal(input.value,100);
  const count=commands.length;player.event('volume',37);assert.equal(input.value,37);assert.equal(label.textContent,'37%');assert.equal(fill.style.width,'37%');assert.equal(commands.length,count);assert.equal(document.activeElement,input);
  events.blur();assert.equal(classes.has('is-volume-focused'),false);
 } finally {global.document=prior;}
});

test('Media3 remote volume keys adjust player gain, report feedback and leave other playback paths alone',()=>{
 const commands=[],messages=[];
 const player=Object.assign(Object.create(Player.prototype),{
  item:{id:'online-hexa',player:'media3'},native:true,menu:'',model:{volume:100,muted:false},runtime:{volume:100,muted:false},
  root:{querySelector:()=>null},command:(...args)=>commands.push(args),render(){},showControls(){},options:{toast:message=>messages.push(message)}
 });
 assert.equal(player.key(25),true);assert.equal(player.model.volume,90);assert.equal(player.runtime.volume,90);assert.deepEqual(commands.at(-1),['volume',90]);
 for(let i=0;i<30;i++)player.key(25);assert.equal(player.model.volume,0);
 player.model.muted=true;player.runtime.muted=true;player.key(24);
 assert.equal(player.model.volume,10);assert.equal(player.model.muted,false);assert.deepEqual(commands.slice(-2),[['mute',false],['volume',10]]);
 assert.ok(messages.includes('音量 90%'));
 player.item={id:'torrent',torrentId:'hash'};const before=commands.length;assert.equal(player.key(25),false);assert.equal(commands.length,before);
 player.item={id:'html',player:'html'};assert.equal(player.key(24),false);
});

test('native Media3 volume-key feedback updates the player and visible OSD without sending another command',()=>{
 const messages=[],renders=[];
 const player=Object.assign(Object.create(Player.prototype),{item:{id:'online-hexa',player:'media3'},menu:'',model:Model.create(),runtime:{volume:100,muted:false},
  root:{querySelector:()=>null},render(){renders.push('render');},showControls(){renders.push('controls');},options:{toast:message=>messages.push(message)}});
 player.event('volume-key',JSON.stringify({volume:60,muted:false}));
 assert.equal(player.model.volume,60);assert.equal(player.runtime.volume,60);assert.equal(player.model.muted,false);
 assert.ok(messages.includes('音量 60%'));assert.deepEqual(renders,['render','controls']);
 player.event('volume-key',JSON.stringify({volume:60,muted:true}));
 assert.equal(player.model.muted,true);assert.ok(messages.includes('已静音'));
});

test('PGS selection requests native image rendering and can be turned off', () => {
  const commands = [];
  const player = Object.assign(Object.create(Player.prototype), {
    subtitleTracks: [{ id: 7, image: true, language: 'eng' }],
    overlay: { clear() {}, configure() {} },
    command: (name, value) => commands.push([name, value]),
    options: { preferences: () => ({ subtitleSize: 28 }) },
    closeMenu() {}, render() {}
  });
  Player.prototype.menuAction.call(player, 'embedded-subtitle-7');
  assert.deepEqual(commands.pop(), ['subtitle', { id: 7, image: true }]);
  assert.equal(player.activeImageSubtitleId, 7);
  assert.equal(player.subtitleName, 'eng · PGS');
  Player.prototype.menuAction.call(player, 'embedded-subtitle-off');
  assert.deepEqual(commands.pop(), ['subtitle', { id: -1, image: false }]);
  assert.equal(player.activeImageSubtitleId, null);
});

test('embedded text selection passes its language to translation and PGS clears it',()=>{
 const resets=[];
 const player=Object.assign(Object.create(Player.prototype),{
  subtitleTracks:[{id:2,language:'zho',image:false},{id:3,language:'eng',image:true}],
  translator:{reset:(...args)=>resets.push(args)},overlay:{clear(){},configure(){}},
  command(){},options:{preferences:()=>({subtitleSize:28})},closeMenu(){},render(){}
 });
 player.menuAction('embedded-subtitle-2');assert.deepEqual(resets.at(-1),['embedded:2',[],'zho',true]);
 player.menuAction('embedded-subtitle-3');assert.deepEqual(resets.at(-1),['',[]]);
});

test('reselecting an embedded track or off preserves the overlay and translation; another track still switches',()=>{
 const commands=[],resets=[];let clears=0;
 const player=Object.assign(Object.create(Player.prototype),{
  subtitleTracks:[{id:2,language:'eng'},{id:3,language:'zho'}],
  model:{position:2},translator:{reset:(...args)=>resets.push(args)},overlay:{clear(){clears++;},configure(){},update(){}},
  command:(...args)=>commands.push(args),options:{preferences:()=>({subtitleSize:28})}
 });
 player.selectEmbeddedSubtitle(2,false);player.translator.cues=[{start:1,end:4,text:'visible'}];
 player.selectEmbeddedSubtitle(2,true);
 assert.equal(commands.length,1);assert.equal(resets.length,1);assert.equal(clears,1);assert.equal(player.subtitleChosen,true);assert.equal(player.autoSubtitleSelection,null);
 assert.equal(player.translator.cues[0].text,'visible');assert.equal(player.subtitleTracks[0].selected,true);
 player.overlay.visible=false;player.selectEmbeddedSubtitle(2,true);assert.equal(player.overlay.visible,true);assert.equal(commands.length,1);assert.equal(clears,1);
 player.selectEmbeddedSubtitle(3,true);assert.equal(commands.length,2);assert.equal(clears,2);assert.equal(player.subtitleTracks[1].selected,true);
 player.selectEmbeddedSubtitle('off',true);player.selectEmbeddedSubtitle('off',true);
 assert.equal(commands.length,3);assert.equal(clears,3);assert.ok(player.subtitleTracks.every(t=>!t.selected));
});

test('remote interaction resets the hide timer without pinning controls forever', () => {
  const time = Date.now;
  let now = 10000,hidden=0;
  Date.now=()=>now;
  try {
    const player=Object.assign(Object.create(Player.prototype),{
      item:{id:'clip'},model:{firstFrame:true,paused:false,phase:'playing',position:1,lastMoveAt:now},
      menu:'',hiddenControls:false,controlsAt:0,posterSaved:true,historyAt:now,
      root:{classList:{remove(){}},querySelector:()=>null},
      options:{preferences:()=>({autohide:true,subtitleSize:28})},
      hideControls(){hidden++;this.hiddenControls=true;}
    });
    player.key(22);now+=2999;player.tick();assert.equal(hidden,0);
    now+=2;player.tick();assert.equal(hidden,1);
    player.hiddenControls=false;player.menu='subtitle-download';now+=5000;player.tick();assert.equal(hidden,1);
    player.menu='';player.model.paused=true;player.tick();assert.equal(hidden,1);
    player.model.paused=false;player.model.phase='buffering';player.tick();assert.equal(hidden,2);
  }finally{Date.now=time;}
});
test('subtitle selection has no network request; download uses its own icon and menu', () => {
  const panel={hidden:true,innerHTML:''};let searches=0;
  const player=Object.assign(Object.create(Player.prototype),{
    menu:'',menuGeneration:0,subtitleTracks:[{id:1}],downloadedSubtitles:[],item:{title:'Sintel'},
    overlay:{visible:true,delay:0},root:{querySelector:()=>panel},
    options:{escape:String,focus(){},preferences:()=>({subtitleSize:28,subtitleLanguages:'zh,en'})},trackLabel:()=> '英语',
    bindMenu(){},showControls(){},searchSubtitles(){searches++;}
  });
  player.showMenu('subtitles');assert.equal(searches,0);assert.doesNotMatch(panel.innerHTML,/subtitle-query/);
  assert.match(panel.innerHTML,/内置字幕/);assert.doesNotMatch(panel.innerHTML,/种子内置字幕/);
  player.showMenu('subtitle-download');assert.equal(searches,1);assert.match(panel.innerHTML,/subtitle-query/);
  const selection=player.button('selection','选择字幕','subtitles'),download=player.button('download','下载字幕','subtitle-download');
  assert.match(selection,/data-icon="subtitles"/);assert.match(download,/data-icon="subtitleDownload"/);
  assert.match(download,/aria-label="下载字幕"/);assert.doesNotMatch(download,/player-control-hint| title=/);
});

test('subtitle selection groups only real tracks, distinguishes selection, and opens on the active subtitle', () => {
  const panel={hidden:true,innerHTML:''};let focused='';
  const player=Object.assign(Object.create(Player.prototype),{
    menu:'',menuGeneration:0,subtitleTracks:[{id:7,cached:true,selected:true}],downloadedSubtitles:[{id:'ext',name:'External English'}],item:{title:'Fixture'},
    overlay:{visible:true,delay:0},externalSubtitleActive:true,activeDownloadId:'ext',
    root:{querySelector:()=>panel},options:{escape:String,focus:id=>focused=id,preferences:()=>({subtitleLanguages:'eng',subtitleSize:28})},
    trackLabel:()=> '内置英语',bindMenu(){},showControls(){}
  });
  player.showMenu('subtitles');
  assert.ok(panel.innerHTML.indexOf('关闭字幕')<panel.innerHTML.indexOf('aria-label="内置字幕"'));
  assert.ok(panel.innerHTML.indexOf('aria-label="内置字幕"')<panel.innerHTML.indexOf('aria-label="已下载字幕"'));
  assert.match(panel.innerHTML,/data-player-action="cached-subtitle-7"[^>]*aria-pressed="false"/);
  assert.match(panel.innerHTML,/data-player-action="downloaded-subtitle-0"[^>]*aria-pressed="true"/);
  assert.equal(focused,'downloaded-subtitle-0');
  player.subtitleTracks=[];player.downloadedSubtitles=[];player.externalSubtitleActive=false;
  player.showMenu('subtitles');
  assert.doesNotMatch(panel.innerHTML,/aria-label="(?:内置字幕|已下载字幕)"/);
  assert.match(panel.innerHTML,/暂无可选字幕/);
  assert.equal(focused,'embedded-subtitle-off');
});

test('cached embedded subtitle remains selected despite external rendering and hidden overlay', () => {
  const panel={hidden:true,innerHTML:''};let focused='';
  const player=Object.assign(Object.create(Player.prototype),{
    menu:'',menuGeneration:0,subtitleTracks:[{id:7,cached:true,selected:true},{id:8,cached:true,selected:false}],downloadedSubtitles:[{id:'ext',name:'External English'}],item:{title:'Fixture',torrentId:'a'.repeat(40)},
    overlay:{visible:false,delay:0},cachedSubtitleTrack:7,externalSubtitleActive:true,activeDownloadId:null,subtitleName:'内置英语',
    root:{querySelector:()=>panel},options:{escape:String,focus:id=>{focused=id;return true;},preferences:()=>({subtitleLanguages:'eng',subtitleSize:28})},
    trackLabel:()=> '内置英语',bindMenu(){},showControls(){}
  });
  player.showMenu('subtitles');
  assert.match(panel.innerHTML,/data-player-action="cached-subtitle-7"[^>]*aria-pressed="true"/);
  assert.match(panel.innerHTML,/data-player-action="cached-subtitle-8"[^>]*aria-pressed="false"/);
  assert.match(panel.innerHTML,/data-player-action="downloaded-subtitle-0"[^>]*aria-pressed="false"/);
  assert.match(panel.innerHTML,/data-player-action="embedded-subtitle-off"[^>]*aria-pressed="false"/);
  assert.match(panel.innerHTML,/取消当前字幕选择/);assert.match(panel.innerHTML,/恢复显示已选字幕/);
  assert.equal((panel.innerHTML.match(/class="selection-icon"/g)||[]).length,1);assert.equal(focused,'cached-subtitle-7');
  assert.equal(player.showMenu('subtitles',true),false,'no identical DOM rebuild on passive refresh');
  player.cachedSubtitleTrack=8;player.showMenu('subtitles');assert.equal(focused,'cached-subtitle-8');
  assert.match(panel.innerHTML,/data-player-action="cached-subtitle-8"[^>]*aria-pressed="true"/);
  player.cachedSubtitleTrack=null;player.externalSubtitleActive=false;player.subtitleName='';player.subtitleTracks=[];player.showMenu('subtitles');
  assert.match(panel.innerHTML,/data-player-action="embedded-subtitle-off"[^>]*aria-pressed="true"/);assert.equal(focused,'embedded-subtitle-off');
});

test('identified videos only ask for language and send IMDb episode context without keyword input', () => {
  const results=subtitleResults(),panel={hidden:true,innerHTML:'',querySelector:s=>s==='.subtitle-results'?results:null};
  const requests=[];
  const prefs={subtitleLanguages:'zh,en',subtitleSize:28};
  const player=Object.assign(Object.create(Player.prototype),{
    session:1,menu:'',menuGeneration:0,item:{title:'Episode',subtitleContext:{kind:'tv',imdbId:'tt0903747',title:'Breaking Bad',season:1,episode:2}},
    root:{querySelector:()=>panel},options:{escape:String,focus(){},preferences:()=>prefs,request:(path,method,body)=>requests.push({path,body})},
    bindMenu(){},showControls(){}
  });
  player.action('subtitle-download');
  assert.equal(requests.length,0);assert.match(panel.innerHTML,/简体中文/);assert.match(panel.innerHTML,/英语/);assert.doesNotMatch(panel.innerHTML,/<input/);
  player.menuAction('subtitle-language-chi');
  assert.doesNotMatch(panel.innerHTML,/<input/);assert.match(panel.innerHTML,/Breaking Bad · S1E2/);
  assert.equal(requests.length,2);assert.equal(requests[0].body.languages,'chi');assert.equal(requests[0].body.subtitleContext.imdbId,'tt0903747');assert.equal(requests[0].body.subtitleContext.episode,2);
  assert.equal(requests[1].body.provider,'subtitledb');assert.equal(requests[1].body.subtitleContext.episode,2);
});

test('subtitle settings has one direct icon and retains its own return focus', () => {
  const panel={hidden:true,innerHTML:''};let focused='',searches=0;
  const player=Object.assign(Object.create(Player.prototype),{
    menu:'',menuGeneration:0,item:{id:'episode'},root:{querySelector:s=>s==='.player-menu'?panel:null},
    translator:{mode:'bilingual',target:'zh',status:()=>''},overlay:{delay:0},
    options:{escape:String,focus:id=>focused=id,preferences:()=>({subtitleLanguages:'eng',subtitleSize:31,subtitleOrder:'original-first'})},bindMenu(){},showControls(){},searchSubtitles(){searches++;}
  });
  const icon=player.button('settings','字幕设置','subtitle-settings');
  assert.match(icon,/data-icon="subtitleSettings"/);assert.match(icon,/<svg viewBox="0 0 24 24"/);assert.match(icon,/M10 9H8.*M18 9h-2/);assert.doesNotMatch(icon,/<text|>CC</);assert.match(icon,/aria-label="字幕设置"/);assert.doesNotMatch(icon,/title=|player-control-hint/);
  player.action('subtitle-settings');
  assert.equal(player.menuReturnFocus,'player-subtitle-settings');
  for(const text of ['字幕语言：英语','字幕大小：31','字幕翻译：双语字幕','翻译为：简体中文','原文在上 · 译文在下'])assert.ok(panel.innerHTML.includes(text),text);
  assert.ok(panel.innerHTML.indexOf('aria-label="字幕显示"')<panel.innerHTML.indexOf('data-focus="subtitle-setting-delay"'));
  assert.ok(panel.innerHTML.indexOf('data-focus="subtitle-setting-delay"')<panel.innerHTML.indexOf('aria-label="字幕翻译"'));
  assert.ok(panel.innerHTML.indexOf('data-focus="translation-retry"')<panel.innerHTML.indexOf('data-subtitle-preferences-status'));
  assert.equal(focused,'subtitle-setting-language');
  assert.equal(searches,0);
  player.options.persistPreferences=()=>{};player.closeMenu();assert.equal(focused,'player-subtitle-settings');
});

test('changing subtitle order updates the overlay without restarting translation or losing preferences',()=>{
  const prefs={subtitleOrder:'original-first'},orders=[];let focused='';
  const player=Object.assign(Object.create(Player.prototype),{options:{preferences:()=>prefs,focus:id=>focused=id},overlay:{setOrder:order=>orders.push(order)},showMenu(){}});
  player.menuAction('translation-order-translation-first');assert.equal(prefs.subtitleOrder,'translation-first');assert.deepEqual(orders,['translation-first']);assert.equal(focused,'subtitle-setting-order');
  player.menuAction('translation-order-original-first');assert.equal(prefs.subtitleOrder,'original-first');
});

test('embedded buffer events accept only the selected text track and never replace native originals', () => {
  const received=[],originals=[];
  const player=Object.assign(Object.create(Player.prototype),{
    item:{id:'film'},externalSubtitleActive:false,model:{position:8},
    overlay:{delay:0,setLiveText:(text)=>originals.push(text)},
    translator:{document:'embedded:2',append:c=>received.push(c),tick() {}}
  });
  player.event('subtitle-buffer',JSON.stringify({trackId:1,cues:[{start:1,end:9,text:'wrong'}]}));
  assert.equal(received.length,0);
  player.event('subtitle-buffer',JSON.stringify({trackId:2,cues:[{start:6,end:9,text:'right'}]}));
  player.event('subtitle-cue',JSON.stringify({trackId:2,start:6,end:9,text:'original'}));
  assert.equal(received.length,2);assert.deepEqual(originals,['original']);
  player.externalSubtitleActive=true;
  player.event('subtitle-buffer',JSON.stringify({trackId:2,cues:[{start:6,end:9,text:'stale'}]}));
  player.event('subtitle-cue',JSON.stringify({trackId:2,start:6,end:9,text:'stale'}));
  assert.equal(received.length,2);assert.deepEqual(originals,['original']);
});

test('online headers and HDR hint reach Media3 while torrent playback keeps the mpv bridge',()=>{
 const old=window.FlickTVApp,calls=[];
 window.FlickTVApp={openSourceSession:(...args)=>calls.push(['mpv',...args]),openSourceSessionWithOptions:(...args)=>calls.push(['media3',...args])};
 const p=Object.assign(Object.create(Player.prototype),{session:7,item:{player:'media3',format:'hls',hdr:true,headers:{Referer:'https://source.invalid/movie/1'}},event:(...args)=>calls.push(args)});
 try{
  assert.equal(p.openNative('https://source.invalid/stream','Title',12),true);assert.equal(calls[0][0],'media3');assert.equal(JSON.parse(calls[0][5]).headers.Referer,'https://source.invalid/movie/1');assert.equal(JSON.parse(calls[0][5]).hdr,true);
  p.item.torrentId='torrent';p.openNative('/api/torrent/media/torrent','Torrent',0);assert.equal(calls[1][0],'mpv');assert.equal(calls[1].length,5);
  delete p.item.torrentId;delete window.FlickTVApp.openSourceSessionWithOptions;assert.equal(p.openNative('https://source.invalid/stream','Title',0),false);assert.equal(calls[2][0],'failed');
 }finally{window.FlickTVApp=old;}
});

test('quality icon is accessible and does not show a tooltip',()=>{
 const html=Player.prototype.button.call({},'player-quality','清晰度','quality');
 assert.match(html,/data-icon="quality"/);assert.match(html,/aria-label="清晰度"/);assert.match(html,/<svg/);assert.doesNotMatch(html,/title=/);
});

test('quality menu sorts native video formats and chooses a fixed track without reopening playback',()=>{
 const first={getAttribute:()=> 'quality-auto'},panel={hidden:true,innerHTML:'',querySelector:()=>first};let focused='',closed=0;const commands=[];
 const p=Object.assign(Object.create(Player.prototype),{native:true,android:true,item:{player:'media3'},videoResolution:'640 × 266',videoTracks:[{id:1,width:640,height:360,bitrate:800000},{id:3,width:1920,height:1080,bitrate:5000000},{id:2,width:1280,height:720,bitrate:3000000}],qualitySelection:-1,menu:'',menuGeneration:0,model:{position:240},root:{querySelector:()=>panel},options:{escape:String,focus:id=>{focused=id;return true}},bindMenu(){},showControls(){},closeMenu(){closed++},command:(...args)=>commands.push(args),open(){assert.fail('quality change restarted playback')}});
 p.showMenu('quality');assert.match(panel.innerHTML,/当前画面/);assert.match(panel.innerHTML,/640 × 266/);assert.ok(panel.innerHTML.indexOf('1080p')<panel.innerHTML.indexOf('720p'));assert.equal(focused,'quality-auto');assert.match(panel.innerHTML,/<button[^>]*data-focus="quality-auto"[^>]*aria-pressed="true"[^>]*>[\s\S]*?<svg class="selection-icon"/);assert.doesNotMatch(panel.innerHTML,/aria-label="[^"]*<|✓/);
 p.menuAction('quality-3');assert.deepEqual(commands,[['quality',3]]);assert.equal(p.model.position,240);assert.equal(closed,1);
 p.menuAction('quality-auto');assert.deepEqual(commands[1],['quality',-1]);
 p.menuAction('quality-99');assert.equal(commands.length,2);
 p.qualitySelection=3;p.showMenu('quality');assert.match(panel.innerHTML,/<button[^>]*data-focus="quality-3"[^>]*aria-pressed="true"[^>]*>[\s\S]*?1080p · 1920 × 1080[\s\S]*?<svg class="selection-icon"/);
 p.videoTracks=[{id:1,width:1280,height:720}];p.showMenu('quality');assert.match(panel.innerHTML,/仅提供这一种画质/);assert.doesNotMatch(panel.innerHTML,/data-player-action="quality-/);
});

test('quality tier accounts for cropped movie images',()=>{
 assert.equal(Model.qualityLabel({width:1920,height:1000}),'1080p');assert.equal(Model.qualityLabel({width:1280,height:534}),'720p');assert.equal(Model.qualityLabel({width:640,height:266}),'360p');
});

test('desktop HLS quality selection uses parsed levels and the auto ladder',()=>{
 const calls=[],player=Object.assign(Object.create(Player.prototype),{desktop:true,hls:{currentLevel:-1,levels:[{width:1920,height:1080,bitrate:5000000},{width:1280,height:720,bitrate:2400000}]},qualitySelection:-1,refreshQualityMenu(){calls.push(this.qualitySelection);},command(name,value){calls.push([name,value]);}});
 assert.equal(Player.prototype.setDesktopQuality.call(player,0),true);
 assert.equal(player.hls.currentLevel,0);
 assert.equal(player.qualitySelection,0);
 assert.deepEqual(calls,[0]);
 assert.equal(Player.prototype.setDesktopQuality.call(player,-1),true);
 assert.equal(player.hls.currentLevel,-1);
 const web=Object.assign(Object.create(Player.prototype),{desktop:false,hls:null});
 assert.equal(Player.prototype.setDesktopQuality.call(web,1),false);
});

test('Android PiP is removed, desktop mini keeps the independent SVG window control',()=>{
 const fs=require('node:fs'),source=fs.readFileSync(__dirname+'/player.js','utf8');
 const java=fs.readFileSync(__dirname+'/../android/app/src/main/java/tv/flick/local/MainActivity.java','utf8');
 const manifest=fs.readFileSync(__dirname+'/../android/app/src/main/AndroidManifest.xml','utf8');
 assert.match(java,/boolean supportsPip\(\) \{ return false; \}/);
 assert.doesNotMatch(java,/enterPictureInPictureMode/);
 assert.match(manifest,/android:supportsPictureInPicture="false"/);
 assert.doesNotMatch(source,/androidPipAvailable|b\('player-pip'|call\('enterPip'\)/);
 const player=Object.assign(Object.create(Player.prototype),{android:true,native:true,closeMenu(){throw Error('Android should not attempt to enter PiP');}});
 assert.equal(player.pip(),false);
 assert.match(source,/this\.miniAvailable \? b\('player-mini'/);
 assert.match(Player.prototype.button('player-mini','小窗播放','mini'),/<svg/);
});

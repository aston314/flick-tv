const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Source=require('./source-model'),Player=require('./player-model');
global.window={FlickSourceModel:Source,FlickPlayerModel:Player};
require('./catalog.js');require('./catalog-source-progress.js');
const Catalog=window.FlickCatalog;
const hash='a'.repeat(40),other='b'.repeat(40),magnet='magnet:?xt=urn:btih:'+hash;
const files=[
 {index:0,relative_path:'Test.S01E01.mkv'},
 {index:3,relative_path:'Test.S02E01.mkv'},
 {index:7,relative_path:'Test.S02E07.mkv'},
 {index:8,relative_path:'Test.S02E07.alternate.mkv'},
 {index:9,relative_path:'Test.S02E08.mkv'}
];
function history(override={}){return Object.assign({fileId:hash+':7',season:2,episode:7,progress:.9,position:900,duration:1000,updatedAt:10},override);}
function appHarness(meta=files,startHash=hash,library){
 const app=fs.readFileSync(require.resolve('./app.js'),'utf8');
 const resolver=app.slice(app.indexOf('  function resolveTorrent('),app.indexOf('  function renderSettings()',app.indexOf('  function resolveTorrent(')));
 const requests=[],opened=[],focused=[],toasts=[],state={busy:false,dialog:false,resolveGeneration:0};
 const fakeNode=()=>({textContent:'',hidden:false,disabled:false,onclick:null});
 let inputs=[],nodes={};
 const dialog={hidden:false,querySelector:s=>nodes[s]||null,querySelectorAll:s=>s==='input:checked'?inputs.filter(x=>x.checked):[]};
 Object.defineProperty(dialog,'innerHTML',{get(){return this.html;},set(html){
  this.html=html;
  nodes={'[data-action="cancel"]':fakeNode(),'[data-resolve-error]':fakeNode(),'p':fakeNode(),'.loading-spinner':fakeNode(),'.loading-spinner:not(.loading-spinner-small)':fakeNode()};
  if(html.includes('data-action="play"'))nodes['[data-action="play"]']=fakeNode();
  inputs=Array.from(html.matchAll(/<input[^>]*value="(\d+)"[^>]*>/g),m=>({value:m[1],checked:/\schecked(?:\s|>)/.test(m[0])}));
 }});
 const scope={flickText:s=>s,state,dialog,window:{FlickSourceModel:Source,FlickPlayerModel:Player},escape:String,bytes:String,
  button:(id,label,action)=>'<button data-focus="'+id+'" data-action="'+action+'">'+label+'</button>',
  Selection:{icon:()=>''},Loading:{set(){}},focus:id=>focused.push(id),toast:s=>toasts.push(s),
  setSourceBackdropCovered(){},closeDialog(){state.busy=false;state.dialog=false;},transferPoll:{invalidate(){}},refreshTransfers(){},
  request(path,method,body,done){requests.push({path,body});if(path==='/api/torrent/resolve')done(null,{name:'Test',infohash:hash,files:meta});else if(path==='/api/torrent/start')done(null,{infohash:startHash});else throw Error(path);},
  loadLibrary(done){state.library=(library||meta.map(f=>({id:hash+':'+f.index,torrentId:hash,index:f.index,title:f.relative_path,position:f.index===7?900:0,duration:1000}))).map(x=>Object.assign({},x));done();},
  player:{open(item,queue){opened.push({item,queue});}}
 };
 const resolve=vm.runInNewContext(resolver+'\nresolveTorrent;',scope);
 return {resolve,requests,opened,focused,toasts,dialog,selected:()=>inputs.filter(x=>x.checked).map(x=>Number(x.value)),select(index,on){inputs.find(x=>Number(x.value)===index).checked=on;},play(){nodes['[data-action="play"]'].onclick();},error:()=>nodes['[data-resolve-error]'].textContent};
}
function shortcut(app,record,kind='tv',seed={hash,magnet,seriesPack:true,pack:true,quality:'1080p'},identity={}){
 const catalog=Object.create(Catalog.prototype),section={hidden:true},buttons=[];
 const row={contains:()=>false,querySelectorAll:()=>buttons};
 Object.defineProperty(row,'innerHTML',{get(){return this.html;},set(v){this.html=v;buttons.splice(0,buttons.length,...Array.from(v.matchAll(/data-focus="([^"]+)" data-source-resume-index="(\d+)"/g),m=>({getAttribute:key=>key==='data-focus'?m[1]:m[2]})));}});
 const calls=[];
 Object.assign(catalog,{detail:{kind,tmdbId:42,title:'Test'},sourceIdentity:Object.assign({kind},identity),sourceData:{items:[seed]},sourceProgress:{[hash]:[record]},sourceLayer:{querySelector:s=>s==='[data-source-resume-section]'?section:s==='[data-source-resume-row]'?row:null},options:{escape:String,playMagnet(...args){calls.push(args);app.resolve(...args);}}});
 catalog.paintResumeSources();assert.equal(section.hidden,false);buttons[0].onclick.call(buttons[0]);
 return {catalog,row,calls};
}
test('TV full-series shortcut passes the actual history file through click, select and player queue',()=>{
 const app=appHarness();
 const {row,calls}=shortcut(app,history());
 assert.match(row.innerHTML,/第2季 · 第7集/);
 assert.deepEqual(calls[0][3],{hash,fileId:hash+':7',season:2,episode:7});
 assert.match(app.dialog.innerHTML,/已定位上次观看的文件/);
 assert.deepEqual(app.selected(),[3,7,8,9]);
 assert.equal(app.focused.at(-1),'file-7');
 app.play();
 assert.equal(app.opened.length,1);
 assert.equal(app.opened[0].item.index,7,'duplicate parsed episode still chooses exact history file');
 assert.equal(app.opened[0].item.position,900);
 assert.equal(app.opened[0].item.subtitleContext.season,2);
 assert.equal(app.opened[0].item.subtitleContext.episode,7);
 assert.equal(app.opened[0].queue.torrentEpisodeQueue,true);
});
test('same-season pack starts exact history index despite a stale selected episode',()=>{
 const app=appHarness();
 const {calls}=shortcut(app,history(),'tv',{hash,magnet,season:2,pack:true,quality:'1080p'});
 assert.equal(calls[0][2].episode,0);
 app.play();assert.equal(app.opened[0].item.index,7);
 assert.equal(app.opened[0].item.subtitleContext.episode,7);
});
test('invalid/missing history index, mismatch, and ambiguous legacy labels never start a fallback file',()=>{
 for(const record of [history({fileId:hash+':99'}),history({fileId:other+':7'}),history({episode:8}),history({fileId:''}),history({fileId:'',season:0})]){
  const app=appHarness();
  shortcut(app,record);
  assert.match(app.dialog.innerHTML,/无法准确匹配上次观看的文件/);
  assert.deepEqual(app.selected(),[]);
  app.play();
  assert.equal(app.requests.length,1);
  assert.equal(app.opened.length,0);
  assert.match(app.toasts.at(-1),/请选择至少一个视频/);
 }
 // Even one available file cannot silently override an invalid history ID.
 const app=appHarness([files[0]]);shortcut(app,history());
 assert.deepEqual(app.selected(),[]);assert.equal(app.opened.length,0);
 app.select(0,true);app.play();
 assert.equal(app.opened[0].item.index,0);assert.equal(app.opened[0].item.subtitleContext.episode,1);
});
test('old records without fileId may resume only one explicit season/episode; exact ID can recover unparseable filename',()=>{
 const legacy=appHarness([files[0],files[2],files[4]]);
 shortcut(legacy,history({fileId:''}));legacy.play();
 assert.equal(legacy.opened[0].item.index,7);
 const unknown=appHarness([{index:7,relative_path:'unnamed.mkv'}]);
 shortcut(unknown,history());
 assert.equal(unknown.opened[0].item.index,7);
 assert.equal(unknown.opened[0].item.subtitleContext.episode,7);
});
test('successful metadata match cannot fall back if start or refreshed media library no longer contains exact history file',()=>{
 const wrongHash=appHarness(files,other);shortcut(wrongHash,history());wrongHash.play();
 assert.equal(wrongHash.opened.length,0);assert.match(wrongHash.error(),/不一致/);
 const missing=appHarness(files,hash,[{id:hash+':3',torrentId:hash,index:3,title:files[1].relative_path}]);
 shortcut(missing,history());missing.play();assert.equal(missing.opened.length,0);assert.match(missing.error(),/未能加载上次观看/);
});
test('movie and ordinary single episode continue with the original playback context',()=>{
 const movie=appHarness([files[0]]);
 const a=shortcut(movie,{...history(),fileId:hash+':99'},'movie',{hash,magnet,quality:'1080p'});
 assert.equal(a.calls[0].length,3);
 assert.equal(movie.opened[0].item.index,0);
 const single=appHarness([files[2]]);
 const b=shortcut(single,history(),'tv',{hash,magnet,season:2,episode:7,quality:'1080p'});
 assert.equal(b.calls[0].length,3);assert.equal(single.opened[0].item.index,7);
});

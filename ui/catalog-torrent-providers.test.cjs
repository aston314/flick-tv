const test=require('node:test'),assert=require('node:assert/strict');
global.window={FlickSourceModel:require('./source-model.js')};
require('./catalog.js');require('./catalog-torrent-providers.js');
const Catalog=window.FlickCatalog,hashA='a'.repeat(40),hashB='b'.repeat(40);
function setup(identity={kind:'movie',tmdbId:1}){
 const calls=[],snapshots=[],c=Object.create(Catalog.prototype);
 Object.assign(c,{active:true,sourceOpen:true,sourceMode:'torrent',generation:2,sourceGeneration:3,options:{request(path,method,body,done){const r={path,body,done,aborted:false,abort(){this.aborted=true;}};calls.push(r);return r;}},paintTorrentProviders(){},refreshTorrentSources(state){this.sourceData={items:window.FlickSourceModel.merge(state.sites.map(s=>s.items),state.identity.kind)};snapshots.push({items:this.sourceData.items.slice(),loading:state.sites.map(s=>s.loading),errors:state.sites.map(s=>s.error)});}});
 c.startTorrentSources(identity);calls[0].done(null,{providers:identity.kind==='tv'?[{id:'eztv',name:'EZTV'},{id:'apibay',name:'API Bay'}]:[{id:'yts',name:'YTS'},{id:'torrentio',name:'Torrentio'},{id:'apibay',name:'API Bay'}]});
 return{c,calls,snapshots};
}
const response=(hash,provider='YTS')=>({imdbId:'tt0816692',items:[{hash,provider,magnet:'magnet:?xt=urn:btih:'+hash}],providers:[{name:provider,status:'ok'}]});
test('first provider is usable while the other is loading; failed provider retries alone and keeps ready entries',()=>{
 const {c,calls,snapshots}=setup();assert.equal(calls.length,4);
 calls[1].done(null,response(hashA));assert.equal(c.sourceData.items.length,1);assert.deepEqual(snapshots.at(-1).loading,[false,true,true]);
 calls[2].done(null,{items:[],providers:[{name:'Torrentio',status:'error',message:'搜索超时'}]});
 assert.equal(c.sourceData.items[0].hash,hashA);assert.match(snapshots.at(-1).errors[1],/超时/);
 calls[3].done(null,response(hashB,'API Bay'));assert.equal(c.sourceData.items.length,2);assert.deepEqual(snapshots.at(-1).loading,[false,false,false]);
 const state=c.torrentSources;c.loadTorrentSource(state,state.sites[1]);c.loadTorrentSource(state,state.sites[1]);
 assert.equal(calls.length,5);assert.equal(calls[4].path,'/api/catalog/sources?provider=torrentio&refresh=1');assert.equal(c.sourceData.items[0].hash,hashA);
 calls[4].done(null,response('c'.repeat(40),'1337x'));assert.equal(c.sourceData.items.length,3);
});

test('API Bay is discovered as its own IMDb-indexed movie source',()=>{
 const {calls}=setup();
 assert.deepEqual(calls[0].path,'/api/catalog/source-providers');
 calls[3].done(null,response(hashB,'API Bay'));
 assert.equal(calls[3].path,'/api/catalog/sources?provider=apibay');
 assert.equal(calls[3].body.kind,'movie');
});
test('same hash merges badges and seeders without modifying either provider response',()=>{
 const a={hash:hashA,provider:'YTS',seeders:3},b={hash:hashA,provider:'1337x',seeders:20,codec:'HEVC'};
 const merged=window.FlickSourceModel.merge([[a],[b]]);
 assert.equal(merged.length,1);assert.deepEqual(merged[0].providers,['YTS','1337x']);assert.equal(merged[0].seeders,20);assert.equal(merged[0].codec,'HEVC');assert.equal(a.seeders,3);assert.equal(a.providers,undefined);
});
test('closing or replacing the dialog cancels both providers and refuses late responses',()=>{
 const {c,calls,snapshots}=setup();c.cancelTorrentSources();assert.ok(calls.slice(1).every(r=>r.aborted));const count=snapshots.length;
 calls[1].done(null,response(hashA));calls[2].done(null,response(hashB));assert.equal(snapshots.length,count);assert.equal(c.torrentSources,null);
});
test('descriptor cancellation and custom-provider discovery do not duplicate custom search',()=>{
 const calls=[],c=Object.create(Catalog.prototype);Object.assign(c,{active:true,sourceOpen:true,sourceMode:'torrent',generation:1,sourceGeneration:1,options:{request(path,method,body,done){const r={path,done,abort(){this.aborted=true;}};calls.push(r);return r;}},paintTorrentProviders(){},refreshTorrentSources(){}});
 c.startTorrentSources({kind:'movie',tmdbId:1});c.cancelTorrentSources();assert.equal(calls[0].aborted,true);
 calls[0].done(null,{providers:[{id:'yts',name:'YTS'}]});assert.equal(calls.length,1);
 c.startTorrentSources({kind:'movie',tmdbId:2});calls[1].done(null,{providers:[{id:'custom',name:'Custom'}]});assert.equal(calls.length,3);assert.equal(calls[2].path,'/api/catalog/sources?provider=custom');
});

test('explicit refresh bypasses every movie provider cache without changing title identity',()=>{
 const {c,calls}=setup();c.cancelTorrentSources();
 c.startTorrentSources({kind:'movie',tmdbId:1},true);
 calls[4].done(null,{providers:[{id:'yts',name:'YTS'},{id:'apibay',name:'API Bay'}]});
 assert.equal(calls[5].path,'/api/catalog/sources?provider=yts&refresh=1');
 assert.equal(calls[6].path,'/api/catalog/sources?provider=apibay&refresh=1');
 assert.deepEqual(calls[6].body,{kind:'movie',tmdbId:1});
 calls[6].done(null,{...response(hashB,'API Bay'),searchedAt:123456,cached:false});
 assert.equal(c.torrentSources.sites[1].searchedAt,123456);
 assert.equal(c.torrentSources.sites[1].cached,false);
});

test('TV discovery and two independently completing providers retain the selected season and episode',()=>{
 const identity={kind:'tv',tmdbId:2,season:1,episode:2};
 const {c,calls,snapshots}=setup(identity),Model=window.FlickSourceModel;
 assert.equal(calls[0].path,'/api/catalog/source-providers?kind=tv');
 assert.equal(calls[1].path,'/api/catalog/sources?provider=eztv');
 assert.equal(calls[2].path,'/api/catalog/sources?provider=apibay');
 assert.deepEqual(calls[1].body,identity);assert.deepEqual(calls[2].body,identity);
 assert.equal(c.sourceFilters.season,'1');assert.equal(c.sourceFilters.episode,'2');
 const selected={hash:hashB,provider:'API Bay',season:1,episode:2};
 calls[2].done(null,{items:[selected,{hash:hashA,provider:'API Bay',season:1,episode:1}],providers:[{name:'API Bay',status:'ok'}]});
 assert.deepEqual(snapshots.at(-1).loading,[true,false]);
 assert.equal(Model.group(c.sourceData.items,'tv',c.sourceFilters)[0].items[0].hash,hashB);
 calls[1].done(null,{items:[],providers:[{name:'EZTV',status:'error',message:'搜索超时'}]});
 assert.equal(c.sourceData.items.length,2);
 const state=c.torrentSources;c.loadTorrentSource(state,state.sites[0]);c.loadTorrentSource(state,state.sites[0]);
 assert.equal(calls.length,4);assert.equal(calls[3].path,'/api/catalog/sources?provider=eztv&refresh=1');
 assert.equal(c.sourceData.items.length,2);
 calls[3].done(null,{items:[{hash:hashB,provider:'EZTV',season:1,episode:2}],providers:[{name:'EZTV',status:'partial',message:'部分分页未加载'}]});
 assert.equal(state.sites[0].partial,true);assert.equal(c.sourceData.items.length,2);
 assert.deepEqual(c.sourceData.items.find(x=>x.hash===hashB).providers,['EZTV','API Bay']);
 c.loadTorrentSource(state,state.sites[0]);assert.equal(calls[4].path,'/api/catalog/sources?provider=eztv&refresh=1');
 c.cancelTorrentSources();assert.equal(calls[4].aborted,true);
});

test('duplicate resource identities with conflicting episode claims are excluded rather than mislabelled',()=>{
 const Model=window.FlickSourceModel;
 const merged=Model.merge([[{hash:hashA,provider:'EZTV',season:1,episode:1}],[{hash:hashA,provider:'API Bay',season:1,episode:2}]],'tv');
 assert.equal(merged.length,1);assert.equal(merged[0].episodeConflict,true);
 assert.equal(Model.group(merged,'tv',{season:'all',episode:'all'}).length,0);
 assert.equal(Model.group(merged,'tv',{season:'1',episode:'2'}).length,0);
});

test('torrent provider name and result share a single horizontal status line',()=>{
 const css=require('node:fs').readFileSync(require('node:path').join(__dirname,'app.css'),'utf8');
 const copy=css.match(/\.source-provider-copy\s*\{([^}]+)\}/)[1];
 assert.match(copy,/flex-direction:\s*row/);
 assert.match(copy,/align-items:\s*center/);
 assert.match(copy,/white-space:\s*nowrap/);
 assert.doesNotMatch(copy,/flex-direction:\s*column/);
 assert.match(css,/\.source-provider-label:before\s*\{[^}]*content:\s*"·"/);
});

test('retired source never starts on movie or TV, including stale descriptors and filters',()=>{
 for(const identity of [{kind:'movie',tmdbId:1},{kind:'tv',tmdbId:2,season:1,episode:2}]){
  const {c,calls}=setup(identity);c.cancelTorrentSources();
  c.sourceFilters.provider='Knaben';
  const start=calls.length;c.startTorrentSources(identity);
  const names=identity.kind==='tv'?['eztv','apibay']:['yts','torrentio','apibay'];
  assert.equal(c.sourceFilters.provider,'all');
  calls[start].done(null,{providers:names.concat('knaben').map(id=>({id,name:id==='knaben'?'Knaben':id}))});
  const pending=calls.slice(start+1);
  assert.deepEqual(pending.map(x=>x.path),names.map(id=>'/api/catalog/sources?provider='+id));
  assert.ok(pending.every(x=>JSON.stringify(x.body)===JSON.stringify(identity)));
  pending[0].done(null,response(hashA,names[0]));
  assert.equal(c.sourceData.items.length,1);
  const last=pending.at(-1);last.done(null,{items:[],providers:[{name:'API Bay',status:'error',code:'timeout',message:'搜索超时'}]});
  assert.equal(c.sourceData.items[0].hash,hashA);
  c.loadTorrentSource(c.torrentSources,c.torrentSources.sites.at(-1));
  assert.equal(calls.at(-1).path,'/api/catalog/sources?provider=apibay&refresh=1');
  calls.at(-1).done(null,response(hashB,'API Bay'));assert.equal(c.sourceData.items.length,2);
  assert.ok(c.torrentSources.sites.every(p=>p.name!=='Knaben'));
  c.cancelTorrentSources();
  const legacy=calls.length;c.startTorrentSources(identity);
  calls[legacy].done(null,{providers:[{id:'knaben',name:'Knaben'}]});
  assert.deepEqual(calls.slice(legacy+1).map(x=>x.path),names.map(id=>'/api/catalog/sources?provider='+id));
  c.cancelTorrentSources();
 }
});
test('Rich index observed zero beats a raw reported maximum and preserves unknown peers',()=>{
 const M=window.FlickSourceModel,a={hash:hashA,provider:'YTS',seeders:102,peers:42},b={hash:hashA,provider:'Custom',seeders:0,peers:0,counts:{basis:'observed',seenAt:200,seeders:0,peers:null}};
 for (const lists of [[[a],[b]],[[b],[a]]]){const m=M.merge(lists)[0];assert.equal(m.seeders,0);assert.equal(m.counts.seeders,0);assert.equal(m.counts.peers,null);assert.equal(m.peers,0);assert.equal(m.providers.length,2);assert.match(M.countLabels(m).seeders,/观测做种 0/);assert.equal(M.countLabels(m).peers,'节点 —');assert.match(M.countLabels(m).hint,/非当前连接或测速/);}
 const stale={hash:hashA,provider:'Custom',seeders:2,peers:4,counts:{basis:'reported',seeders:2,peers:4}};
 assert.equal(M.merge([[stale],[a]])[0].seeders,102);assert.equal(M.merge([[stale],[a]])[0].peers,42);
 assert.equal(M.countLabels(stale).seeders,'索引做种 2');
 const newer={...b,seeders:3,peers:1,counts:{basis:'observed',seenAt:201,seeders:3,peers:1}};
 assert.equal(M.merge([[newer],[b]])[0].seeders,3);
 assert.equal(M.merge([[b],[newer]])[0].peers,1);
});
test('stale index counts are visibly distinct and do not outrank ordinary reports',()=>{
 const M=window.FlickSourceModel,old={hash:hashA,provider:'Custom',seeders:999,peers:100,counts:{basis:'stale',seeders:999,peers:100,seenAt:1}},raw={hash:hashA,provider:'YTS',seeders:3,peers:1};
 assert.equal(M.countLabels(old).seeders,'旧索引做种 999');
 for(const lists of [[[old],[raw]],[[raw],[old]]]){const result=M.merge(lists)[0];assert.equal(result.seeders,3);assert.equal(result.peers,1);}
});

test('torrent provider status has no control surface while retry remains a real button',()=>{
 const css=require('node:fs').readFileSync(require('node:path').join(__dirname,'app.css'),'utf8');
 const label=css.match(/\.source-provider-card\s*\{([^}]+)\}/)[1];
 assert.match(label,/border:\s*0/);assert.match(label,/border-radius:\s*0/);assert.match(label,/background:\s*transparent/);
 const retry=css.match(/\.source-provider-card \.source-provider-retry\s*\{([^}]+)\}/)[1];
 assert.match(retry,/border:\s*1px/);assert.match(retry,/background:\s*var\(--panel-3\)/);
});

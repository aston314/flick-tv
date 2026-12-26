const test=require('node:test'),assert=require('node:assert/strict');
global.window={FlickSourceModel:require('./source-model.js')};
require('./catalog.js');require('./catalog-torrent-providers.js');
const Catalog=window.FlickCatalog,hashA='a'.repeat(40),hashB='b'.repeat(40);
function setup(){
 const calls=[],snapshots=[],c=Object.create(Catalog.prototype);
 Object.assign(c,{active:true,sourceOpen:true,sourceMode:'torrent',generation:2,sourceGeneration:3,options:{request(path,method,body,done){const r={path,body,done,aborted:false,abort(){this.aborted=true;}};calls.push(r);return r;}},paintMovieProviders(){},refreshMovieSources(state){this.sourceData={items:window.FlickSourceModel.merge(state.sites.map(s=>s.items))};snapshots.push({items:this.sourceData.items.slice(),loading:state.sites.map(s=>s.loading),errors:state.sites.map(s=>s.error)});}});
 c.startMovieSources({kind:'movie',tmdbId:1});calls[0].done(null,{providers:[{id:'yts',name:'YTS'},{id:'torrentio',name:'Torrentio'},{id:'apibay',name:'API Bay'}]});
 return{c,calls,snapshots};
}
const response=(hash,provider='YTS')=>({imdbId:'tt0816692',items:[{hash,provider,magnet:'magnet:?xt=urn:btih:'+hash}],providers:[{name:provider,status:'ok'}]});
test('first provider is usable while the other is loading; failed provider retries alone and keeps ready entries',()=>{
 const {c,calls,snapshots}=setup();assert.equal(calls.length,4);
 calls[1].done(null,response(hashA));assert.equal(c.sourceData.items.length,1);assert.deepEqual(snapshots.at(-1).loading,[false,true,true]);
 calls[2].done(null,{items:[],providers:[{name:'Torrentio',status:'error',message:'搜索超时'}]});
 assert.equal(c.sourceData.items[0].hash,hashA);assert.match(snapshots.at(-1).errors[1],/超时/);
 calls[3].done(null,response(hashB,'API Bay'));assert.equal(c.sourceData.items.length,2);assert.deepEqual(snapshots.at(-1).loading,[false,false,false]);
 const state=c.movieSources;c.loadMovieSource(state,state.sites[1]);c.loadMovieSource(state,state.sites[1]);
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
 const {c,calls,snapshots}=setup();c.cancelMovieSources();assert.ok(calls.slice(1).every(r=>r.aborted));const count=snapshots.length;
 calls[1].done(null,response(hashA));calls[2].done(null,response(hashB));assert.equal(snapshots.length,count);assert.equal(c.movieSources,null);
});
test('descriptor cancellation and custom-provider discovery do not duplicate custom search',()=>{
 const calls=[],c=Object.create(Catalog.prototype);Object.assign(c,{active:true,sourceOpen:true,sourceMode:'torrent',generation:1,sourceGeneration:1,options:{request(path,method,body,done){const r={path,done,abort(){this.aborted=true;}};calls.push(r);return r;}},paintMovieProviders(){},refreshMovieSources(){}});
 c.startMovieSources({kind:'movie',tmdbId:1});c.cancelMovieSources();assert.equal(calls[0].aborted,true);
 calls[0].done(null,{providers:[{id:'yts',name:'YTS'}]});assert.equal(calls.length,1);
 c.startMovieSources({kind:'movie',tmdbId:2});calls[1].done(null,{providers:[{id:'custom',name:'Custom'}]});assert.equal(calls.length,3);assert.equal(calls[2].path,'/api/catalog/sources?provider=custom');
});

test('explicit refresh bypasses every movie provider cache without changing title identity',()=>{
 const {c,calls}=setup();c.cancelMovieSources();
 c.startMovieSources({kind:'movie',tmdbId:1},true);
 calls[4].done(null,{providers:[{id:'yts',name:'YTS'},{id:'apibay',name:'API Bay'}]});
 assert.equal(calls[5].path,'/api/catalog/sources?provider=yts&refresh=1');
 assert.equal(calls[6].path,'/api/catalog/sources?provider=apibay&refresh=1');
 assert.deepEqual(calls[6].body,{kind:'movie',tmdbId:1});
 calls[6].done(null,{...response(hashB,'API Bay'),searchedAt:123456,cached:false});
 assert.equal(c.movieSources.sites[1].searchedAt,123456);
 assert.equal(c.movieSources.sites[1].cached,false);
});

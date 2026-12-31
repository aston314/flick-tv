const test=require('node:test'),assert=require('node:assert/strict'),{Controller}=require('./browse-history');
function harness(){const requests=[],errors=[];const c=new Controller({request(path,method,body,done){requests.push({path,method,body,done});},error:m=>errors.push(m)});return{c,requests,errors};}
const entry=(id,kind='movie')=>({id:'tmdb-'+kind+'-'+id,kind,tmdbId:id,title:'影片'+id});
test('watched titles are read from playback-owned history without a detail-visit writer',()=>{
 const {c,requests}=harness();assert.equal(c.visit,undefined);c.load();c.load();assert.equal(requests.length,1);
 assert.equal(requests[0].path,'/api/library/watched');assert.equal(requests[0].method,'GET');
 requests[0].done(null,{items:[entry(1),entry(1,'tv')]});assert.equal(c.items.length,2);assert.equal(c.loaded,true);
 c.load(true);requests[1].done(null,{items:[entry(1,'tv')]});assert.equal(c.items.length,1);
});
test('a queued removal cannot be undone by an older read and preserves resume history',()=>{
 const {c,requests}=harness();let removed=false;c.load();c.remove(['tmdb-movie-1'],error=>{assert.equal(error,null);removed=true;});c.load(true);
 requests[0].done(null,{items:[entry(1)]});assert.equal(requests[1].body.collection,'watched');requests[1].done(null,{collection:'watched'});
 assert.equal(removed,true);assert.deepEqual(c.items,[]);
 assert.equal(requests[2].path,'/api/library/watched');requests[2].done(null,{items:[]});assert.deepEqual(c.items,[]);
});
test('playback saved during an older read forces a fresh read after that response',()=>{
 const {c,requests}=harness();c.load();c.load(true);assert.equal(requests.length,1);
 requests[0].done(null,{items:[]});assert.equal(requests.length,2);
 requests[1].done(null,{items:[entry(2)]});assert.equal(c.items[0].id,'tmdb-movie-2');
});
test('failed watched reads and removals retain usable cards and allow retry',()=>{
 const {c,requests}=harness();c.items=[entry(1)];c.load();requests[0].done(new Error('offline'));
 assert.equal(c.items.length,1);assert.equal(c.loaded,false);assert.ok(c.error);c.load(true);requests[1].done(null,{items:[entry(1)]});assert.equal(c.error,null);
 c.remove(['tmdb-movie-1'],e=>assert.ok(e));requests[2].done(new Error('failed'));assert.equal(c.items.length,1);
});
test('missing ratings hydrate with two metadata requests at a time and late replies cannot revive removed cards',()=>{
 const {c,requests}=harness();c.options.enrich=true;c.load();requests[0].done(null,{items:[entry(1),entry(2),entry(3)]});
 assert.equal(requests.length,3);assert.equal(c.metadataActive,2);
 const first=c.items[0];first.updatedAt=123;c.remove([first.id],()=>{});requests[3].done(null,{collection:'watched'});
 requests[1].done(null,{...entry(1),score:8.4});assert.equal(c.items.some(i=>i.id===first.id),false);assert.equal(requests[4].path,'/api/catalog/movie/3');
 c.items[0].updatedAt=456;requests[2].done(null,{...entry(2),score:8.8,posterUrl:'poster'});
 assert.equal(c.items[0].score,8.8);assert.equal(c.items[0].updatedAt,456);
 requests[4].done(new Error('offline'));assert.equal(c.metadataActive,0);assert.equal(c.items.length,2);
});
test('watched title metadata fills a missing backdrop even when its rating is already known',()=>{
 const {c,requests}=harness();c.options.enrich=true;c.items=[Object.assign(entry(12),{score:8.6})];c.enrich();
 assert.equal(requests.length,1);assert.equal(requests[0].path,'/api/catalog/movie/12');
 requests[0].done(null,{kind:'movie',tmdbId:12,title:'横幅影片',posterUrl:'poster',backdropThumbnailUrl:'backdrop',score:8.6});
 assert.equal(c.items[0].backdropThumbnailUrl,'backdrop');assert.equal(c.items[0].score,8.6);
});

test('eager watched index read does not fetch artwork metadata until the library page is opened',()=>{
 const {c,requests}=harness();let onRecent=false;
 c.options.enrich=()=>onRecent;
 c.load();requests[0].done(null,{items:[entry(1),entry(2)]});
 assert.equal(requests.length,1);
 onRecent=true;c.load();assert.equal(requests.length,3);
 assert.equal(requests[1].path,'/api/catalog/movie/1');
 onRecent=false;requests[1].done(null,{...entry(1),score:8,backdropThumbnailUrl:'fixture'});
 assert.equal(requests.length,3);
});

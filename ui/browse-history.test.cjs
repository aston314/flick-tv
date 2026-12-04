const test=require('node:test'),assert=require('node:assert/strict'),{Controller}=require('./browse-history');
function harness(){const requests=[],errors=[];const c=new Controller({request(path,method,body,done){requests.push({path,method,body,done});},error:m=>errors.push(m)});return{c,requests,errors};}
const title=(id,kind='movie')=>({kind,tmdbId:id,title:'影片'+id});
const entry=(id,kind='movie')=>({...title(id,kind),id:'tmdb-'+kind+'-'+id});
test('visits and reads are serialized and a successful revisit updates a single card',()=>{
 const {c,requests}=harness();c.visit(title(1));c.load();c.visit(title(1));assert.equal(requests.length,1);
 requests[0].done(null,entry(1));assert.equal(requests.length,2);assert.equal(requests[1].method,'GET');
 requests[1].done(null,{items:[entry(1),entry(1,'tv')]});requests[2].done(null,{...entry(1),title:'新标题'});
 assert.equal(c.items.length,2);assert.equal(c.items[0].title,'新标题');assert.equal(c.items[1].kind,'tv');assert.equal(c.loaded,true);
});
test('a pending visit completes before deletion so its late result cannot resurrect a removed card',()=>{
 const {c,requests}=harness();let removed=false;c.visit(title(1));c.remove(['tmdb-movie-1'],error=>{assert.equal(error,null);removed=true;});c.load();
 requests[0].done(null,entry(1));assert.equal(requests[1].body.collection,'browsing');requests[1].done(null,{collection:'browsing'});
 assert.equal(removed,true);assert.deepEqual(c.items,[]);requests[2].done(null,{items:[]});assert.deepEqual(c.items,[]);
});
test('failed reads and removals retain usable cards, and reading retries explicitly',()=>{
 const {c,requests,errors}=harness();c.items=[entry(1)];c.load();requests[0].done(new Error('offline'));
 assert.equal(c.items.length,1);assert.equal(c.loaded,false);assert.ok(c.error);c.load(true);requests[1].done(null,{items:[entry(1)]});assert.equal(c.error,null);
 c.remove(['tmdb-movie-1'],e=>assert.ok(e));requests[2].done(new Error('failed'));assert.equal(c.items.length,1);
 c.visit(title(2));requests[3].done(new Error('full'));assert.equal(c.items.length,1);assert.equal(errors.length,1);
});

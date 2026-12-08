const test=require('node:test'),assert=require('node:assert/strict');
const {Controller}=require('./phone-input.js');
function harness(){
 const requests=[],updates=[],timers=new Map();let clock=1000,seq=0;
 const c=new Controller({request(path,method,body,done){const r={path,method,body,done,abort(){this.aborted=true;}};requests.push(r);return r;},update:value=>updates.push(value),now:()=>clock,setTimeout(fn){timers.set(++seq,fn);return seq;},clearTimeout:id=>timers.delete(id)});
 return {c,requests,updates,timers,advance(ms=0){clock+=ms;const tasks=[...timers.values()];timers.clear();tasks.forEach(fn=>fn());},session(id='current',value=''){return {id,kind:'movie',value,code:'123456',expiresAt:new Date(10000).toISOString()};}};
}
test('phone input polls, previews one received value and consumes it only on apply',()=>{
 const h=harness(),{c,requests,updates,timers}=h;c.open('movie');assert.equal(updates.at(-1).phase,'creating');
 requests[0].done(null,h.session());assert.equal(updates.at(-1).phase,'waiting');assert.equal(c.take(),null);
 h.advance(1000);assert.equal(requests[1].method,'GET');requests[1].done(null,h.session('current','三体'));
 assert.equal(updates.at(-1).phase,'received');assert.equal(updates.at(-1).session.value,'三体');
 assert.deepEqual(c.take(),{kind:'movie',value:'三体'});assert.equal(requests.at(-1).method,'DELETE');assert.equal(timers.size,0);assert.equal(c.take(),null);
});
test('downloader QR submission returns the whole JSON configuration intact to the TV',()=>{
 const h=harness(),{c,requests}=h;c.open('downloader-aria2',{ip:'192.168.1.25',port:8111,directory:'/media',secretConfigured:true});
 assert.deepEqual(requests[0].body,{kind:'downloader-aria2',initial:{ip:'192.168.1.25',port:8111,directory:'/media',secretConfigured:true}});
 requests[0].done(null,{...h.session(),kind:'downloader-aria2'});h.advance();
 const value='{"endpoint":"http://192.168.1.25:6800/jsonrpc","token":"secret","directory":"/media"}';
 requests[1].done(null,{...h.session('current',value),kind:'downloader-aria2'});
 assert.deepEqual(c.take(),{kind:'downloader-aria2',value});
});
test('closing during create or poll cancels the exact session and ignores stale responses',()=>{
 const h=harness(),{c,requests,updates}=h;c.open('movie');const create=requests[0];c.close();const count=updates.length;
 create.done(null,h.session('old'));assert.equal(updates.length,count);assert.match(requests.at(-1).path,/old$/);assert.equal(requests.at(-1).method,'DELETE');
 c.open('tv');requests.at(-1).done(null,h.session('new'));h.advance();const poll=requests.at(-1);c.close();assert.equal(poll.aborted,true);
 const after=updates.length;poll.done(null,h.session('new','late'));assert.equal(updates.length,after);assert.equal(c.session,null);
});
test('refresh separates old creation and received text from the replacement session',()=>{
 const h=harness(),{c,requests}=h;c.open('movie');const old=requests[0];c.open('torrent');
 assert.equal(requests.length,1,'serialize creation so a late old create cannot replace a newer server session');
 old.done(null,h.session('old','late'));assert.equal(requests[1].method,'DELETE');assert.match(requests[1].path,/old$/);
 assert.equal(requests[2].method,'POST');assert.equal(requests[2].body.kind,'torrent');requests[2].done(null,{...h.session('new'),kind:'torrent'});
 assert.equal(c.session.id,'new');assert.equal(c.session.value,'');
});
test('expiry rejects unconfirmed text and closes the listener without polling forever',()=>{
 const h=harness(),{c,requests,updates,timers}=h;c.open('movie');requests[0].done(null,h.session('current','三体'));
 h.advance(10000);assert.equal(updates.at(-1).phase,'expired');assert.equal(c.take(),null);assert.equal(timers.size,0);assert.equal(requests.at(-1).method,'DELETE');
});
test('network and expired-session errors remain retryable and stop pending work',()=>{
 for(const status of [503,410]){
  const h=harness(),{c,requests,updates,timers}=h;c.open('movie');requests[0].done(null,h.session());h.advance();
  const error=new Error('retry');error.status=status;requests[1].done(error);
  assert.equal(updates.at(-1).phase,status===410?'expired':'error');assert.equal(timers.size,0);assert.equal(c.session,null);
 }
});
test('native LAN address is read afresh for each create and passed only to the loopback API',()=>{
 const h=harness(),{c,requests}=h;let address='192.168.2.117';c.options.lanAddress=()=>address;
 c.open('movie');assert.deepEqual(requests[0].body,{kind:'movie',lanAddress:'192.168.2.117'});
 requests[0].done(null,h.session());address='192.168.3.117';c.open('tv');
 assert.deepEqual(requests.at(-1).body,{kind:'tv',lanAddress:'192.168.3.117'});
});

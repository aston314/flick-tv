const {test} = require('node:test');
const assert = require('node:assert/strict');
const {HistoryJournal, TransferPoll, historyStorage, deletedMatcher} = require('./reliability.js');
function harness(shared) {
  const disk = shared || {value:'',writable:true};
  const messages=[], writes=[], timers=new Map(); let now=1000, timerId=0, idle=0, reconciled=0, visible=true;
  const options = {
    now:()=>now, warn:message=>messages.push(message), visible:()=>visible,
    storage:{read:()=>disk.value,write:value=>{if(!disk.writable)return false;disk.value=value;return true;}},
    setTimer:(cb,ms)=>{const id=++timerId;timers.set(id,{cb,due:now+ms});return id;},clearTimer:id=>timers.delete(id),
    request:(path,method,payload,done)=>{assert.equal(path,'/api/history');assert.equal(method,'PUT');writes.push({payload,done});},
    idle:()=>idle++,reconcile:()=>reconciled++
  };
  const journal = new HistoryJournal(options);
  return {disk,messages,writes,timers,journal,
    advance(ms){now+=ms; for(const [id,timer] of [...timers]) if(timer.due<=now){timers.delete(id);timer.cb();}},
    hidden(){visible=false;journal.defer();},
    success(index){const write=writes[index];write.done(null,write.payload);},
    fence(index){writes[index].done({status:409,code:'history_fenced'});},
    fail(index){writes[index].done({code:'timeout'});},
    saved(){return JSON.parse(disk.value);},
    idle:()=>idle,reconciled:()=>reconciled
  };
}
function entry(id, position) {return {id,title:id,position,duration:100,completed:false};}

test('single writer coalesces by media, persists newest before acknowledgement and drains in sequence',()=>{
  const h=harness();h.journal.enqueue(entry('A',1));h.journal.enqueue(entry('A',8));h.journal.enqueue(entry('B',12));
  assert.equal(h.writes.length,1);
  assert.deepEqual(h.saved().entries.map(e=>[e.id,e.position]),[['A',8],['B',12]]);
  const original=h.writes[0].payload;
  h.success(0);assert.equal(h.writes.length,2);assert.equal(h.writes[1].payload.position,8);
  assert.equal(h.writes[1].payload.clientWriter,original.clientWriter);
  assert.ok(h.writes[1].payload.clientSequence>original.clientSequence);
  h.success(1);assert.equal(h.writes[2].payload.id,'B');
  h.success(2);assert.deepEqual(h.saved().entries,[]);assert.equal(h.idle(),1);
});
test('timeout keeps latest progress, gives other queued media a turn and applies bounded retry',()=>{
  const h=harness();h.journal.enqueue(entry('A',1));h.journal.enqueue(entry('A',8));h.journal.enqueue(entry('B',9));
  h.fail(0);assert.equal(h.writes.length,2);assert.equal(h.writes[1].payload.id,'B');
  h.success(1);assert.equal(h.writes.length,2);
  h.advance(999);assert.equal(h.writes.length,2);h.advance(1);
  assert.equal(h.writes.length,3);assert.equal(h.writes[2].payload.position,8);
  h.fail(2);h.advance(1999);assert.equal(h.writes.length,3);h.advance(1);
  assert.equal(h.writes.length,4);assert.equal(h.writes[3].payload.clientSequence,h.writes[2].payload.clientSequence);
  h.success(3);assert.deepEqual(h.saved().entries,[]);assert.equal(h.messages.length,1);
});
test('unconfirmed writes replay with same stable writer and version after a WebView origin/core restart',()=>{
  const a=harness();a.journal.enqueue(entry('A',21));const first=a.writes[0].payload;a.fail(0);
  const b=harness(a.disk);b.journal.load();b.journal.drain();assert.deepEqual(b.writes[0].payload,first);
  const library=[entry('A',2)];b.journal.applyPending(library);assert.equal(library[0].position,2,'unconfirmed restored history must not reappear in the UI before checking a deletion fence');
  b.success(0);assert.deepEqual(b.saved().entries,[]);assert.equal(b.reconciled(),1);
});
test('deletion rebases unrelated queue records, rejects stale callback removal and permits genuine rewatch',()=>{
  const h=harness();h.journal.enqueue(entry('target',10));h.journal.enqueue(entry('other',20));
  const old=h.saved().entries.find(e=>e.id==='other').clientSequence;
  const fence=h.journal.beforeDelete(deletedMatcher(['target'],[]));assert.ok(fence);
  const kept=h.saved().entries.find(e=>e.id==='other');assert.ok(kept.clientSequence>fence.historyCutoff&&kept.clientSequence>old);
  assert.equal(h.saved().entries.find(e=>e.id==='target').clientSequence,h.writes[0].payload.clientSequence);
  h.journal.afterDelete(null);assert.deepEqual(h.saved().entries.map(e=>e.id),['other']);
  h.fence(0);assert.equal(h.writes[1].payload.id,'other');h.success(1);
  h.journal.enqueue(entry('target',3));assert.ok(h.writes[2].payload.clientSequence>fence.historyCutoff);h.success(2);
  assert.deepEqual(h.saved().entries,[]);
});
test('lost deletion reply and crash: journal retained but backend cutoff discards only stale deleted versions',()=>{
  const a=harness();a.journal.enqueue(entry('torrent:0',11));a.journal.enqueue(entry('other',25));
  const fence=a.journal.beforeDelete(deletedMatcher([],['torrent']));assert.ok(fence);assert.equal(a.saved().entries.length,2);
  // Restart before DELETE response; stale target is still present, unrelated record already rebased.
  const b=harness(a.disk);b.journal.load();b.journal.drain();assert.equal(b.writes[0].payload.id,'torrent:0');
  const library=[entry('torrent:0',0)];b.journal.applyPending(library);assert.equal(library[0].position,0);
  b.fence(0);assert.equal(b.writes[1].payload.id,'other');assert.ok(b.writes[1].payload.clientSequence>fence.historyCutoff);
  b.success(1);assert.deepEqual(b.saved().entries,[]);assert.equal(b.reconciled(),1);
});
test('definitive deletion failure retains pending targets; disk failure blocks unsafe deletion preparation',()=>{
  const h=harness();h.journal.enqueue(entry('target',10));h.fail(0);h.journal.beforeDelete(deletedMatcher(['target'],[]));
  h.journal.afterDelete(new Error('server failure'));assert.equal(h.saved().entries[0].id,'target');
  h.advance(1000);h.success(1);assert.equal(h.saved().entries.length,0);
  h.disk.writable=false;const result=h.journal.beforeDelete(deletedMatcher(['target'],[]));
  assert.equal(result,null);assert.ok(h.messages.some(m=>m.includes('持久保存')));
});
test('missing sequence acknowledgement is not accepted and storage adapter uses native stable origin bridge',()=>{
  const h=harness();h.journal.enqueue(entry('A',1));const p=h.writes[0].payload;
  h.writes[0].done(null,{id:p.id,clientWriter:p.clientWriter});assert.equal(h.saved().entries.length,1);
  let durable='';const a=historyStorage({FlickTVApp:{getPendingHistory:()=>durable,setPendingHistory:v=>{durable=v;return true;}}});
  assert.equal(a.write('journal'),true);assert.equal(a.read(),'journal');
});
test('bounded pending queue never evicts older progress silently',()=>{
  const h=harness();for(let n=0;n<64;n++)assert.equal(h.journal.enqueue(entry('id-'+n,n)),true);
  assert.equal(h.journal.enqueue(entry('new',1)),false);assert.equal(h.saved().entries.length,64);
  assert.equal(h.saved().entries[0].id,'id-0');assert.ok(h.messages.some(m=>m.includes('过多')));
});
function pollHarness(){
  let now=0,context='old-session';const calls=[],updates=[],errors=[];
  const poll=new TransferPoll({now:()=>now,context:()=>context,
    request:(path,method,payload,done)=>{const call={done,aborted:false};calls.push(call);return {abort:()=>{call.aborted=true;}};},
    update:(response,issued)=>updates.push({response,issued}),error:e=>errors.push(e)});
  return {poll,calls,updates,errors,advance:m=>{now+=m;},setContext:v=>{context=v;}};
}
test('transfer poll starts only when needed, one request in flight and backoff on failure',()=>{
  const h=pollHarness();h.poll.tick(false);assert.equal(h.calls.length,0);h.poll.tick(true);h.advance(3000);h.poll.tick(true);assert.equal(h.calls.length,1);
  h.calls[0].done(new Error('offline'));assert.equal(h.errors.length,1);h.advance(5999);h.poll.tick(true);assert.equal(h.calls.length,1);h.advance(1);h.poll.tick(true);assert.equal(h.calls.length,2);
  h.calls[1].done(null,{items:[]});assert.equal(h.updates.length,1);h.advance(2999);h.poll.tick(true);assert.equal(h.calls.length,2);h.advance(1);h.poll.tick(true);assert.equal(h.calls.length,3);
});
test('transfer cancellation and deletion invalidation ignore late out-of-order result; manual callback joins fresh request',()=>{
  const h=pollHarness();h.poll.tick(true);h.poll.tick(false);assert.equal(h.calls[0].aborted,true);
  h.poll.tick(true);let done=0;h.poll.refresh(err=>{assert.equal(err,null);done++;},true);
  h.calls[0].done(null,{items:['old']});assert.equal(h.updates.length,0);
  h.setContext('new-session');h.calls[1].done(null,{items:['new']});
  assert.deepEqual(h.updates,[{response:{items:['new']},issued:'old-session'}]);assert.equal(done,1);
  h.poll.invalidate();h.poll.refresh(null,true);h.poll.tick(false);
  assert.equal(h.calls[2].aborted,false,'explicit manual request survives leaving the automatic scene');
});

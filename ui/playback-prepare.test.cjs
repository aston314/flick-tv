const test = require('node:test');
const assert = require('node:assert/strict');
const {Controller} = require('./playback-prepare.js');

function harness() {
  const requests=[],updates=[];let opened=0;
  const controller=new Controller({request:(url,method,body,done)=>requests.push({url,method,body,done})});
  function start(id='hash'){controller.start({torrentId:id,index:5},s=>updates.push(s),()=>opened++);return requests.filter(r=>r.method==='POST').at(-1);}
  return {controller,requests,updates,start,get opened(){return opened;}};
}
test('a full-looking progress bar cannot open the player before the backend says ready',async()=>{
  const h=harness(),post=h.start();
  post.done(null,{requestId:post.body.requestId,phase:'preparing',progress:100});
  assert.equal(h.opened,0);
  await new Promise(r=>setTimeout(r,520));
  const poll=h.requests.find(r=>r.method==='GET');assert.ok(poll);
  poll.done(null,{requestId:post.body.requestId,phase:'ready',progress:35});
  assert.equal(h.opened,1);assert.equal(h.controller.active,null);
  assert.equal(h.updates.at(-1).phase,'preparing');
});
test('ready opens directly without painting or requiring a final 100 percent sample',()=>{
  for(const progress of [0,35,99,100,undefined]) {
    const h=harness(),post=h.start();
    post.done(null,{requestId:post.body.requestId,phase:'ready',progress});
    assert.equal(h.opened,1);assert.equal(h.controller.active,null);
    assert.equal(h.updates.length,1);assert.equal(h.updates[0].phase,'preparing');
  }
});
test('cancelling before POST acknowledgement releases the late session and never opens video',()=>{
  const h=harness(),post=h.start();h.controller.cancel();
  post.done(null,{requestId:post.body.requestId,phase:'ready'});
  assert.equal(h.opened,0);assert.equal(h.requests.filter(r=>r.method==='DELETE').length,2);
  assert.ok(h.requests.filter(r=>r.method==='DELETE').every(r=>r.url.endsWith(encodeURIComponent(post.body.requestId))));
});
test('an old source callback cannot open a player or cancel the new source',()=>{
  const h=harness(),old=h.start(),current=h.start();
  old.done(null,{requestId:old.body.requestId,phase:'ready'});
  assert.equal(h.opened,0);assert.equal(h.controller.active.id,current.body.requestId);
  current.done(null,{requestId:current.body.requestId,phase:'ready'});assert.equal(h.opened,1);
});
test('buffer failure stays outside the player and releases preparation',()=>{
  const h=harness(),post=h.start();post.done(null,{requestId:post.body.requestId,phase:'failed',error:'缓冲超时'});
  assert.equal(h.opened,0);assert.equal(h.updates.at(-1).error,'缓冲超时');assert.equal(h.requests.at(-1).method,'DELETE');
});
test('play now hands off the same cache and stale polls cannot release the playing session',async()=>{
  const h=harness(),post=h.start();post.done(null,{requestId:post.body.requestId,phase:'preparing',progress:35});
  await new Promise(r=>setTimeout(r,520));const poll=h.requests.find(r=>r.method==='GET');
  h.controller.playNow();const direct=h.requests.at(-1);
  assert.equal(direct.body.action,'play');assert.equal(direct.body.requestId,post.body.requestId);
  direct.done(null,{requestId:post.body.requestId,phase:'ready',direct:true,progress:35});assert.equal(h.opened,1);
  poll.done(null,{requestId:post.body.requestId,phase:'preparing',progress:34});
  assert.equal(h.requests.filter(r=>r.method==='DELETE').length,0);assert.equal(h.opened,1);
});
test('play now before the initial acknowledgement is queued safely',()=>{
  const h=harness(),post=h.start();h.controller.playNow();assert.equal(h.requests.length,1);
  post.done(null,{requestId:post.body.requestId,phase:'preparing',progress:0});
  assert.equal(h.requests.at(-1).body.action,'play');
  h.requests.at(-1).done(null,{requestId:post.body.requestId,phase:'ready',direct:true,progress:0});assert.equal(h.opened,1);
});
test('resume preparation sends an explicit time rather than estimating a file percentage',()=>{
 const h=harness();h.controller.start({torrentId:'hash',index:2,position:600,duration:1200},()=>{},()=>{},600);
 const post=h.requests[0];assert.equal(post.body.position,600);assert.equal(post.body.index,2);assert.equal(post.body.offset,undefined);
 h.controller.cancel();
 const next=h.start();assert.equal(next.body.position,0,'start-over and completed items can prepare from the beginning');h.controller.cancel();
});

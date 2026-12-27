const assert=require('node:assert/strict'),test=require('node:test');
const {layout}=require('./desktop-layout');
test('desktop width is continuous, not a physical resolution or device pixel ratio',()=>{
 for(const icons of [false,true]){
  const small=layout(800,icons),medium=layout(1280,icons),large=layout(1920,icons);
  assert.equal(small.sidebar,icons?64:176);
  assert.ok(small.poster>=3&&small.poster<medium.poster&&medium.poster<large.poster);
  assert.ok(small.landscape<large.landscape);
  for(const width of [800,960,1280,1440,1920,2560]){
   const x=layout(width,icons);
   const w=(width-x.sidebar-32-(x.poster-1)*12)/x.poster;
   assert.ok(w>=146&&x.poster<=12,JSON.stringify({width,x,w}));
  }
 }
});

const {PlaybackWindow}=require('./desktop-layout');
const hostHarness=(initial=false)=>{
 let active=initial;const calls=[];
 const host={WindowIsFullscreen:()=>Promise.resolve(active),WindowFullscreen(){calls.push('enter');active=true;},WindowUnfullscreen(){calls.push('exit');active=false;}};
 return {host,calls,get active(){return active;}};
};
test('playback owns only the fullscreen it enters; switching episodes reuses the lease',async()=>{
 const h=hostHarness(),w=new PlaybackWindow(h.host);
 await w.enter();await w.enter();await w.enter();
 assert.deepEqual(h.calls,['enter']);assert.equal(h.active,true);
 await w.exit();await w.exit();assert.deepEqual(h.calls,['enter','exit']);assert.equal(h.active,false);
 await w.enter();await w.exit();assert.deepEqual(h.calls,['enter','exit','enter','exit']);
});
test('an already-fullscreen browsing window remains fullscreen',async()=>{
 const h=hostHarness(true),w=new PlaybackWindow(h.host);
 await w.enter();await w.exit();assert.equal(h.active,true);assert.deepEqual(h.calls,[]);
});
test('cancel while querying the original window cannot enter fullscreen later',async()=>{
 let resolve;const h=hostHarness(),w=new PlaybackWindow({...h.host,WindowIsFullscreen:()=>new Promise(r=>{resolve=r;})});
 const entering=w.enter();await Promise.resolve();const exiting=w.exit();resolve(false);
 await entering;await exiting;assert.deepEqual(h.calls,[]);
});
test('exit during a delayed fullscreen transition restores, then immediate reopen takes a fresh lease',async()=>{
 let active=false,requested=null;const calls=[];
 const host={WindowIsFullscreen:()=>active,WindowFullscreen(){calls.push('enter');requested=true;},WindowUnfullscreen(){calls.push('exit');requested=false;}};
 const w=new PlaybackWindow(host,()=>{active=requested;return Promise.resolve();});
 const entering=w.enter();while(!calls.length)await Promise.resolve();
 const exiting=w.exit(),reopening=w.enter();
 await entering;await exiting;await reopening;
 assert.deepEqual(calls,['enter','exit','enter']);assert.equal(active,true);
 await w.exit();assert.equal(active,false);
});
test('unknown fullscreen state never takes ownership of the desktop window',async()=>{
 const h=hostHarness(),w=new PlaybackWindow({...h.host,WindowIsFullscreen:()=>Promise.reject(Error('unavailable'))});
 await w.enter();await w.exit();assert.deepEqual(h.calls,[]);
});
test('one bounded retry restores after an ignored exit during native transition',async()=>{
 let active=false,exits=0;
 const host={WindowIsFullscreen:()=>active,WindowFullscreen(){active=true;},WindowUnfullscreen(){if(++exits===2)active=false;}};
 const w=new PlaybackWindow(host,()=>Promise.resolve());await w.enter();await w.exit();assert.equal(exits,2);assert.equal(active,false);
});

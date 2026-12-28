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

test('desktop posters get one brighter 5px exterior ring and a separate visible 3px hover ring',()=>{
 const css=require('node:fs').readFileSync(__dirname+'/desktop-layout.css','utf8');
 const tv=require('node:fs').readFileSync(__dirname+'/app.css','utf8');
 assert.match(css,/--poster-focus-extent: 5px/);
 assert.match(css,/--desktop-poster-focus-color: #a8f1ff/);
 assert.match(css,/--desktop-poster-hover-color: rgba\(113,217,233,\.88\)/);
 const focus=css.match(/\.desktop-host \.catalog-card:focus \.catalog-poster,[\s\S]*?\{([^}]+)\}/);
 const hover=css.match(/\.desktop-host \.catalog-card:hover:not\(\.is-focused\):not\(:focus\) \.catalog-poster,[\s\S]*?\{([^}]+)\}/);
 for(const ring of [focus,hover]){
  assert.ok(ring);
  assert.ok(ring[0].includes('.catalog-tv-more-card'));
  assert.ok(ring[0].includes('.library-grid .media-card'));
  assert.doesNotMatch(ring[1],/inset|border-radius|border:/);
 }
 assert.match(focus[1],/box-shadow:0 0 0 var\(--poster-focus-gap\) var\(--bg\),0 0 0 var\(--poster-focus-extent\) var\(--desktop-poster-focus-color\)/);
 assert.match(hover[1],/box-shadow:0 0 0 3px var\(--desktop-poster-hover-color\)/);
 assert.doesNotMatch(tv,/--desktop-poster-(?:focus|hover)-color/);
});

test('desktop actor focus draws the circular avatar ring only, not the generic outer rectangle',()=>{
 const css=require('node:fs').readFileSync(__dirname+'/desktop-layout.css','utf8');
 assert.match(css,/\.desktop-host \.catalog-person:focus, \.desktop-host \.catalog-person\.is-focused \{ box-shadow:none; \}/);
 assert.match(css,/\.desktop-host \.catalog-person:focus \.catalog-person-photo, \.desktop-host \.catalog-person\.is-focused \.catalog-person-photo \{[^}]*box-shadow:0 0 0 var\(--poster-focus-gap\) var\(--bg\),0 0 0 var\(--poster-focus-extent\) var\(--desktop-poster-focus-color\)/);
});

const {supportsMini,miniSize}=require('./desktop-layout');
function miniHarness(initial=false,maximised=false) {
 const h=hostHarness(initial);let size={w:1280,h:720},pos={x:100,y:80},top=false,min={w:800,h:450},max=maximised;
 const host={...h.host,WindowGetSize:()=>({...size}),WindowGetPosition:()=>({...pos}),
  WindowSetSize(w,h){size={w,h};},WindowSetPosition(x,y){pos={x,y};},
  WindowSetMinSize(w,h){min={w,h};},WindowSetAlwaysOnTop(v){top=v;},
  WindowIsMaximised:()=>max,WindowMaximise(){max=true;},WindowUnmaximise(){max=false;}};
 return {host,calls:h.calls,get active(){return h.active;},get size(){return size;},get pos(){return pos;},get top(){return top;},get min(){return min;},get max(){return max;}};
}
test('mini only offered on a capable desktop window, sized to video aspect',()=>{
 assert.equal(supportsMini(hostHarness().host),false);assert.equal(supportsMini(miniHarness().host),true);
 assert.deepEqual(miniSize(16/9),{w:560,h:315});
 assert.equal(miniSize(9/16).h,520);assert.ok(miniSize(9/16).w>=300);
});
test('full → mini → full → close restores original location, size and minimum',async()=>{
 const h=miniHarness(),w=new PlaybackWindow(h.host,()=>Promise.resolve());
 await w.enter();assert.equal(await w.setMini(true,16/9),true);assert.equal(w.miniActive(),true);
 assert.deepEqual(h.size,{w:560,h:315});assert.deepEqual(h.min,{w:300,h:200});assert.equal(h.top,true);assert.equal(h.active,false);
 await w.enter();assert.equal(h.active,false,'episode switch must not enter fullscreen');
 assert.equal(await w.setMini(false),true);assert.equal(w.miniActive(),false);
 assert.equal(h.top,false);assert.equal(h.active,true);assert.deepEqual(h.size,{w:1280,h:720});assert.deepEqual(h.pos,{x:100,y:80});
 await w.exit();assert.equal(h.active,false);assert.deepEqual(h.min,{w:800,h:450});
});
test('close directly from mini restores original fullscreen/maximized state and removes topmost',async()=>{
 for(const initial of [true,false]){
  const h=miniHarness(initial,true),w=new PlaybackWindow(h.host,()=>Promise.resolve());
  await w.enter();await w.setMini(true);assert.equal(h.max,false);assert.equal(h.top,true);
  await w.exit();assert.equal(h.active,initial);assert.equal(h.max,true);assert.equal(h.top,false);
  assert.deepEqual(h.size,{w:1280,h:720});assert.deepEqual(h.min,{w:800,h:450});
 }
});
test('failed geometry read rolls back fullscreen without enabling topmost',async()=>{
 const h=miniHarness(),w=new PlaybackWindow({...h.host,WindowGetSize:()=>Promise.reject(Error('window gone'))},()=>Promise.resolve());
 await w.enter();assert.equal(await w.setMini(true),false);assert.equal(h.active,true);assert.equal(h.top,false);
 await w.exit();assert.equal(h.active,false);
});
test('close while mini transition is waiting cannot strand a topmost window',async()=>{
 let resolve;
 const h=miniHarness(),w=new PlaybackWindow({...h.host,WindowGetSize:()=>new Promise(r=>{resolve=r;})},()=>Promise.resolve());
 await w.enter();const mini=w.setMini(true);while(!resolve)await Promise.resolve();
 const close=w.exit();resolve({w:1280,h:720});await mini;await close;
 assert.equal(h.active,false);assert.equal(h.top,false);assert.deepEqual(h.size,{w:1280,h:720});
});

test('mini rolls back when native host refuses the compact window size',async()=>{
 const h=miniHarness(),w=new PlaybackWindow({...h.host,WindowSetSize(){}},()=>Promise.resolve());
 await w.enter();assert.equal(await w.setMini(true),false);assert.equal(w.miniActive(),false);
 assert.equal(h.top,false);assert.equal(h.active,true);assert.deepEqual(h.min,{w:800,h:450});
 await w.exit();assert.equal(h.active,false);
});

test('desktop poster images are explicitly rounded and clipped without clipping the exterior focus ring',()=>{
 const css=require('node:fs').readFileSync(__dirname+'/desktop-layout.css','utf8');
 assert.match(css,/--desktop-poster-radius: 9px/);
 for(const parent of ['catalog-poster','library-grid .poster']){
  assert.ok(css.includes('.desktop-host .'+parent+' { border-radius:var(--desktop-poster-radius)'));
 }
 const rule=css.match(/\.desktop-host \.catalog-poster > img,\s*\.desktop-host \.library-grid \.poster > \.poster-image \{([^}]+)\}/);
 assert.ok(rule);
 assert.match(rule[1],/border-radius:inherit/);
 assert.match(rule[1],/-webkit-clip-path:inset\(0 round var\(--desktop-poster-radius\)\)/);
 assert.match(rule[1],/\n\s*clip-path:inset\(0 round var\(--desktop-poster-radius\)\)/);
 assert.doesNotMatch(css,/\.desktop-host \.catalog-poster \{[^}]*clip-path/);
});

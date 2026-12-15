const test=require('node:test');
const assert=require('node:assert/strict');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const Model=require('./player-model.js');
global.window={FlickPlayerModel:Model};global.document={};require('./player.js');
const Player=window.FlickPlayer;

function setup() {
 const listeners={},events={},commands=[],captions=[],translations=[],fill={style:{}},preview={style:{}},position={},duration={};
 const seek={value:'0',disabled:false,parentNode:{clientWidth:800},setAttribute(k,v){this[k]=v;},addEventListener:(name,fn)=>events[name]=fn};
 const nodes={'.player-seek':seek,'[data-seek-fill]':fill,'[data-seek-preview]':preview,'[data-position]':position,'[data-duration]':duration,
  '.player-loading':{classList:{toggle(){}}},'[data-loading-text]':{},'.player-error':{},'[data-player-error]':{},'[data-player-state]':{},'[data-loop-label]':{},'[data-subtitle-name]':{},'.player-timeline':{classList:{add(){},remove(){}}}};
 const doc={activeElement:seek,addEventListener:(name,fn)=>listeners[name]=fn,removeEventListener:(name,fn)=>{if(listeners[name]===fn)delete listeners[name];}};
 window.addEventListener=(name,fn)=>listeners['window:'+name]=fn;
 window.removeEventListener=(name,fn)=>{if(listeners['window:'+name]===fn)delete listeners['window:'+name];};
 const translator={suspended:false,suspend(){this.suspended=true;},resume(){this.suspended=false;},seek(t){this.suspended=false;translations.push(t);},tick(){},mode:'bilingual',rolling:false};
 const player=Object.assign(Object.create(Player.prototype),{item:{id:'video'},menu:'',model:Object.assign(Model.create(),{duration:120,position:10,firstFrame:true,phase:'playing'}),
  root:{querySelector:s=>nodes[s]||null,setAttribute(){}},options:{preferences:()=>({seekStep:10})},runtime:{},
  command:(name,value)=>commands.push([name,value]),overlay:{delay:0,update:t=>captions.push(t)},translator,paintButton(){},showControls(){}});
 return {player,doc,events,listeners,commands,captions,translations,seek,fill,preview,position,duration,nodes};
}

test('a focused timeline follows playback and batches repeated remote seeks before committing',async()=>{
 const s=setup(),prior=global.document;global.document=s.doc;
 try {
  s.player.event('time',20);assert.equal(s.seek.value,167);assert.equal(s.position.textContent,'00:20');
  s.player.key(22);assert.equal(s.commands.length,0);assert.equal(s.player.model.position,20);assert.equal(s.player.translator.suspended,true);
  assert.equal(s.seek.value,250);assert.equal(s.fill.style.width,'25%');assert.equal(s.position.textContent,'00:30');assert.match(s.preview.textContent,/跳转到 00:30/);
  s.player.key(22);assert.equal(s.commands.length,0);assert.equal(s.player.scrub.position,40);
  s.player.event('time',21);assert.equal(s.position.textContent,'00:40');assert.equal(s.player.model.position,21);
  s.player.event('time',30);assert.ok(!s.player.seekPending);
  await wait(320);
  assert.deepEqual(s.commands,[['seek',40]]);assert.equal(s.player.seekPending.position,40);assert.equal(s.player.translator.suspended,false);
  s.player.event('time',30);assert.equal(s.player.seekPending.position,40);
  s.player.event('time',40);assert.equal(s.player.seekPending,null);assert.equal(s.player.model.position,40);assert.equal(s.seek.value,333);
  assert.equal(s.seek['aria-valuetext'],'00:40 / 02:00');assert.equal(s.captions.at(-1),40);assert.deepEqual(s.translations,[40]);assert.equal(s.doc.activeElement,s.seek);
 } finally {global.document=prior;}
});

test('pointer scrubbing previews during incoming playback and commits once on release outside the input',()=>{
 const s=setup(),prior=global.document;global.document=s.doc;
 try {
  s.player.bindSeek();s.player.paintTimeline();s.events.mousedown({type:'mousedown',button:0});
  s.seek.value=750;s.events.input.call(s.seek);assert.equal(s.position.textContent,'01:30');assert.match(s.preview.textContent,/跳转到 01:30/);assert.equal(s.commands.length,0);
  s.player.event('time',11);assert.equal(s.player.model.position,11);assert.equal(s.seek.value,750);assert.equal(s.fill.style.width,'75%');
  s.events.blur();assert.equal(s.player.scrub.changed,true);
  s.listeners.mouseup();assert.deepEqual(s.commands,[['seek',90]]);assert.equal(s.player.scrub,null);assert.deepEqual(Object.keys(s.listeners),[]);
  s.events.change();assert.equal(s.commands.length,1);assert.equal(s.position.textContent,'01:30');
  s.player.event('time',90);assert.equal(s.player.model.position,90);assert.equal(s.player.seekPending,null);
 } finally {global.document=prior;}
});

test('touch cancellation and source cleanup remove document handlers without committing a seek',()=>{
 const s=setup(),prior=global.document;global.document=s.doc;
 try {
  s.player.bindSeek();s.events.touchstart({type:'touchstart'});s.seek.value=900;s.events.input.call(s.seek);
  s.listeners.touchcancel();assert.equal(s.commands.length,0);assert.equal(s.position.textContent,'00:10');assert.equal(s.preview.hidden,true);assert.equal(s.player.stopScrub,null);
  s.events.mousedown({type:'mousedown',button:0});s.seek.value=500;s.events.input.call(s.seek);s.listeners['window:blur']();assert.equal(s.commands.length,0);assert.deepEqual(Object.keys(s.listeners),[]);
  s.events.mousedown({type:'mousedown',button:0});s.seek.value=500;s.events.input.call(s.seek);
  const lateRelease=s.listeners.mouseup;s.player.clearScrub();lateRelease();assert.equal(s.commands.length,0);assert.deepEqual(Object.keys(s.listeners),[]);
 } finally {global.document=prior;}
});

test('scrubbing pauses passive and MPV subtitle polling and hides status changes',()=>{
 const s=setup(),prior=global.document,calls={passive:0,status:0,mpv:0,tick:0};global.document=s.doc;
 try {
  s.player.item={id:'video',torrentId:'hash'};s.player.native=true;s.player.trackLocale='zh-Hans';s.player.subtitlePollAt=0;
  s.player.translator.rolling=true;s.player.translator.tick=()=>{calls.tick++;};
  s.player.pollEmbedded=()=>{calls.passive++;};s.player.updateTranslationStatus=()=>{calls.status++;};
  s.player.command=name=>{if(name==='subtitle-buffer')calls.mpv++;};
  s.player.options.preferences=()=>({autohide:false});s.player.scrub={mode:'pointer'};
  s.player.tick();
  assert.deepEqual(calls,{passive:0,status:0,mpv:0,tick:1});
  s.player.scrub=null;s.player.tick();
  assert.deepEqual(calls,{passive:1,status:1,mpv:1,tick:2});
 } finally {global.document=prior;}
});

test('lost pointer release watchdog cancels the unconfirmed preview and resumes at actual playback time',()=>{
 const s=setup(),oldSetTimeout=global.setTimeout,oldClearTimeout=global.clearTimeout,oldNow=Date.now;
 const timers=[];let now=1000,resumed=0;
 global.setTimeout=(fn,ms)=>{const timer={fn,ms};timers.push(timer);return timer;};global.clearTimeout=()=>{};Date.now=()=>now;
 try {
  s.player.translator.resume=()=>{s.player.translator.suspended=false;resumed++;};
  s.player.pollEmbedded=()=>{};s.player.startScrub('pointer',false);s.player.updateScrub(90,'pointer');
  now+=1900;timers.at(-1).fn();
  assert.equal(s.player.scrub,null);assert.equal(s.commands.length,0);assert.equal(resumed,1);
  assert.equal(s.player.translator.suspended,false);
 } finally {global.setTimeout=oldSetTimeout;global.clearTimeout=oldClearTimeout;Date.now=oldNow;}
});

test('a reported position after playback restart resolves a seek that lands away from the requested timestamp',()=>{
 const s=setup(),prior=global.document;global.document=s.doc;
 try {
  s.player.seek(90);s.player.event('time',10);assert.equal(s.player.seekPending.position,90);
  s.player.event('cache-ready');s.player.event('time',87);assert.equal(s.player.seekPending,null);assert.equal(s.position.textContent,'01:27');assert.equal(s.seek.value,725);
 } finally {global.document=prior;}
});

test('remote seek debounces while paused and seek errors restore the reported position',async()=>{
 const s=setup(),prior=global.document;global.document=s.doc;
 try {
  s.player.model.paused=true;s.player.model.phase='paused';s.player.options.toast=()=>{};
  s.player.key(21);assert.deepEqual(s.commands,[]);assert.equal(s.player.translator.suspended,true);assert.equal(s.position.textContent,'00:00');
  await wait(320);assert.deepEqual(s.commands,[['seek',0]]);assert.match(s.nodes['[data-loading-text]'].textContent,/正在跳转到 00:00/);
  s.player.event('time',0);assert.equal(s.player.seekPending,null);assert.equal(s.player.model.paused,true);assert.equal(Number(s.seek.value),0);
  s.player.key(21);await wait(320);assert.equal(s.commands.length,1);
  s.player.key(22);await wait(320);assert.deepEqual(s.commands,[['seek',0],['seek',10]]);
  s.player.event('command-error','failed');assert.equal(s.player.seekPending,null);assert.equal(s.position.textContent,'00:00');assert.equal(s.preview.hidden,true);
 } finally {global.document=prior;}
});

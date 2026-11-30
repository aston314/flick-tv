const test = require('node:test');
const assert = require('node:assert/strict');
const {Controller,normalized} = require('./translation.js');
const Subs = require('./subtitles.js');

function setup(cues, rolling=false) {
  const calls=[],updates=[];
  const controller=new Controller({request:(path,method,body,done)=>{
    const call={path,body,done,aborted:false};calls.push(call);return {abort(){call.aborted=true;}};
  },update:(cues,mode)=>updates.push({cues,mode})});
  controller.reset('subtitle:en',cues,'eng',rolling);
  controller.configure('bilingual','zh');
  return {controller,calls,updates};
}
const cues = Array.from({length:30},(_,i)=>({start:i*4,end:i*4+3,text:'Line '+i}));
function succeed(call) {call.done(null,{cues:call.body.cues.map(c=>({id:c.id,text:'译文 '+c.text}))});}

test('eight cues share one request with IDs and no timestamps; results retain exact timing',()=>{
  const {controller,calls,updates}=setup(cues);
  assert.equal(calls.length,1);assert.equal(calls[0].body.cues.length,8);
  assert.deepEqual(Object.keys(calls[0].body.cues[0]),['id','text']);
  controller.tick(2);assert.equal(calls.length,1);
  succeed(calls[0]);
  assert.deepEqual(updates.at(-1).cues[5],{start:20,end:23,text:'译文 Line 5'});
  controller.tick(2);assert.equal(calls.length,2);assert.equal(calls[1].body.cues[0].text,'Line 8');
});

test('seeking cancels irrelevant work and prioritizes the new position; stale results are ignored',()=>{
  const {controller,calls,updates}=setup(cues);
  controller.seek(80);assert.equal(calls[0].aborted,true);assert.equal(calls[1].body.cues[0].text,'Line 20');
  const count=updates.length;succeed(calls[0]);assert.equal(updates.length,count);
  succeed(calls[1]);assert.equal(updates.at(-1).cues[0].start,80);
  controller.seek(0);assert.equal(calls[2].body.cues[0].text,'Line 0');
});

test('changing track, target, disabling and closing cancel requests and cannot leak old translations',()=>{
  const {controller,calls,updates}=setup(cues);
  controller.reset('other',cues,'jpn');succeed(calls[0]);assert.equal(updates.at(-1).cues.length,0);
  controller.tick(0);controller.configure('bilingual','en');assert.equal(calls[1].aborted,true);
  succeed(calls[1]);assert.equal(updates.at(-1).cues.length,0);
  controller.configure('off','en');assert.equal(calls[2].aborted,true);
  controller.configure('bilingual','en');controller.close();assert.equal(calls[3].aborted,true);
  succeed(calls[3]);assert.equal(controller.document,'');assert.deepEqual(controller.results,{});
});

test('malformed mappings never publish partial results; 429 respects backoff without a retry storm',()=>{
  const {controller,calls,updates}=setup(cues);
  calls[0].done(null,{cues:[{id:'wrong',text:'wrong'}]});assert.equal(updates.at(-1).cues.length,0);
  controller.tick(0);assert.equal(calls.length,1);
  controller.retry();assert.equal(calls.length,2);
  calls[1].done(Object.assign(new Error('busy'),{status:429,retryAfter:120}));
  assert.ok(controller.retryAt>Date.now()+119000);assert.match(controller.status(),/服务繁忙/);
  controller.tick(0);assert.equal(calls.length,2);
});

test('rolling embedded cues deduplicate by time/text and remain bounded; bitmap sources issue no request',()=>{
  const {controller,calls}=setup([],true);assert.equal(calls.length,0);
  controller.append(cues.slice(0,10));controller.append(cues.slice(2,8));assert.equal(controller.cues.length,10);
  controller.tick(0);assert.equal(calls.length,1);
  controller.reset('',[]);controller.tick(0);assert.equal(calls.length,1);
  controller.reset('large',[],'auto',true);
  controller.append(Array.from({length:4000},(_,i)=>({start:i,end:i+1,text:'cue '+i})));assert.equal(controller.cues.length,3000);
  const same=normalized([{start:1,end:2,text:'hi'}]);assert.equal(same[0].id,normalized([{start:1,end:2,text:'hi'}])[0].id);
});

function overlay(){
  const primary={textContent:''},secondary={textContent:''},canvas={hidden:true,style:{}};
  const o=new Subs.Overlay({querySelector:s=>s==='canvas'?canvas:s.includes('primary')?primary:secondary,classList:{toggle(){}},style:{} });
  return {o,primary,secondary,canvas};
}
test('live original text survives translation updates and translated-only falls back until ready',()=>{
  const {o,primary,secondary}=overlay();o.setLiveText('Original');o.update(3);
  o.setTranslations([{start:1,end:5,text:'译文'}],'bilingual');assert.equal(primary.textContent,'Original');assert.equal(secondary.textContent,'译文');
  o.setTranslations([{start:1,end:5,text:'译文'}],'translated');assert.equal(primary.textContent,'译文');assert.equal(secondary.textContent,'');
  o.update(6);assert.equal(primary.textContent,'Original');
  o.setTranslations([],'off');assert.equal(primary.textContent,'Original');assert.equal(o.liveActive,true);
});
test('seeking cannot pair an old native cue with a translation at the new time',()=>{
  const {o,primary,secondary}=overlay();o.setLiveText('Old native cue','',18,21);o.update(19);
  o.setTranslations([{start:1,end:4,text:'新位置译文'}],'bilingual');o.update(2);
  assert.equal(primary.textContent,'');assert.equal(secondary.textContent,'新位置译文');
  o.setLiveText('New native cue','',1,4);assert.equal(primary.textContent,'New native cue');
});
test('downloaded ASS/SRT timed overlays apply the same delay to originals and translations',()=>{
  const {o,primary,secondary}=overlay();o.set('1\n00:00:01,000 --> 00:00:03,000\nHello\n','srt');
  o.setTranslations([{start:1,end:3,text:'你好'}],'bilingual');o.delay=2;o.update(2.5);
  assert.equal(primary.textContent,'');assert.equal(secondary.textContent,'');
  o.update(3.5);assert.equal(primary.textContent,'Hello');assert.equal(secondary.textContent,'你好');
  o.visible=false;o.update(4);assert.equal(primary.textContent,'');assert.equal(secondary.textContent,'');
});
test('ASS layout rebuild preserves authored color/events and reserves space for bilingual captions',()=>{
  const source='[V4+ Styles]\nFormat: Name, Fontsize, PrimaryColour, Alignment, MarginV\nStyle: Default,42,&H0000FFFF,2,40\n[Events]\nDialogue: 0,0:00:00.00,0:00:06.00,Default,,0,0,0,,{\\i1}A journey begins.{\\i0}';
  const layout=Subs.layoutASS(source,245,1.5);
  assert.match(layout,/Default,63,&H0000FFFF,2,245/);assert.equal(layout.split('[Events]')[1],source.split('[Events]')[1]);
  const {o}=overlay();let resets=0;o.element.clientHeight=720;o.element.clientWidth=1280;
  o.renderer={setTrack(){resets++;},setCurrentTime(){}};o.assReady=true;o.assSource=source;o.assApplied=source;o.playResY=720;
  o.mode='bilingual';o.layoutStyles();o.layoutStyles();assert.equal(resets,1);
  o.mode='off';o.layoutStyles();assert.equal(resets,2);
});
test('swapping bilingual order preserves cue identity and keeps ASS and DOM captions apart',()=>{
  const {o,primary,secondary}=overlay();const classes={};o.element.classList.toggle=(name,value)=>classes[name]=value;
  o.text={style:{}};o.set('1\n00:00:01,000 --> 00:00:05,000\nOriginal','srt');o.update(2);
  o.setTranslations([{start:1,end:5,text:'译文'}],'bilingual');o.setOrder('translation-first');
  assert.equal(classes['translation-first'],true);assert.equal(primary.textContent,'Original');assert.equal(secondary.textContent,'译文');
  o.renderer={setCurrentTime(){}};o.update(2);assert.equal(o.text.style.paddingBottom,'50.4px');
  o.setOrder('original-first');assert.equal(classes['translation-first'],false);assert.equal(o.text.style.paddingBottom,'0px');
  o.setOrder('translation-first');o.setTranslations([{start:1,end:5,text:'译文'}],'translated');assert.equal(o.text.style.paddingBottom,'0px');assert.equal(primary.textContent,'译文');
});

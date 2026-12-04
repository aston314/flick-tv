const test=require('node:test'),assert=require('node:assert/strict');
const {Controller}=require('./translation.js');
const {Overlay}=require('./subtitles.js');
const cue=(start,i)=>({start,end:start+2,text:'We should leave together before the others arrive. '+i});
function setup(stream,cues,rolling=false){
 let now=1000;const calls=[],updates=[];
 const send=(body,onCue,done)=>{const r={body,onCue,done};calls.push(r);return{abort(){r.aborted=true;}};};
 const options={now:()=>now,update:(c,m)=>updates.push({c,m}),request:(p,m,b,d)=>send(b,null,d)};
 if(stream)options.stream=(p,b,c,d)=>send(b,c,d);
 const c=new Controller(options);c.reset('downloaded-srt',cues,'en',rolling);c.configure('bilingual','zh');
 return{c,calls,updates,advance(seconds){now+=seconds*1000;c.tick(c.position+seconds);}};
}
function success(r){const cues=r.body.cues.map(c=>({id:c.id,text:'我们一起出发。'}));if(r.onCue)cues.forEach(r.onCue);r.done(null,{cues});}
function drain(s){
 let count=0;
 while(s.calls.some(r=>!r.finished&&!r.aborted)){
  assert.ok(++count<100,'reserve must stop, rather than translating the whole document');
  s.calls.filter(r=>!r.finished&&!r.aborted).forEach(r=>{r.finished=true;success(r);});s.c.tick(s.c.position);
 }
}

for(const stream of [false,true]){
 const name=stream?'streaming':'JSON';
 test(name+' downloaded text fills a bounded reserve and refills in batches at a low watermark',()=>{
  const s=setup(stream,Array.from({length:200},(_,i)=>cue(20+i*5,i)));
  drain(s);assert.equal(Object.keys(s.c.results).length,48);
  assert.ok(s.calls.every(r=>r.body.cues.length<=8));
  const initial=s.calls.length;
  for(let i=0;i<60;i++)s.advance(1);
  assert.equal(s.calls.length,initial,'new cues crossing the old 60s edge must not start single-cue requests');
  for(let i=0;i<120;i++)s.advance(1);
  assert.ok(s.calls.length>initial,'low watermark must start refilling while a reserve remains');
  assert.equal(s.calls[initial].body.cues.length,8);
  assert.ok(Object.keys(s.c.results).length>=16,'do not wait until the buffer is empty');
  drain(s);assert.ok(Object.keys(s.c.results).length>48);
 });
 test(name+' prepares dialogue after a long silence and observes a five-minute/cue-count bound',()=>{
  const sparse=setup(stream,Array.from({length:100},(_,i)=>cue(600+i*45,i)));drain(sparse);
  assert.equal(sparse.calls[0].body.cues.length,7,'long silence must not cause 60s-edge single requests');
  assert.equal(Object.keys(sparse.c.results).length,7);
  sparse.c.tick(1);assert.equal(sparse.calls.length,1);
 });
 test(name+' retries a failed refill before its cues start without discarding the ready reserve',()=>{
  const s=setup(stream,Array.from({length:100},(_,i)=>cue(60+i*4,i)));
  const first=s.calls[0];success(first);first.finished=true;s.c.tick(0);
  const refill=s.calls.at(-1);refill.done(Object.assign(new Error('mapping'),{status:502,code:'mapping'}));refill.finished=true;
  assert.equal(Object.keys(s.c.results).length,8);assert.equal(s.c.blocked,false);
  s.advance(4);drain(s);
  assert.equal(Object.keys(s.c.results).length,48);assert.equal(s.c.stats.readyAfterEnd||0,0);
  assert.equal(s.c.stats.readyBeforeStart,48);
 });
 test(name+' seek discards the old refill target and stale results, retaining exact timestamps',()=>{
  const s=setup(stream,Array.from({length:250},(_,i)=>cue(20+i*5,i)));
  const old=s.calls.slice();s.c.seek(900);assert.ok(old.every(r=>r.aborted));
  old.forEach(success);assert.deepEqual(s.c.results,{});
  assert.ok(s.calls.slice(old.length).every(r=>r.body.cues.every(c=>!old.some(o=>o.body.cues.some(v=>v.id===c.id)))));
  drain(s);assert.equal(Object.keys(s.c.results).length,48);
  assert.ok(s.updates.at(-1).c.every(c=>c.start>=900));
  s.c.configure('bilingual','ja');assert.equal(Object.keys(s.c.results).length,0);
  s.c.close();assert.equal(s.c.reserve,null);
 });
 test(name+' passive embedded subtitles retain the available sixty-second window',()=>{
  const s=setup(stream,Array.from({length:200},(_,i)=>cue(20+i*5,i)),true);drain(s);
  assert.equal(Object.keys(s.c.results).length,9);assert.equal(s.c.reserve,null);
 });
 test(name+' dense dialogue replenishes missing groups rather than single cues at a moving count edge',()=>{
  const s=setup(stream,Array.from({length:800},(_,i)=>cue(30+i/2,i)));drain(s);
  const initial=s.calls.length;
  assert.equal(Object.keys(s.c.results).length,144,'dense reserves may need successive bounded refill groups to pass the low watermark');
  for(let i=0;i<20;i++)s.advance(1);
  assert.ok(s.calls.length>initial);assert.equal(s.calls[initial].body.cues.length,8);
  drain(s);assert.ok(s.calls.every(r=>r.body.cues.length>1));
 });
 test(name+' the first untranslated hole triggers repair despite farther ready captions',()=>{
  const s=setup(stream,Array.from({length:120},(_,i)=>cue(30+i*5,i)));drain(s);
  const hole=s.c.cues[10];delete s.c.results[hole.id];s.c.tick(0);
  assert.ok(s.calls.at(-1).body.cues.some(c=>c.id===hole.id),'a later ready cue cannot hide an earlier gap');
 });
 test(name+' failed cue cooldown permits later refill and in-flight cues are never counted as ready',()=>{
  const s=setup(stream,Array.from({length:100},(_,i)=>cue(60+i*4,i)));
  const failed=s.calls[0],failedIDs=failed.body.cues.map(c=>c.id);
  failed.done(Object.assign(new Error('mapping'),{status:502,code:'mapping'}));
  s.c.tick(0);assert.equal(s.calls.length,2,'later cues may fill during a batch-specific backoff');
  assert.ok(s.calls[1].body.cues.every(c=>failedIDs.indexOf(c.id)<0));
  assert.equal(Object.keys(s.c.results).length,0,'in-flight is not a completed reserve');
  s.c.tick(0);assert.equal(s.calls.length,2,'no duplicate in-flight dispatch');
  success(s.calls[1]);assert.equal(s.c.lastError.resolvedAt,undefined,'another batch cannot mark the failed hole resolved');s.advance(4);
  assert.ok(s.calls.at(-1).body.cues.some(c=>c.id===failedIDs[0]),'failed earlier hole is retried first at its deadline');
 });
}

test('streaming current dialogue has an independent urgent slot while the downloaded reserve refills',()=>{
 const s=setup(true,Array.from({length:100},(_,i)=>cue(1+i*5,i)));
 assert.equal(s.calls.length,2);assert.equal(s.calls[0].body.priority,'urgent');assert.equal(s.calls[0].body.cues.length,3);
 assert.equal(s.calls[1].body.priority,'background');assert.equal(s.calls[1].body.cues.length,8);
 s.advance(1);assert.equal(s.calls.length,2,'no duplicate requests for in-flight cues');
 const r=s.calls[0];r.onCue({id:r.body.cues[0].id,text:'现在走。'});
 assert.equal(s.updates.at(-1).c[0].text,'现在走。');assert.ok(s.c.background);
});

test('a late successful retry is counted as late and never shown over the next cue or pauses playback',()=>{
 const primary={textContent:''},secondary={textContent:''},canvas={hidden:true,style:{}};
 const o=new Overlay({querySelector:s=>s==='canvas'?canvas:s.includes('primary')?primary:secondary,classList:{toggle(){}},style:{}});
 o.set('1\n00:00:01,000 --> 00:00:03,000\nWe need to leave.\n\n2\n00:00:04,000 --> 00:00:08,000\nPlease wait here.','srt');
 const s=setup(true,o.original.cues);s.c.options.update=(c,m)=>o.setTranslations(c,m);
 s.c.options.pause=()=>assert.fail('translation must not pause video');
 s.advance(5);o.update(5);success(s.calls[0]);
 assert.equal(s.c.stats.readyAfterEnd,1);assert.equal(s.c.stats.readyDuringCue,1);
 assert.equal(primary.textContent,'Please wait here.');assert.equal(secondary.textContent,'我们一起出发。');
 o.update(9);assert.equal(primary.textContent,'');assert.equal(secondary.textContent,'');
});

test('continuous playback survives three failed refill attempts with all dialogue ready at its deadline',()=>{
 let now=0,position=0,failures=0,checked=0;const jobs=[],batches=[];
 const c=new Controller({now:()=>now,update(){},stream(path,body,onCue,done){
  const job={due:now+2000,body,onCue,done};jobs.push(job);batches.push(body.cues.length);
  return{abort(){job.aborted=true;}};
 }});
 c.reset('full-srt',Array.from({length:180},(_,i)=>cue(30+i*5,i)),'en',false);c.configure('bilingual','zh');
 const checkedIDs=new Set();
 for(;position<=900;position+=0.25){
  now=position*1000;c.tick(position);
  for(const job of jobs.filter(j=>!j.ended&&!j.aborted&&j.due<=now)){
   job.ended=true;
   if(position>120&&failures<3){failures++;job.done(Object.assign(new Error('temporary'),{status:502,code:'mapping'}));continue;}
   const cues=job.body.cues.map(c=>({id:c.id,text:'我们一起出发。'}));cues.forEach(job.onCue);job.done(null,{cues});
  }
  for(const cue of c.cues)if(cue.start<=position&&!checkedIDs.has(cue.id)){
   checkedIDs.add(cue.id);checked++;assert.ok(c.results[cue.id],'translation must be ready at cue start '+cue.start);
  }
 }
 assert.equal(failures,3);assert.equal(c.blocked,false);assert.equal(checked,175);
 assert.equal(c.stats.readyAfterEnd||0,0);assert.equal(c.stats.readyDuringCue||0,0);
 assert.equal(c.stats.backgroundSingles||0,0);assert.ok(batches.every(n=>n>1));
 assert.equal(c.stats.leadMs.length,64,'deadline diagnostics remain bounded');
});

test('an imminent cue may expedite once during its own cooldown, with no per-tick retry loop',()=>{
 const s=setup(true,[cue(10,0)]);
 s.calls[0].done(Object.assign(new Error('mapping'),{code:'mapping',status:502}));s.c.tick(0);
 assert.equal(s.calls.length,2);
 s.calls[1].done(Object.assign(new Error('mapping'),{code:'mapping',status:502}));
 for(let i=0;i<10;i++)s.c.tick(0);
 assert.equal(s.calls.length,2);assert.equal(s.c.blocked,false);
 s.advance(8);assert.equal(s.calls.length,3);
});

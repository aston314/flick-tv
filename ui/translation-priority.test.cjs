const test=require('node:test'),assert=require('node:assert/strict');
const {Controller,normalized}=require('./translation.js');
function setup(cues=[]){
 let now=1000,rescans=0;const calls=[],updates=[],cacheReads=[];
 const c=new Controller({now:()=>now,stream(path,payload,onCue,done){const call={path,payload,onCue,done,aborted:false};calls.push(call);return{abort(){call.aborted=true;}};},request(path,method,body,done){const r={path,body,done};cacheReads.push(r);return{abort(){r.aborted=true;}};},rescan(){rescans++;c.scanStatus={inFlight:true};},update:(cues,mode)=>updates.push({cues,mode})});
 c.position=100;c.reset('film:track',cues,'en',true);c.configure('bilingual','zh');
 return {c,calls,updates,cacheReads,advance(ms){now+=ms;c.tick(c.position);},rescans:()=>rescans};
}
const cue=(start,text='We should leave this place together before the others return.')=>({start,end:start+4,text});
function success(call){call.payload.cues.forEach(c=>call.onCue({id:c.id,text:'我们一起离开这里。'}));call.done(null,{cues:call.payload.cues.map(c=>({id:c.id,text:'我们一起离开这里。'}))});}

test('urgent has an independent slot and publishes a closed cue before a background batch finishes',()=>{
 const s=setup(Array.from({length:8},(_,i)=>cue(140+i*2,'Future sentence '+i)));
 assert.equal(s.calls.length,1);assert.equal(s.calls[0].payload.priority,'background');assert.equal(s.calls[0].payload.cues.length,8);
 s.c.append([cue(101)]);s.c.tick(100);
 assert.equal(s.calls.length,2);assert.equal(s.calls[1].payload.priority,'urgent');assert.equal(s.calls[0].aborted,false);
 const c=s.calls[1].payload.cues[0];s.calls[1].onCue({id:c.id,text:'马上走。'});
 assert.ok(s.updates.at(-1).cues.some(c=>c.start===101&&c.text==='马上走。'));
 assert.ok(s.c.pending&&s.c.background,'both requests can remain in flight after first cue');
});

test('ordinary playback subscribes to the existing background cue when it becomes urgent',()=>{
 const s=setup([cue(120)]);assert.equal(s.calls.length,1);
 s.c.tick(110);s.c.tick(115);
 assert.equal(s.calls.length,1);assert.equal(s.calls[0].aborted,false);
 success(s.calls[0]);assert.equal(s.updates.at(-1).cues[0].start,120);
});

test('new fallback requests an immediate scan, waits at most 200ms and survives repeated native polls',()=>{
 const s=setup();s.c.preferCached=true;s.c.append([cue(99)],true);s.c.tick(100);
 assert.equal(s.rescans(),1);assert.equal(s.calls.length,0);
 s.advance(150);s.c.append([cue(99)],true);s.c.tick(100);
 assert.equal(s.calls.length,0);assert.equal(s.rescans(),1);
 s.advance(50);assert.equal(s.calls.length,1);assert.equal(s.calls[0].payload.priority,'urgent');
 assert.equal(s.c.stats.scanPendingAtFallback,1);
});

test('a completed immediate scan replaces native fallback without a duplicate request',()=>{
 const s=setup();s.c.preferCached=true;const original=cue(99);
 s.c.append([original],true);s.c.tick(100);assert.equal(s.calls.length,0);
 s.c.scanStatus={inFlight:false,state:'ready',scan:{performed:true,sequence:1}};
 s.c.append([{...original,start:99.01,end:103.01}]);s.c.tick(100);
 assert.equal(s.calls.length,1);assert.equal(s.c.stats.replacedByPrimary,1);
 assert.ok(s.c.cues.every(c=>!c.fallback));
 s.advance(200);assert.equal(s.calls.length,1);
});

test('primary timing correction aliases an in-flight fallback in either lane',()=>{
 const s=setup();s.c.preferCached=true;s.c.append([cue(99)],true);s.c.tick(100);s.advance(200);
 const request=s.calls[0],old=request.payload.cues[0];
 s.c.append([cue(99.01)]);s.c.tick(100);
 assert.equal(s.calls.length,1);assert.equal(request.aborted,false);
 request.onCue({id:old.id,text:'继续走。'});
 assert.equal(s.updates.at(-1).cues[0].start,99.01);assert.equal(s.updates.at(-1).cues[0].text,'继续走。');
});

test('seek, subtitle switch, target change and close cancel obsolete lanes and reject their late cues',()=>{
 const s=setup([cue(101),cue(140)]);assert.equal(s.calls.length,2);
 const old=s.calls.slice();s.c.seek(300);
 assert.ok(old.every(c=>c.aborted));
 for(const r of old)r.onCue({id:r.payload.cues[0].id,text:'过期'});
 assert.deepEqual(s.c.results,{});
 s.c.reset('other',[cue(301),cue(340)],'en',true);s.c.tick(300);const current=s.calls.slice(-2);
 s.c.configure('bilingual','ja');assert.ok(current.every(c=>c.aborted));
 const latest=s.calls.slice(-2);s.c.close();assert.ok(latest.every(c=>c.aborted));
 for(const r of latest)r.onCue({id:r.payload.cues[0].id,text:'过期'});
 assert.deepEqual(s.c.results,{});
});

test('confirmed stream prefix remains visible after EOF and late success cannot clear shared 429 backoff',()=>{
 const s=setup([cue(101),cue(105),cue(140)]),urgent=s.calls[0],bg=s.calls[1];
 urgent.onCue({id:urgent.payload.cues[0].id,text:'确认的一句'});
 urgent.done(Object.assign(new Error('busy'),{status:429,retryAfter:30}));
 const retry=s.c.retryAt;success(bg);assert.equal(s.c.retryAt,retry);
 assert.ok(s.updates.at(-1).cues.some(c=>c.text==='确认的一句'));
 s.advance(200);assert.equal(s.calls.length,2);
});

test('unexpected cue IDs do not enter the timeline and same-language tracks issue no requests',()=>{
 const s=setup([cue(101)]);s.calls[0].onCue({id:'unknown',text:'错位'});s.calls[0].done(null,{cues:[]});assert.deepEqual(s.c.results,{});
 const chinese=setup();chinese.c.reset('Chinese',[cue(101,'我们现在就出发，大家一起去寻找新的家园。')],'zh-Hans',true);chinese.c.tick(100);assert.equal(chinese.calls.length,0);
});

test('native-to-cache acquisition handoff preserves in-flight stream and corrected cue identity',()=>{
 const s=setup();s.c.preferCached=true;s.c.append([cue(99)],true);s.c.tick(100);s.advance(200);
 const flight=s.calls[0],generation=s.c.generation,originals=s.c.cues.slice();
 s.c.adoptCachedSource('torrent:hash:0:3',originals,'en',{hash:'a'.repeat(40),fileId:0,track:{id:3,language:'en',codec:'S_TEXT/UTF8'}});
 assert.equal(s.c.generation,generation);assert.equal(flight.aborted,false);
 s.cacheReads[0].done(null,{tracks:[{id:3}],cues:[]});
 s.c.append([cue(99.01)]);s.c.tick(100);
 assert.equal(s.calls.length,1,'adopting TorrServer must not restart the same translation');
 flight.onCue({id:flight.payload.cues[0].id,text:'交接后继续显示。'});
 assert.equal(s.updates.at(-1).cues[0].start,99.01);assert.equal(s.updates.at(-1).cues[0].text,'交接后继续显示。');
});

test('scrubbing a downloaded subtitle freezes refill and UI publication while an in-flight result is retained',()=>{
 const s=setup();
 s.c.reset('downloaded.srt',[cue(101)],'en',false);s.c.tick(100);
 const request=s.calls[0],id=request.payload.cues[0].id;
 assert.equal(request.payload.priority,'urgent');
 const updatesBefore=s.updates.length;
 s.c.suspend();
 s.c.append([cue(108)]);s.c.tick(108);
 assert.equal(s.calls.length,1,'no additional request starts during a scrub');
 assert.equal(request.aborted,false,'the already dispatched request is allowed to finish');
 request.onCue({id,text:'拖动期间完成的译文'});
 request.done(null,{cues:[{id,text:'拖动期间完成的译文'}]});
 assert.equal(s.c.results[id],'拖动期间完成的译文');
 assert.equal(s.updates.length,updatesBefore,'the visible subtitle/status is held until resume');
 s.c.resume(108);
 assert.ok(s.updates.at(-1).cues.some(c=>c.text==='拖动期间完成的译文'));
 assert.equal(s.c.suspended,false);
});

test('AbortError is a quiet cancellation and never enters mapping retry or backoff',()=>{
 const s=setup([cue(101)]),call=s.calls[0];
 const aborted=new Error('aborted');aborted.name='AbortError';aborted.code='aborted';
 call.done(aborted);
 assert.equal(s.c.failures,0);
 assert.equal(s.c.retryAt,0);
 assert.equal(s.c.lastError,null);
 assert.deepEqual(s.c.errorHistory,[]);
 assert.equal(s.c.cueRetries[call.payload.cues[0].id],undefined);
});

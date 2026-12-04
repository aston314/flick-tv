const test=require('node:test'),assert=require('node:assert/strict');
const {Controller}=require('./translation.js');
const {Overlay}=require('./subtitles.js');
const first={start:1,end:4,text:'We should leave this place before the others come back.'};
const next={start:6,end:9,text:'Please remember to bring the maps and the warm clothes.'};
function setup(stream){
 let now=1000;const calls=[],updates=[];
 const options={now:()=>now,request(path,method,body,done){calls.push({body,done});return{abort(){}};},update:(cues,mode)=>updates.push({cues,mode})};
 if(stream)options.stream=(path,body,onCue,done)=>{calls.push({body,onCue,done});return{abort(){}};};
 const c=new Controller(options);c.reset('opensubtitles-public:downloaded-srt',[first],'en',false);c.configure('bilingual','zh');
 return{c,calls,updates,advance(ms){now+=ms;c.tick(c.position);},now:()=>now};
}
function succeed(call){const cues=call.body.cues.map(c=>({id:c.id,text:'我们一起出发。'}));if(call.onCue)cues.forEach(call.onCue);call.done(null,{cues});}

for(const stream of [false,true])test((stream?'streaming':'JSON')+' downloaded subtitles automatically recover after three transient failures',()=>{
 const s=setup(stream);succeed(s.calls[0]);s.c.append([next]);s.c.tick(0);
 for(let i=0;i<3;i++){
  const call=s.calls.at(-1);call.done(Object.assign(new Error('temporary connection failure'),{status:502,code:'unavailable'}));
  assert.equal(s.c.blocked,false,'transient errors must not permanently latch playback translation');
  assert.equal(Object.keys(s.c.results).length,1,'already translated captions remain available');
  assert.match(s.c.status(),/秒后自动重试/);
  const count=s.calls.length,wait=s.c.retryAt-s.now();s.advance(wait-1);assert.equal(s.calls.length,count);
  s.advance(1);assert.equal(s.calls.length,count+1,'next attempt requires no button press');
 }
 succeed(s.calls.at(-1));assert.equal(s.c.failures,0);assert.equal(s.c.retryAt,0);assert.equal(s.c.blocked,false);
 assert.equal(Object.keys(s.c.results).length,2);assert.ok(s.c.lastError.resolvedAt);
});

test('Retry-After survives the third rate limit and repeated manual retry',()=>{
 const s=setup(true);
 for(let i=0;i<3;i++){
  s.calls.at(-1).done(Object.assign(new Error('busy'),{status:429,code:'rate_limited',retryAfter:120}));
  const before=s.calls.length,deadline=s.c.retryAt;s.c.retry();assert.equal(s.c.retryAt,deadline);assert.equal(s.calls.length,before);
  s.advance(119999);assert.equal(s.calls.length,before);s.advance(1);assert.equal(s.calls.length,before+1);
 }
 assert.equal(s.c.blocked,false);succeed(s.calls.at(-1));assert.equal(s.c.failures,0);
});

test('retry delays cap at sixty seconds and diagnostic history is bounded without storing dialogue or provider bodies',()=>{
 const s=setup(false);
 for(let i=0;i<15;i++){
  s.calls.at(-1).done(Object.assign(new Error('private upstream payload'),{status:503,code:'unavailable'}));
  const wait=s.c.retryAt-s.now();assert.ok(wait>0&&wait<=60000);assert.equal(s.c.blocked,false);s.advance(wait);
 }
 assert.equal(s.c.errorHistory.length,8);assert.ok(s.c.failures<=10);
 const history=JSON.stringify(s.c.errorHistory);assert.doesNotMatch(history,/private|maps|clothes|source_text/);
});

test('explicit provider rejection stays actionable and an invalid batch never triggers repeated automatic requests',()=>{
 for(const code of ['filtered','invalid_batch']){
  const s=setup(true);s.calls[0].done(Object.assign(new Error('rejected'),{status:code==='filtered'?422:400,code}));
  assert.equal(s.c.blocked,true);s.advance(600000);assert.equal(s.calls.length,1);assert.doesNotMatch(s.c.status(),/自动重试/);
  s.c.retry();assert.equal(s.calls.length,2);
 }
});

test('downloaded SRT original remains visible while translation waits for automatic retry',()=>{
 const primary={textContent:''},secondary={textContent:''},canvas={hidden:true,style:{}};
 const overlay=new Overlay({querySelector:s=>s==='canvas'?canvas:s.includes('primary')?primary:secondary,classList:{toggle(){}},style:{}});
 overlay.set('1\n00:00:01,000 --> 00:00:04,000\n'+first.text,'srt');overlay.update(2);
 const s=setup(true);s.c.options.update=(cues,mode)=>overlay.setTranslations(cues,mode);
 s.calls[0].done(new Error('temporary failure'));assert.equal(primary.textContent,first.text);assert.equal(secondary.textContent,'');
 s.advance(s.c.retryAt-s.now());succeed(s.calls.at(-1));assert.equal(primary.textContent,first.text);assert.equal(secondary.textContent,'我们一起出发。');
});

test('closing during backoff cannot start a retry or accept a late result',()=>{
 const s=setup(true);s.calls[0].done(new Error('offline'));s.c.close();s.advance(600000);assert.equal(s.calls.length,1);assert.deepEqual(s.c.results,{});assert.deepEqual(s.c.errorHistory,[]);
});

test('a later lane mapping error, manual retry and target switch cannot erase an earlier shared 429 deadline',()=>{
 const s=setup(true);s.c.translationFailed(Object.assign(new Error('busy'),{status:429,code:'rate_limited',retryAfter:120}));
 const deadline=s.c.retryAt;
 s.c.translationFailed(Object.assign(new Error('mapping'),{status:502,code:'mapping'}),s.c.cues);
 s.c.retry();assert.equal(s.c.retryAt,deadline);assert.equal(s.calls.length,1);assert.match(s.c.status(),/服务繁忙/);
 s.c.configure('bilingual','ja');assert.equal(s.c.retryAt,deadline);assert.equal(s.calls.length,1);
 s.c.reset('other',s.c.cues,'en',false);s.c.tick(0);assert.equal(s.c.retryAt,deadline);assert.equal(s.calls.length,1);
 s.advance(120000);assert.equal(s.calls.length,2);
});

const test=require('node:test'),assert=require('node:assert/strict');
const {Controller,normalized}=require('./translation.js');
const source=()=>({hash:'a'.repeat(40),fileId:2,track:{id:3,language:'en',codec:'S_TEXT/UTF8'}});
const saved=[{start:300,end:303,text:'Hello everyone, we should leave now.',translated:'我们出发吧。'},{start:304,end:307,text:'The door is open, come with me.',translated:'门开着，跟我来。'}];
function setup(){const calls=[],originals=[],updates=[];const c=new Controller({request:(path,method,body,done)=>{const call={path,body,done,aborted:false};calls.push(call);return{abort(){call.aborted=true;}};},original:(cues,track)=>originals.push({cues,track}),update:(cues,mode)=>updates.push({cues,mode})});c.configure('bilingual','zh');c.position=300;c.reset('session-A',[],'en',true,source());return {c,calls,originals,updates};}
function restore(call,cues=saved){call.done(null,{tracks:[source().track],cues});}

test('restored originals and translations display before live extraction without HY calls',()=>{
 const s=setup();assert.equal(s.calls[0].path,'/api/subtitles/translation-cache');s.c.tick(300);assert.equal(s.calls.length,1);
 restore(s.calls[0]);s.c.tick(300);assert.equal(s.calls.length,1);assert.equal(s.originals[0].cues[0].text,saved[0].text);assert.equal(s.updates.at(-1).cues[0].text,saved[0].translated);
 s.c.append(saved);s.c.tick(300);assert.equal(s.calls.length,1);
 s.c.append([{start:308,end:311,text:'Only this new cue should be translated.'}]);s.c.tick(300);
 assert.equal(s.calls.length,2);assert.equal(s.calls[1].path,'/api/subtitles/translate');assert.equal(s.calls[1].body.cues.length,1);assert.equal(s.calls[1].body.cues[0].start,308);assert.equal(s.calls[1].body.cache.hash,'a'.repeat(40));
});

test('new playback IDs and different batches reuse the same stable source; target switches stay isolated',()=>{
 const s=setup();restore(s.calls[0]);s.c.reset('session-B',[],'en',true,source());assert.equal(s.calls[1].body.source.hash,s.calls[0].body.source.hash);
 s.c.configure('bilingual','ja');assert.equal(s.calls[1].aborted,true);const latest=s.calls.at(-1);assert.equal(latest.body.targetLanguage,'ja');
 restore(s.calls[1]);assert.equal(Object.keys(s.c.results).length,0);
 latest.done(null,{tracks:[source().track],cues:saved.map(c=>({...c,translated:'日本語'}))});s.c.tick(300);assert.equal(s.updates.at(-1).cues[0].text,'日本語');
});

test('seek cancels obsolete cache reads and close rejects late originals and translations',()=>{
 const s=setup();s.c.seek(2700);assert.equal(s.calls[0].aborted,true);assert.equal(s.calls.at(-1).body.position,2700);
 restore(s.calls[0]);assert.equal(s.originals.length,0);
 const current=s.calls.at(-1);s.c.close();assert.equal(current.aborted,true);restore(current);assert.equal(s.originals.length,0);assert.equal(s.c.cache,null);assert.deepEqual(s.c.cues,[]);assert.deepEqual(s.c.results,{});
});

test('ASS packets retain styles and independent overlapping cue identity in persistence payloads',()=>{
 const s=setup();restore(s.calls[0],[]);
 const cues=[{start:300,end:303,text:'Hello',ass:'0,0,Red,,0,0,0,,Hello'},{start:300,end:303,text:'Hello',ass:'1,0,Blue,,0,0,0,,Hello'}];
 s.c.append(cues);s.c.tick(300);const batch=s.calls.at(-1).body.cues;
 assert.equal(batch.length,2);assert.notEqual(batch[0].id,batch[1].id);assert.equal(batch[0].ass,cues[0].ass);assert.equal(batch[0].start,300);assert.equal(batch[0].end,303);
});

test('a full rolling restore keeps cue and result maps bounded together',()=>{
 const s=setup();s.c.append(Array.from({length:3000},(_,i)=>({start:i,end:i+1,text:'original '+i})));
 restore(s.calls[0],Array.from({length:3000},(_,i)=>({start:3000+i,end:3001+i,text:'restored '+i,translated:'译文'})));
 assert.equal(s.c.cues.length,3000);assert.ok(Object.keys(s.c.results).length<=3000);
 const keep=new Set(s.c.cues.map(c=>c.id));assert.ok(Object.keys(s.c.results).every(id=>keep.has(id)));
});

test('restored native gap translations transfer to matching Go cues with authoritative timing',()=>{
 const s=setup();restore(s.calls[0],[{...saved[0],fallback:true}]);
 assert.equal(s.c.cues[0].fallback,true);assert.equal(s.updates.at(-1).cues[0].fallback,true);
 s.c.append([{start:300.01,end:303.01,text:saved[0].text}]);
 assert.equal(s.c.cues.length,1);assert.equal(s.c.cues[0].fallback,undefined);
 assert.equal(s.c.results[s.c.cues[0].id],'我们出发吧。');
 assert.equal(s.updates.at(-1).cues[0].fallback,undefined);
});

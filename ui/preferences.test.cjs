const test=require('node:test'),assert=require('node:assert/strict');
const {Store}=require('./preferences.js');
function harness(){
 const prefs={seekStep:15,resume:false,autoNext:false,autohide:false,subtitleLanguages:'zh,en',subtitleSize:31,subtitleDelay:1.5,subtitleOrder:'translation-first'},requests=[],updates=[];
 const store=new Store({get:()=>prefs,request(path,method,payload,done){requests.push({path,method,payload,done});},update:s=>updates.push({error:s.error&&s.error.message,saving:!!s.saving})});
 store.load(prefs);
 return {prefs,store,requests,updates,reply(index,error){const r=requests[index];r.done(error,error?undefined:{preferences:{...r.payload},keyConfigured:false});}};
}
test('one confirmed subtitle choice saves immediately without altering existing playback preferences',()=>{
 const {store,prefs,requests,reply}=harness();store.save();assert.equal(requests.length,0);
 prefs.subtitleLanguages='eng';store.save();assert.equal(requests.length,1);
 assert.equal(requests[0].path,'/api/settings');assert.equal(requests[0].method,'PUT');
 assert.deepEqual(requests[0].payload,{...prefs});assert.equal(store.status('subtitleLanguages'),'saving');
 assert.equal(requests[0].payload.subtitleSize,31);assert.equal(requests[0].payload.resume,false);assert.equal(requests[0].payload.seekStep,15);
 reply(0);assert.equal(store.status('subtitleLanguages'),'saved');assert.equal(store.status('subtitleSize'),'idle');
 store.save();assert.equal(requests.length,1,'unchanged confirmations do not write again');
});
test('rapid page and player changes serialize snapshots and never replace the newest in-memory choice',()=>{
 const {store,prefs,requests,reply}=harness();
 prefs.subtitleLanguages='eng';store.save();prefs.subtitleSize=36;store.save();prefs.subtitleSize=44;store.save();prefs.subtitleOrder='original-first';store.save();
 assert.equal(requests.length,1);assert.equal(requests[0].payload.subtitleSize,31);
 reply(0);assert.equal(prefs.subtitleSize,44);assert.equal(requests.length,2);
 assert.equal(requests[1].payload.subtitleLanguages,'eng');assert.equal(requests[1].payload.subtitleSize,44);assert.equal(requests[1].payload.subtitleOrder,'original-first');
 assert.equal(store.status('subtitleLanguages'),'saved');assert.equal(store.status('subtitleSize'),'saving');
 reply(1);assert.equal(store.status('subtitleSize'),'saved');assert.equal(store.error,null);assert.equal(store.saving,null);
});
test('save failure keeps effective choices unsaved and retries the exact latest values on request',()=>{
 const {store,prefs,requests,reply}=harness();prefs.subtitleSize=36;store.save();reply(0,new Error('disk full'));
 assert.equal(prefs.subtitleSize,36);assert.equal(store.status('subtitleSize'),'error');assert.equal(store.confirmed.subtitleSize,31);
 assert.equal(requests.length,1,'a failed request does not retry forever');
 store.retry();assert.equal(requests.length,2);assert.equal(store.status('subtitleSize'),'saving');
 reply(1);assert.equal(store.status('subtitleSize'),'saved');assert.equal(store.error,null);
});
test('an older failure cannot block a newer choice, and restoring an in-flight value is written back',()=>{
 const {store,prefs,requests,reply}=harness();prefs.subtitleSize=36;store.save();prefs.subtitleSize=44;store.save();
 reply(0,new Error('offline'));assert.equal(requests.length,2);assert.equal(requests[1].payload.subtitleSize,44);
 reply(1);assert.equal(store.confirmed.subtitleSize,44);
 prefs.subtitleSize=36;store.save();prefs.subtitleSize=44;store.save();
 reply(2);assert.equal(requests.length,4);assert.equal(requests[3].payload.subtitleSize,44);
 reply(3);assert.equal(store.confirmed.subtitleSize,44);
});
test('unconfirmed or mismatched success replies remain retryable and do not claim persistence',()=>{
 for(const response of [null,{}, {preferences:{subtitleSize:36}}]){
  const {store,prefs,requests,reply}=harness();prefs.subtitleSize=36;store.save();requests[0].done(null,response);
  assert.equal(store.status('subtitleSize'),'error');assert.equal(store.confirmed.subtitleSize,31);
  store.retry();reply(1);assert.equal(store.status('subtitleSize'),'saved');
 }
});
test('nested TMDB episode trim settings compare by value and survive confirmation',()=>{
 const {store,prefs,requests}=harness();
 prefs.episodeTrims={'1396':{introEndSeconds:90,outroStartSeconds:1620,skipIntro:true,skipOutro:true}};
 store.save();assert.equal(requests.length,1);
 const sent=requests[0].payload;
 assert.notEqual(sent.episodeTrims,prefs.episodeTrims,'request snapshots are copied');
 requests[0].done(null,{preferences:{...sent,episodeTrims:{'1396':{introEndSeconds:90,outroStartSeconds:1620,skipIntro:true,skipOutro:true}}},keyConfigured:false});
 assert.equal(store.error,null);assert.equal(store.status('episodeTrims'),'saved');
 prefs.episodeTrims['1396'].skipIntro=false;store.save();assert.equal(requests.length,2);
});

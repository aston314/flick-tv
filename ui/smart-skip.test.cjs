const test=require('node:test'), assert=require('node:assert/strict'), M=require('./smart-skip.js');
const context={kind:'tv',imdbId:'tt0012345',season:1,episode:2};
test('requires real series episode identity and duration; tolerates small duration refinements',()=>{
 const a=M.identity(context,1800);
 assert.match(a.path,/imdbId=tt0012345&season=1&episode=2&duration=1800/);
 assert.ok(M.same(a,M.identity(context,1801.9)));
 assert.ok(!M.same(a,M.identity(context,1803)));
 assert.ok(!M.same(a,M.identity({...context,episode:3},1800)));
 for(const bad of [{kind:'movie'},{season:null},{episode:0},{imdbId:'https://example.com'}])assert.equal(M.identity({...context,...bad},1800),null);
 assert.equal(M.identity(context,0),null);
});
const ranges={intro:{start:12,end:90,verified:true},outro:{start:1680,end:1780}};
const model={duration:1800,position:30,firstFrame:true,phase:'playing'};
test('suggests verified or single-source ranges only inside active playback range',()=>{
 assert.deepEqual(M.active(ranges,model),{kind:'intro',end:90,verified:true});
 assert.deepEqual(M.active(ranges,{...model,position:1700}),{kind:'outro',end:1780,verified:false});
 for(const bad of [{position:11},{position:89.3},{paused:true},{phase:'buffering'},{firstFrame:false}])assert.equal(M.active(ranges,{...model,...bad}),null);
 assert.equal(M.active(ranges,model,{intro:true}),null);
 assert.equal(M.active({intro:{start:0,end:900}},model),null);
 assert.equal(M.active({intro:{start:-1,end:90}},model),null);
 assert.equal(M.active({outro:{start:1700,end:1801}},{...model,position:1710}),null);
});
test('existing manual points including disabled auto-skip override only their corresponding kind',()=>{
 const prefs={episodeTrims:{'42':{introEndSeconds:90,skipIntro:false}}};
 assert.equal(M.active(ranges,model,null,prefs,'42'),null);
 assert.deepEqual(M.active(ranges,{...model,position:1700},null,prefs,'42'),{kind:'outro',end:1780,verified:false});
 assert.deepEqual(M.active(ranges,model,null,{episodeTrims:{'42':{skipIntro:false,introEndSeconds:0}}},'42'),{kind:'intro',end:90,verified:true});
});

test('markers reuse exact start/end and honor each manual point independently',()=>{
 const prefs={episodeTrims:{'42':{introEndSeconds:120,skipIntro:false}}};
 assert.deepEqual(M.markers(ranges,1800),{intro:{left:12/1800*100,width:78/1800*100},outro:{left:1680/1800*100,width:100/1800*100}});
 assert.equal(M.markers(ranges,1800,prefs,'42').intro,null);
 assert.equal(M.markers({intro:{start:0,end:900}},1800).intro,null);
});

test('smart auto is off by default, automatic only for verified near-start windows and never on a single source',()=>{
 const state={consumed:{}},prefs={smartAutoSkip:true},verified={intro:{start:10,end:90,verified:true},outro:{start:1650,end:1800,verified:true}};
 const model={duration:1800,position:11,firstFrame:true,phase:'playing'};
 assert.equal(M.automatic(verified,model,state,{},'42'),null);
 assert.deepEqual(M.automatic(verified,model,state,prefs,'42'),{kind:'intro',target:90});
 assert.equal(M.automatic({intro:{start:10,end:90}},model,state,prefs,'42'),null);
 assert.equal(M.automatic(verified,{...model,paused:true},state,prefs,'42'),null);
 assert.equal(M.automatic(verified,{...model,phase:'buffering'},state,prefs,'42'),null);
 assert.deepEqual(M.automatic(verified,{...model,position:1651},state,prefs,'42'),{kind:'outro',target:1799});
 assert.equal(M.automatic(verified,model,{consumed:{intro:true}},prefs,'42'),null);
});
test('late, resumed, enabled-inside or manually revisited intervals cannot automatically jump',()=>{
 const prefs={smartAutoSkip:true},ranges={intro:{start:10,end:90,verified:true},outro:{start:1650,end:1800,verified:true}};
 const model={duration:1800,position:12,firstFrame:true,phase:'playing'};
 for(const state of [{resumeAt:12},{autoEnableAt:20},{userSeeks:[{from:0,to:12}]},{userSeeks:[{from:120,to:5}]}]){
  assert.equal(M.automatic(ranges,model,state,prefs,'42'),null);
  assert.equal(state.autoBlocked.intro,true);
  assert.deepEqual(M.automatic(ranges,{...model,position:1652},state,prefs,'42'),{kind:'outro',target:1799});
 }
 const late={};
 assert.equal(M.automatic(ranges,{...model,position:30},late,prefs,'42'),null);
 assert.equal(M.automatic(ranges,model,late,prefs,'42'),null,'rewinding does not re-arm a late interval');
});
test('manual per-kind settings remain authoritative and auto mode does not show inactive single-source markers',()=>{
 const prefs={smartAutoSkip:true,episodeTrims:{'42':{introEndSeconds:65,skipIntro:false}}};
 const ranges={intro:{start:10,end:90,verified:true},outro:{start:1650,end:1760}};
 const model={duration:1800,position:12,firstFrame:true,phase:'playing'};
 assert.equal(M.automatic(ranges,model,{},prefs,'42'),null);
 assert.deepEqual(M.markers(ranges,1800,prefs,'42'),{intro:null,outro:null});
 assert.deepEqual(M.markers(ranges,1800,{smartAutoSkip:false},'42').outro,{left:1650/1800*100,width:110/1800*100});
});

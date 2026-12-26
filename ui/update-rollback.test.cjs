const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');

function harness() {
  const source=fs.readFileSync(require.resolve('./app.js'),'utf8');
  const code=source.slice(source.indexOf('  var updateInFlight='),source.indexOf('  function start() {',source.indexOf('  var updateInFlight=')));
  const requests=[], timers=[];
  const state={page:'movies',busy:false,dialog:false};
  const badge={hidden:true};
  const dialog={hidden:true,innerHTML:'',querySelector:()=>({})};
  const player={item:null};
  let now=10000000;
  const context={state,player,dialog,Date:{now:()=>now},document:{hidden:false,querySelectorAll:()=>[badge],addEventListener:()=>{}},content:{},window:{location:{search:''},setTimeout:fn=>timers.push(fn),addEventListener:()=>{}},modalScope:()=>state.dialog,escape:s=>s,button:()=>'',closeDialog:()=>{state.dialog=false;dialog.hidden=true;},focus:()=>{},request:(path,method,body,done)=>requests.push({path,body,done}),toast:()=>{}};
  vm.createContext(context);vm.runInContext(code+'\nupdateStarted=true;',context);
  const record=(version,advance=0,failure=false)=>({supported:true,attempt:Math.floor((now+advance)/1000),known:version?{versionCode:version,versionName:'v'+version}:null,failure});
  return {state,badge,dialog,player,context,requests,record,
    advance(ms){now+=ms;},
    tick(){context.updateTick();},
    runTimers(){for(const fn of timers.splice(0))fn();},
    close(){context.closeDialog();}
  };
}

test('expired cached update checks manifest first and a confirmed withdrawal clears the badge without prompting',()=>{
  const h=harness();h.state.updateStatus=h.record(13,-3600000);
  h.context.paintUpdateStatus();assert.equal(h.badge.hidden,false);
  h.tick();assert.match(h.requests[0].path,/action=check/);assert.equal(h.dialog.hidden,true);
  h.requests[0].done(null,h.record(null));h.runTimers();
  assert.equal(h.badge.hidden,true);assert.equal(h.dialog.hidden,true);
});

test('late seen reply cannot resurrect a withdrawn version after manual check',()=>{
  const h=harness();h.state.updateStatus=h.record(13);
  h.tick();assert.match(h.requests[0].path,/action=seen/);assert.equal(h.dialog.hidden,false);h.close();
  h.context.checkUpdates(true);assert.match(h.requests[1].path,/action=check/);
  h.requests[1].done(null,h.record(null));
  h.requests[0].done(null,h.record(13));
  assert.equal(h.state.updateStatus.known,null);assert.equal(h.badge.hidden,true);
});

test('failed update check retains old badge but does not interrupt playback or prompt from failed cache',()=>{
  const h=harness();h.state.updateStatus=h.record(13,-3600000);h.player.item={};
  h.tick();assert.equal(h.requests.length,0);
  h.player.item=null;h.tick();assert.equal(h.requests.length,1);
  h.requests[0].done(null,h.record(13,0,true));h.runTimers();
  assert.equal(h.badge.hidden,false);assert.equal(h.dialog.hidden,true);
});

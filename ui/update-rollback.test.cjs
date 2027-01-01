const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');

function harness() {
  const source=fs.readFileSync(require.resolve('./app.js'),'utf8');
  const code=source.slice(source.indexOf('  var updateProxyChoices='),source.indexOf('  function start() {',source.indexOf('  var updateInFlight=')));
  const requests=[], timers=[];
  const state={page:'movies',busy:false,dialog:false};
  const badge={hidden:true};
  const dialog={hidden:true,innerHTML:'',querySelector:()=>({})};
  const player={item:null};
  let now=10000000;
  const context={flickText:s=>s,state,player,dialog,Date:{now:()=>now},document:{hidden:false,querySelectorAll:()=>[badge],addEventListener:()=>{}},content:{},window:{location:{search:''},setTimeout:fn=>timers.push(fn),addEventListener:()=>{}},modalScope:()=>state.dialog,escape:s=>s,button:()=>'',closeDialog:()=>{state.dialog=false;dialog.hidden=true;},focus:()=>{},request:(path,method,body,done)=>requests.push({path,body,done}),toast:()=>{}};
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

test('download starts only after explicit user action and polls progress without opening an update reminder',()=>{
  const h=harness();const known=h.record(13);
  h.state.updateStatus=known;h.context.changeUpdateDownload('download');
  assert.match(h.requests[0].path,/action=download/);
  h.requests[0].done(null,{...known,download:{active:true,state:'downloading'}});
  h.advance(3000);h.player.item={};h.tick();
  assert.match(h.requests[1].path,/action=status/);
  h.requests[1].done(null,{...known,download:{active:true,state:'downloading',downloaded:30,size:100}});
  assert.equal(h.dialog.hidden,true);assert.equal(h.badge.hidden,false);
  h.player.item=null;h.context.changeUpdateDownload('cancel-download');
  assert.match(h.requests[2].path,/action=cancel-download/);
  h.requests[2].done(null,{...known,download:{active:false,state:'canceled'}});
  assert.equal(h.state.updateStatus.known.versionCode,13);
});
test('explicit GitHub direct selection copies no proxy addresses, default tries four proxies first',()=>{
  const h=harness();
  h.state.preferences={updateProxy:'direct'};
  const status={known:{asset:{download_url:'https://github.com/aston314/flick-tv/releases/download/v1.2.3/flick.apk'}}};
  assert.equal(h.context.updateFallbackLinks(status).length,1);
  h.state.preferences.updateProxy='https://ghfast.top/';
  const routes=h.context.updateFallbackLinks(status);
  assert.equal(routes.length,5);assert.match(routes[0][1],/^https:\/\/ghfast.top\//);assert.match(routes[4][1],/^https:\/\/github.com\//);
});
test('installer handoff is allowed only for the exact verified current package while still on system settings',()=>{
  const h=harness();
  h.state.page='settings';h.state.settingsCategory='system';
  h.state.updateStatus={...h.record(13),known:{versionCode:13,asset:{sha256:'verified'}},download:{state:'ready',versionCode:13,sha256:'verified',name:'fixture.apk'}};
  assert.equal(h.context.window.FlickUpdateCanInstall('fixture.apk'),true);
  h.state.updateStatus.download.sha256='old';assert.equal(h.context.window.FlickUpdateCanInstall('fixture.apk'),false);
  h.state.updateStatus.download.sha256='verified';h.player.item={};assert.equal(h.context.window.FlickUpdateCanInstall('fixture.apk'),false);
  h.player.item=null;h.state.page='movies';assert.equal(h.context.window.FlickUpdateCanInstall('fixture.apk'),false);
});

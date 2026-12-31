const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const source = fs.readFileSync(require.resolve('./startup.js'),'utf8');
function harness(native) {
 const events=[],classes=new Set(),nodeClasses=new Set();
 const retry={hidden:true,focus(){this.focused=true;}},status={textContent:''};
 const startup={hidden:false,classList:{add:name=>nodeClasses.add(name)},querySelector:selector=>selector==='.startup-status'?status:retry};
 const window={addEventListener(){},location:{reload(){events.push(['reload']);}}};
 if(native) window.FlickTVApp={startupState:(...args)=>events.push(args)};
 const document={documentElement:{classList:{add:name=>classes.add(name)}},getElementById:()=>startup};
 vm.runInNewContext(source,{window,document});
 return {startup,retry,status,events,classes,nodeClasses,api:window.FlickStartup};
}
test('native startup is held until ready and signals completion once',()=>{
 const h=harness(true);
 assert.ok(h.classes.has('native-startup'));assert.deepEqual(h.events,[]);
 h.api.ready();h.api.ready();h.api.fail('late error');
 assert.equal(h.startup.hidden,true);assert.deepEqual(h.events,[['ready','']]);
});
test('startup failure offers retry and cannot be dismissed by a late readiness callback',()=>{
 for(const native of [false,true]) {
  const h=harness(native);h.api.fail('媒体库读取失败，请重试');h.api.ready();
  assert.equal(h.startup.hidden,false);assert.equal(h.retry.hidden,false);assert.ok(h.nodeClasses.has('is-error'));
  assert.equal(h.status.textContent,'媒体库读取失败，请重试');
  if(native) assert.deepEqual(h.events,[['error','媒体库读取失败，请重试']]);
  else {assert.equal(h.retry.focused,true);h.retry.onclick();assert.deepEqual(h.events,[['reload']]);}
 }
});

test('TV native and WebView logo, ring and three-line stack share the compact dimensions',()=>{
 const css=fs.readFileSync(require.resolve('./app.css'),'utf8');
 const native=fs.readFileSync(require('node:path').join(__dirname,'../android/app/src/main/java/tv/flick/local/StartupView.java'),'utf8');
 const n=k=>Number(native.match(new RegExp(k+' = (\\d+(?:\\.\\d+)?)'))[1]);
 const rule=k=>css.match(new RegExp('\\.'+k+' \\{([^}]+)\\}'))[1];
 const px=(k,property)=>Number(rule(k).match(new RegExp('(?:^|;) *'+property+': (\\d+(?:\\.\\d+)?)px'))[1]);
 assert.equal(n('RING_SIZE'),144);assert.equal(n('LOGO_SIZE'),88);
 assert.equal(px('startup-brand','width'),n('RING_SIZE'));assert.equal(px('startup-ring','height'),n('RING_SIZE'));
 assert.equal(px('startup-logo','width'),n('LOGO_SIZE'));
 assert.equal(px('startup-status','margin-top'),n('STATUS_GAP'));assert.equal(px('startup-status','height'),n('STATUS_HEIGHT'));
 assert.equal(px('startup-version','margin-top'),n('VERSION_GAP'));assert.equal(px('startup-version','height'),n('VERSION_HEIGHT'));
 const stack=n('RING_SIZE')+n('STATUS_GAP')+n('STATUS_HEIGHT')+n('VERSION_GAP')+n('VERSION_HEIGHT');
 assert.equal(stack,230);assert.ok(rule('startup-retry').includes('50% + '+(stack/2+n('RETRY_GAP'))+'px'));
});

test('initial local reads start together and settle once regardless of response order',()=>{
  const h=harness(false), calls=[], completed=[];
  h.api.readInitial((path,method,body,done)=>calls.push({path,method,body,done}),(...args)=>completed.push(args));
  assert.deepEqual(calls.map(c=>c.path),['/api/settings','/api/capabilities','/api/library']);
  assert.ok(calls.every(c=>c.method==='GET'&&c.body===null));
  calls[2].done(null,{items:['fixture']}); calls[1].done(null,{torrentSidecar:true});
  assert.equal(completed.length,0); assert.equal(h.startup.hidden,false);
  calls[0].done(null,{preferences:{sidebarMode:'icons'}});
  assert.equal(completed.length,1); assert.equal(completed[0][0],null);
  const snapshot=completed[0][1];assert.equal(snapshot.settings.preferences.sidebarMode,'icons');assert.equal(snapshot.capabilities.torrentSidecar,true);assert.equal(snapshot.library.items[0],'fixture');
  calls[0].done(null,{preferences:{sidebarMode:'expanded'}});assert.equal(completed.length,1);
});
test('parallel initialization fails once and never publishes partial or late success',()=>{
  for (const [index, errorMessage] of [[0,'设置读取失败，请重试'],[1,'服务尚未就绪，请重试'],[2,'媒体库读取失败，请重试']]) {
    const h=harness(true), callbacks=[], result=[];
    h.api.readInitial((path,method,body,done)=>callbacks.push(done),(...args)=>result.push(args));
    callbacks[index](new Error('fixture failure'));
    callbacks.forEach(cb=>cb(null,{}));
    assert.deepEqual(result,[[errorMessage]]);
    assert.equal(h.startup.hidden,false);
  }
});
test('Android warms exactly one WebView while waiting and never navigates before health',()=>{
  const p=require('node:path').join(__dirname,'../android/app/src/main/java/tv/flick/local/MainActivity.java');
  const native=fs.readFileSync(p,'utf8');
  assert.match(native,/if \(web == null && preparedWeb == null\) startup\.postOnAnimation\(scheduleWebWarm\)/);
  assert.match(native,/if \(destroyed \|\| !resumed \|\| !waitingForCore \|\| web != null \|\| preparedWeb != null\) return/);
  assert.match(native,/preparedWeb = createWebView\(\)/);
  assert.match(native,/if \(candidate != null && healthy\(candidate\)\)/);
  assert.match(native,/web = preparedWeb;\s*preparedWeb = null;/);
  assert.equal((native.match(/new WebView\(this\)/g)||[]).length,1);
  assert.match(native,/discardPreparedWeb\(\);\s*startupWorker\.shutdownNow\(\)/);
  assert.match(native,/Startup timing ms:/);
});

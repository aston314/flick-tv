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

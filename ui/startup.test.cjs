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

'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const [port,debug,out,width,height,browserPid,hostMode]=process.argv.slice(2);
const base='http://127.0.0.1:'+port,sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const tabs=await(await fetch('http://127.0.0.1:'+debug+'/json/list')).json(),ws=new WebSocket(tabs[0].webSocketDebuggerUrl);
 await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j;});
 let id=0;const pending=new Map(),errors=[];
 ws.onmessage=e=>{const o=JSON.parse(e.data);if(o.method==='Runtime.exceptionThrown')errors.push(o.params.exceptionDetails);if(o.id&&pending.has(o.id)){const [r,j]=pending.get(o.id);pending.delete(o.id);o.error?j(Error(JSON.stringify(o.error))):r(o.result);}};
 const send=(method,params={})=>new Promise((r,j)=>{const n=++id;pending.set(n,[r,j]);ws.send(JSON.stringify({id:n,method,params}));});
 const ev=async expression=>{const r=await send('Runtime.evaluate',{expression,returnByValue:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;};
 const wait=async exp=>{for(let i=0;i<200;i++){try{if(await ev(exp))return;}catch(_){}await sleep(100);}throw Error('timeout: '+exp);};
 const click=async sel=>{await wait('!!document.querySelector('+JSON.stringify(sel)+')');await ev('document.querySelector('+JSON.stringify(sel)+').click()');};
 const screenshot=async name=>{const r=await send('Page.captureScreenshot',{format:'png'});fs.writeFileSync(path.join(out,name+'-'+width+'x'+height+'.png'),Buffer.from(r.data,'base64'));};
 assert.ok((await fetch(base+'/fixture-control',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({prepare:true,releaseProviders:true})})).ok);
 await send('Runtime.enable');await send('Page.enable');await send('Emulation.setDeviceMetricsOverride',{width:Number(width),height:Number(height),deviceScaleFactor:1,mobile:false});
 if(hostMode==='desktop')await send('Page.addScriptToEvaluateOnNewDocument',{source:'window.runtime={};window.go={main:{App:{}}};'});
 await send('Page.navigate',{url:base+'/'});
 await wait('document.documentElement.lang==="zh-CN" && document.getElementById("app")&&!document.getElementById("app").hidden');
 await click('[data-page=settings]');await wait('!!document.querySelector("#setting-language")');
 await screenshot('zh-CN-settings');
 for(const [locale,label,title] of [['en-US','Settings','Movies'],['zh-TW','設定','電影'],['zh-CN','设置','电影']]){
   await click('#setting-language [data-setting-value="'+locale+'"]');
   await wait('document.documentElement.lang==='+JSON.stringify(locale)+'&&document.getElementById("app")&&!document.getElementById("app").hidden&&!!document.querySelector("#setting-language")');
   assert.equal(await ev('document.querySelector("#page-title").textContent'),label);
   assert.equal(await ev('document.querySelector("#setting-language [aria-pressed=true]").getAttribute("data-setting-value")'),locale);
   await screenshot(locale+'-settings');
   await click('[data-page=movies]');await wait('document.querySelectorAll(".catalog-card").length>0');
   assert.equal(await ev('document.querySelector("#page-title").textContent'),title);
   const metrics=await(await fetch(base+'/metrics')).json();
   assert.ok(metrics.catalogLanguages[locale]>0,JSON.stringify(metrics.catalogLanguages));
   await screenshot(locale+'-movies');
   // Exercise the actual preparation dialog, including the polling update.
   await click('.catalog-card');await wait('!!document.querySelector("[data-focus=catalog-find]")');
   await click('[data-focus=catalog-find]');await wait('document.querySelectorAll(".source-card").length>1');
   await click('.source-card');await click('[data-focus=files-play]');
   await wait('document.querySelector("[data-prepare-percent]")?.textContent==="22%"');
   const prep=await ev(`(()=>{const q=s=>document.querySelector(s),ring=q('[data-prepare-ring]'),label=q('.prepare-percentage span'),b=ring.getBoundingClientRect(),l=label.getBoundingClientRect(),card=q('.playback-prepare-card').getBoundingClientRect();return {label:label.textContent,aria:ring.getAttribute('aria-label'),caption:q('[data-prepare-caption]').textContent,stats:Array.from(document.querySelectorAll('.prepare-stats span')).map(e=>e.textContent),value:ring.getAttribute('aria-valuenow'),focus:document.activeElement.dataset.focus,ringFits:l.left>=b.left&&l.right<=b.right&&l.top>=b.top&&l.bottom<=b.bottom,cardFits:card.left>=0&&card.top>=0&&card.right<=innerWidth&&card.bottom<=innerHeight}})()`);
   const expected={
     'zh-CN':['播放准备','播放准备','准备完成后自动播放，也可立即播放',['已缓冲','接收速度','资源连接']],
     'zh-TW':['播放準備','播放準備','準備完成後自動播放，也可立即播放',['已緩衝','接收速度','資源連線']],
     'en-US':['Preparing','Playback preparation','Plays automatically when ready, or choose Play now',['Buffered','Download speed','Peer connections']]
   }[locale];
   assert.deepEqual([prep.label,prep.aria,prep.caption,prep.stats],expected);
   assert.equal(prep.value,'22');assert.equal(prep.focus,'prepare-now');assert.ok(prep.ringFits&&prep.cardFits,JSON.stringify(prep));
   await screenshot(locale+'-prepare');
   await click('[data-focus=prepare-cancel]');await wait('!document.querySelector(".playback-prepare-card")');
   await ev('window.FlickTVBack()');
   await click('[data-page=shows]');await wait('!!document.querySelector(".catalog-tv-home-section")');
   await screenshot(locale+'-shows');
   await click('[data-page=settings]');await wait('!!document.querySelector("#setting-language")');
 }
 assert.deepEqual(errors,[]);
 ws.close();console.log('Language switching, localized settings, catalog headers, preparation dialog and screenshots passed',width,height,hostMode);
})().catch(e=>{console.error(e);process.exit(1);});

'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const [port, debug, out, width = '1280', height = '720'] = process.argv.slice(2);
const base = 'http://127.0.0.1:' + port, dev = 'http://127.0.0.1:' + debug;
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const pages = await (await fetch(dev + '/json/list')).json();
  let ws, id = 0, crashed = false;
  const pending = new Map(), errors = [];
  const message = e => {
    const o = JSON.parse(e.data);
    if (o.method === 'Inspector.targetCrashed') crashed = true;
    if (o.method === 'Runtime.exceptionThrown') errors.push(o.params.exceptionDetails);
    if (o.id && pending.has(o.id)) {
      const [r,j,timer] = pending.get(o.id); clearTimeout(timer); pending.delete(o.id);
      o.error ? j(Error(JSON.stringify(o.error))) : r(o.result);
    }
    if (o.method === 'Fetch.requestPaused') {
      const {requestId, request} = o.params;
      // Block every network request not directed at this synthetic fixture.
      send(request.url.startsWith(base + '/') ? 'Fetch.continueRequest' : 'Fetch.failRequest',
        request.url.startsWith(base + '/') ? {requestId} : {requestId,errorReason:'BlockedByClient'}).catch(console.error);
    }
  };
  async function connect(page) {
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    ws = socket; crashed = false;
    socket.onmessage = message;
    socket.onclose = () => {
      if (ws !== socket) return;
      for (const [,j,t] of pending.values()) {clearTimeout(t);j(Error('Browser closed'));}
      pending.clear();
    };
    await new Promise((r,j)=>{socket.onopen=r;socket.onerror=j;});
  }
  const send = (method, params = {}) => new Promise((r,j) => {
    const n = ++id;
    if (crashed) return j(Error('Browser target crashed'));
    pending.set(n,[r,j,setTimeout(()=>{pending.delete(n);j(Error('CDP timeout: '+method));},10000)]);
    ws.send(JSON.stringify({id:n,method,params}));
  });
  const ev = async expression => {
    const x = await send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});
    if(x.exceptionDetails) throw Error(JSON.stringify(x.exceptionDetails));
    return x.result.value;
  };
  const wait = async (expression,ms=12000) => {
    const end=Date.now()+ms;
    while(Date.now()<end) { if(await ev(expression))return; await sleep(100); }
    throw Error('Timed out: '+expression);
  };
  const metrics = async () => await (await fetch(base+'/metrics')).json();
  const control = async value => {const result=await fetch(base+'/fixture-control',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(value)});assert.ok(result.ok);};
  const metricWait = async predicate => {for(let i=0;i<120;i++){const m=await metrics();if(predicate(m))return m;await sleep(100);}throw Error('Metric predicate timed out: '+JSON.stringify(await metrics()));};
  const snap = async name => fs.writeFileSync(path.join(out,width+'x'+height+'-'+name+'.png'),Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
  const key = code => ev('window.FlickTVKey('+code+')');
  const back = () => ev('window.FlickTVBack()');
  const focus = async sel => {
    await wait('!!document.querySelector('+JSON.stringify(sel)+')');
    await ev('document.querySelector('+JSON.stringify(sel)+').focus()');
  };
  const select = async sel => {await focus(sel);await key(23);};
  const active = () => ev('document.activeElement.getAttribute("data-focus")');
  const sourcePane = '(()=>{let p=document.querySelector(".source-results");while(p&&!(p.scrollHeight>p.clientHeight+20&&["auto","scroll"].includes(getComputedStyle(p).overflowY)))p=p.parentElement;return p;})()';
  const bounds = () => ev('(()=>{let p='+sourcePane+', r=p.getBoundingClientRect(),a=document.activeElement.getBoundingClientRect();return {top:p.scrollTop,max:p.scrollHeight-p.clientHeight,visible:a.top>=r.top-2&&a.bottom<=r.bottom+2,filter:document.querySelector(".source-filterbar-tv").getBoundingClientRect().top};})()');
  async function preparePage(page) {
    await connect(page);
    await send('Page.enable'); await send('Runtime.enable'); await send('Inspector.enable');
    await send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
    await send('Emulation.setDeviceMetricsOverride',{width:Number(width),height:Number(height),deviceScaleFactor:1,mobile:false});
    // Mock the native boundary (no video, tracker, media or external requests).
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`
      window.fixturePlayback=[];
      window.FlickTVApp={
        openSourceSession:(source,title,session,at)=>window.fixturePlayback.push({source,title,session,at}),
        playerCommand:()=>{},closeSource:()=>{},closeSourceAndRelease:()=>{},setVideoBounds:()=>{},capturePoster:()=>{},
        setTextEditing:()=>{},setSelectFocused:()=>{}
      };`});
    await send('Page.navigate',{url:base+'/'});
    await wait('document.getElementById("app")&&!document.getElementById("app").hidden');
  }
  try {
    await preparePage(pages.find(t=>t.type==='page'));
    assert.equal(await active(),'nav-movies');
    // Movie: pending state survives later provider redraw; use the real TV key entry.
    await select('[data-tmdb-id="41"]'); await select('[data-focus="catalog-find"]');
    const hash='b'.repeat(40),download='[data-focus="catalog-download-'+hash+'"]';
    await select(download);
    await metricWait(m=>m.downloads===1);
    await control({releaseProviders:true});
    await wait('document.querySelectorAll(".source-card").length>1');
    assert.equal(await ev('document.querySelector('+JSON.stringify(download)+').getAttribute("aria-busy")'),'true');
    await select(download); await sleep(250);
    assert.equal((await metrics()).downloads,1,'duplicate download after provider redraw');
    await control({releaseDownload:true,releaseProviders:false});
    await wait('document.querySelector('+JSON.stringify(download)+').getAttribute("aria-busy")!=="true"');
    await back(); await back(); await select('[data-page="shows"]');
    await select('.tv-home-rail [data-tmdb-id="42"]'); await select('[data-focus="catalog-find"]');
    await wait('!!document.querySelector(".source-resume-episode")');
    // An open filter must remain usable after a delayed provider returns.
    await select('[data-source-filter="quality"]');
    assert.match(await active(),/^source-option-/);
    await control({releaseProviders:true});
    await wait('document.querySelectorAll(".source-card").length>3');
    assert.match(await active(),/^source-option-/);
    await back();
    assert.equal(await active(),'source-filter-quality');
    await select('[data-source-filter="quality"]');
    await wait('!!document.querySelector("[data-source-value=\\"720p\\"]")');
    await select('[data-source-value="720p"]');
    assert.equal(await ev('document.querySelector("[data-source-filter=quality]").getAttribute("aria-pressed")'),'true');
    await select('[data-focus="source-reset"]');
    await wait('document.querySelectorAll(".source-card").length>15');
    assert.match(await ev('document.querySelector(".source-resume-episode").textContent'),/第2季.*第7集/);
    await focus('.source-resume-item'); await key(20);
    assert.match(await active(),/^catalog-source-/);
    const top=await bounds(); assert.ok(top.visible&&top.top<=2,JSON.stringify(top));
    await snap('results-top');
    // Traverse actual remote routing rather than modifying scrollTop.
    for(let i=0;i<24;i++) await key(20);
    const bottom=await bounds();
    assert.ok(bottom.visible&&bottom.top>0&&Math.abs(bottom.filter-top.filter)<1,JSON.stringify({top,bottom}));
    assert.ok(bottom.max-bottom.top<=15,JSON.stringify(bottom));
    await snap('results-bottom');
    for(let i=0;i<30;i++) {
      if((await active()).startsWith('catalog-source-resume-'))break;
      await key(19);
    }
    assert.match(await active(),/^catalog-source-resume-/,'remote up did not return to resume shortcut');
    await key(23);
    await wait('!!document.querySelector(".file-choices")');
    assert.equal(await active(),'file-6');
    assert.ok(await ev('document.querySelector("[data-focus=file-6]").checked'));
    await snap('chooser');
    await back();
    assert.match(await active(),/^catalog-source-resume-/);
    assert.equal((await metrics()).startCalls,0,'cancel started a file');
    await back(); // leave the source modal before starting an automatic check
    await control({update:58,blockUpdate:true,historyFail:true});
    const checksBeforePlay=(await metrics()).updateChecks;
    await ev('window.FlickUpdateForeground(true)');
    await metricWait(m=>m.updateChecks>checksBeforePlay);
    await select('[data-focus="catalog-find"]');
    await select('.source-resume-item'); await wait('!!document.querySelector(".file-choices")');
    await select('[data-focus="files-play"]');
    await wait('window.fixturePlayback.length===1');
    const playback=await ev('window.fixturePlayback[0]');
    assert.match(playback.source,/index=6$/);assert.equal(playback.at,900);
    const event=(type,detail)=>ev('window.FlickTVPlayerEvent('+JSON.stringify(type)+','+JSON.stringify(detail)+','+JSON.stringify(playback.session)+')');
    await event('duration',1000);await event('time',920);await event('first-frame','');await event('paused','');
    await metricWait(m=>m.historyCalls>0);
    await wait('JSON.parse(localStorage.getItem("flick-pending-history-v1")).entries.some(x=>x.position===920)');
    assert.equal(await ev('!!document.querySelector(".update-dialog")'),false);
    await control({blockUpdate:false});
    await ev('window.FlickUpdateForeground(true)');
    await wait('Array.from(document.querySelectorAll(".update-badge")).some(x=>!x.hidden)');
    await sleep(750);
    assert.equal(await ev('!!document.querySelector(".update-dialog")'),false,'update interrupted playback');
    // Crash only the synthetic test renderer without delivering pagehide.
    // Reopen in the same browser profile; the durable pending journal must
    // replay with the same writer and sequence, not rely on graceful exit.
    const journal=await ev('JSON.parse(localStorage.getItem("flick-pending-history-v1")).entries[0]');
    const crashRequest=send('Page.crash').catch(()=>{});
    for(let i=0;!crashed&&i<100;i++) await sleep(50);
    assert.ok(crashed,'Chrome did not signal renderer crash');
    ws.close();
    await crashRequest;
    await control({historyFail:false,blockUpdate:false});
    const newPage=await (await fetch(dev+'/json/new?about:blank',{method:'PUT'})).json();
    await preparePage(newPage);
    const recovered=await metricWait(m=>!!m.history[journal.id]);
    assert.equal(recovered.history[journal.id].position,920);
    assert.equal(recovered.history[journal.id].clientWriter,journal.clientWriter);
    assert.ok(recovered.history[journal.id].clientSequence>=journal.clientSequence, "replay lost journal sequence");
    await wait('JSON.parse(localStorage.getItem("flick-pending-history-v1")).entries.length===0');
    await wait('!!document.querySelector(".update-dialog")');
    await snap('update');
    await key(23); await metricWait(m=>m.updateSeen===1);
    await ev('window.FlickUpdateForeground(true)');await sleep(700);
    assert.equal(await ev('!!document.querySelector(".update-dialog")'),false,'same version prompted twice');
    await control({update:0});await ev('window.FlickUpdateForeground(true)');
    await wait('Array.from(document.querySelectorAll(".update-badge")).every(x=>x.hidden)');
    await control({update:59});await ev('window.FlickUpdateForeground(true)');
    await wait('!!document.querySelector(".update-dialog")');
    assert.match(await ev('document.querySelector(".update-dialog").textContent'),/fixture-59/);
    await key(23);await metricWait(m=>m.updateSeen===2);
    await metricWait(m=>m.transferConcurrent===0);
    await control({resetTransferMetrics:true});
    await select('[data-page="transfers"]');
    const final = await metricWait(m=>m.transferCalls>=2);
    assert.ok(final.transferCalls>=2);assert.equal(final.transferPeak,1);
    assert.equal(final.downloads,1);assert.equal(final.startCalls,1);
    assert.deepEqual(errors,[],'uncaught browser exceptions');
    console.log(width+'x'+height+' passed',JSON.stringify(final));
  } catch(error) {
    console.error('Last focus:',await active().catch(()=>'(unavailable)'),'browser exceptions:',JSON.stringify(errors));
    await snap('failure').catch(()=>{}); throw error;
  } finally {if(ws)ws.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

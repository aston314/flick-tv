'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const [port, debug, out, width = '1280', height = '720', browserPid, hostMode='tv'] = process.argv.slice(2);
const base = 'http://127.0.0.1:' + port, dev = 'http://127.0.0.1:' + debug;
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const desktop=hostMode==='desktop';
  const pages = await (await fetch(dev + '/json/list')).json();
  let ws, crashObserver, id = 0, crashed = false;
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
  let clockOffset=0;
  const nextUpdateCheck=async settings=>{
    clockOffset+=3601000;
    await control({...settings,clockOffset:Math.floor(clockOffset/1000)});
    await ev('window.fixtureClockOffset='+clockOffset);
    const checks=(await metrics()).updateChecks;
    await ev('window.FlickUpdateForeground(true)');
    await metricWait(m=>m.updateChecks>checks);
  };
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
  async function checkSourceMediaDrawer(name){
    const selector='[data-focus="catalog-source-'+(desktop?'b':'a').repeat(40)+'"]';
    await wait('!!document.querySelector('+JSON.stringify(selector)+')');
    const before=await metrics();
    await focus(selector);
    const sourceFocus=await active();
    if(desktop)await ev('document.activeElement.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,button:2}))');
    else {await ev('window.FlickTVSelectKey(true,false)');await sleep(700);await ev('window.FlickTVSelectKey(false,false)');}
    await wait('!!document.querySelector(".source-action-drawer")');
    assert.equal(await active(),'source-media-info');
    assert.equal((await metrics()).resolveCalls,before.resolveCalls,'menu itself must not resolve');
    assert.equal((await metrics()).startCalls,before.startCalls,'held OK must not start playback');
    const drawer=await ev('(()=>{const r=document.querySelector(".source-action-drawer").getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};})()');
    assert.ok(drawer.left>0&&drawer.right<=await ev('window.innerWidth')+1&&drawer.top>=0&&drawer.bottom<=await ev('window.innerHeight')+1,JSON.stringify(drawer));
    await snap(name+'-menu');
    await select('[data-focus="source-media-info"]');
    await wait('!!document.querySelector("[data-info-file]")');
    assert.equal(await active(),'source-info-file-0');
    await control({mediaInfoFail:true});
    await key(23);
    await wait('!!document.querySelector(".source-info-loading .loading-spinner")');
    await snap(name+'-loading');
    await wait('!!document.querySelector("[data-focus=source-info-retry]")');
    assert.equal(await active(),'source-info-retry');
    await key(21);assert.equal(await active(),'source-action-back','left must reach Return');
    await key(22);assert.equal(await active(),'source-info-retry','right must reach Retry');
    assert.equal((await metrics()).mediaInfoCalls,before.mediaInfoCalls+2,'persistent transient failures trigger only one automatic retry');
    await control({mediaInfoFail:false});
    await key(23);
    await wait('document.querySelectorAll(".source-info-track").length===4');
    assert.ok(await ev('document.querySelector(".source-action-drawer").textContent.includes("1920 × 1080")&&document.querySelector(".source-action-drawer").textContent.includes("英语")&&document.querySelector(".source-action-drawer").textContent.includes("中文")'));
    await snap(name+'-result');
    assert.equal(await active(),'source-action-back','read-only info must not have a giant focus ring');
    if(await ev('(()=>{const p=document.querySelector(".source-action-scroll");return p.scrollHeight>p.clientHeight;})()')){
      await key(20);assert.ok(await ev('document.querySelector(".source-action-scroll").scrollTop>0'));await key(19);
      assert.equal(await active(),'source-action-back');
    }

    await back();assert.equal(await active(),'source-info-file-0');
    await control({mediaInfoFailOnce:1});await key(23);
    await wait('document.querySelector(".source-info-loading")?.textContent.includes("已自动重试一次")');
    await wait('document.querySelectorAll(".source-info-track").length===4');
    assert.equal(await active(),'source-action-back');
    await back();assert.equal(await active(),'source-info-file-0');
    await back();assert.equal(await active(),'source-media-info');
    await back();assert.equal(await active(),sourceFocus);
    const after=await metrics();assert.equal(after.startCalls,before.startCalls);assert.equal(after.mediaInfoCalls,before.mediaInfoCalls+5);
  }
  async function checkChoiceMarks(){
    const rows=await ev(`(()=>Array.from(document.querySelectorAll('.settings-option')).filter(n=>n.getBoundingClientRect().width>0).map(n=>{
      const b=n.getBoundingClientRect(),c=n.querySelector('.selection-copy').getBoundingClientRect(),m=n.querySelector('.selection-check'),r=m.getBoundingClientRect();
      return {id:n.getAttribute('data-focus'),selected:n.getAttribute('aria-pressed')==='true',mark:r.width,svg:!!m.querySelector('svg'),center:Math.abs((b.left+b.right)-(c.left+c.right))/2};
    }))()`);
    assert.ok(rows.length>0);
    for(const row of rows){
      assert.equal(row.svg,row.selected,JSON.stringify(row));
      if(row.selected)assert.ok(row.mark>0,JSON.stringify(row));
      else {assert.equal(row.mark,0,JSON.stringify(row));assert.ok(row.center<1,JSON.stringify(row));}
    }
  }
  async function checkGlobalSubtitle(){
    assert.equal(await ev('document.querySelector(".settings-rail").lastElementChild.getAttribute("data-settings-category")'),'system');
    await select('[data-focus="settings-category-subtitles"]');assert.equal(await active(),'global-subtitle-size');
    const read=()=>ev('(()=>{const box=document.querySelector(".global-subtitle-preview"),sample=document.querySelector("[data-global-subtitle-sample]"),input=document.querySelector("#global-subtitle-size"),r=box.getBoundingClientRect();return {size:Number(input.value),font:parseFloat(getComputedStyle(sample).fontSize),ratio:r.width/r.height,visible:box.clientWidth>0&&sample.getBoundingClientRect().bottom<=document.querySelector(".settings-pane").getBoundingClientRect().bottom+1,primary:sample.textContent};})()');
    const before=await read();assert.ok(before.visible&&Math.abs(before.ratio-16/9)<.03&&before.font>0,JSON.stringify(before));
    await key(22);const changed=await read();assert.equal(changed.size,before.size+1);assert.ok(changed.font>before.font);assert.equal(await active(),'global-subtitle-size');
    await wait('document.getElementById("global-subtitle-size-setting").getAttribute("data-save-state")==="saved"');
    await snap('global-subtitle-preview');
    await key(20);assert.equal(await active(),'global-subtitle-reset');await key(23);assert.equal((await read()).size,28);
    await wait('document.getElementById("global-subtitle-size-setting").getAttribute("data-save-state")==="saved"');
  }
  async function checkTMDBSpacing(){
    await checkChoiceMarks();
    const gaps=await ev(`(()=>{const b=document.querySelector('.tmdb-test-block'),[a,button,c]=Array.from(b.children).map(n=>n.getBoundingClientRect());return {above:button.top-a.bottom,below:c.top-button.bottom,copy:b.firstElementChild.textContent};})()`);
    assert.ok(gaps.above>0&&Math.abs(gaps.above-gaps.below)<1,JSON.stringify(gaps));
    assert.ok(gaps.copy.length<50&&gaps.copy.includes('TMDB 密钥'),JSON.stringify(gaps));
  }
  async function checkUpdateBadges(known){
    const measured=await ev(`(()=>{
      const nav=document.querySelector('[data-page=settings]'),cat=document.querySelector('[data-settings-category=system]'),gear=nav.querySelector('.nav-glyph svg'),gr=gear.getBoundingClientRect(),g=gear.getBBox(),scale=gr.width/24,stroke=parseFloat(getComputedStyle(gear).strokeWidth)/2;
      const gearPaint={left:gr.left+(g.x-stroke)*scale,right:gr.left+(g.x+g.width+stroke)*scale,top:gr.top+(g.y-stroke)*scale,bottom:gr.top+(g.y+g.height+stroke)*scale};
      const rect=e=>e.getBoundingClientRect().toJSON(),label=nav.querySelector('.nav-item-content > span:last-child'),range=document.createRange();
      if(cat)range.selectNodeContents(cat.firstChild);
      function badge(owner){if(!owner)return null;let b=owner.querySelector('.update-badge'),svg=b.querySelector('svg');return {b:rect(b),owner:rect(owner),hidden:b.hidden,display:getComputedStyle(b).display,pointer:getComputedStyle(b).pointerEvents,aria:b.getAttribute('aria-hidden'),tab:b.tabIndex,svg:svg&&svg.getAttribute('focusable'),text:b.textContent.trim(),radius:parseFloat(getComputedStyle(owner).borderRadius)*(gr.width/gear.clientWidth)};}
      return {nav:badge(nav),cat:badge(cat),gearPaint,navLabel:rect(label),catLabel:cat&&range.getBoundingClientRect().toJSON(),icons:document.documentElement.classList.contains('sidebar-icons')};
    })()`);
    const inside=(a,b)=>a.left>=b.left-.1&&a.right<=b.right+.1&&a.top>=b.top-.1&&a.bottom<=b.bottom+.1;
    const disjoint=(a,b)=>a.right<=b.left+.1||a.left>=b.right-.1||a.bottom<=b.top+.1||a.top>=b.bottom-.1;
    for(const item of [measured.nav,measured.cat].filter(Boolean)){
      assert.equal(item.hidden,!known);
      if(!known){assert.equal(item.display,'none');assert.equal(item.b.width,0);continue;}
      assert.ok(inside(item.b,item.owner),JSON.stringify(measured));
      assert.equal(item.pointer,'none');assert.equal(item.aria,'true');assert.equal(item.tab,-1);assert.equal(item.svg,'false');assert.equal(item.text,'');
    }
    if(known){
      assert.ok(disjoint(measured.nav.b,measured.gearPaint),'update badge must not cover gear ink: '+JSON.stringify(measured));
      if(measured.cat)assert.ok(disjoint(measured.cat.b,measured.catLabel),'system badge must not cover the label');
      if(!measured.icons)assert.ok(disjoint(measured.nav.b,measured.navLabel),'expanded badge must not cover the label');
      else {
        const {b,owner,radius}=measured.nav,cx=b.left+b.width/2,cy=b.top+b.height/2;
        const dx=Math.max(0,cx-(owner.right-radius)),dy=Math.max(0,owner.top+radius-cy);
        assert.ok(Math.sqrt(dx*dx+dy*dy)+b.width/2<radius+.1,'badge must not touch the rounded focus ring: '+JSON.stringify(measured));
      }
    }
  }
  async function posterRing(selector,name){
    const measure=()=>ev(`(()=>{const c=document.querySelector(${JSON.stringify(selector)}),p=c.querySelector(".catalog-poster,.poster"),r=p.getBoundingClientRect(),cr=c.getBoundingClientRect(),title=c.querySelector(".card-title"),meta=c.querySelector(".card-meta"),s=getComputedStyle(p),stage=document.getElementById("stage"),scale=stage.getBoundingClientRect().width/stage.offsetWidth,m=s.transform==='none'?1:Number(s.transform.replace('matrix(','').split(',')[0]),extent=parseFloat(s.getPropertyValue("--poster-focus-extent"))*m*scale;let clip=[];for(let el=c.parentElement;el&&el!==document.body;el=el.parentElement){const st=getComputedStyle(el),v=el.getBoundingClientRect();if(/auto|hidden|scroll/.test(st.overflowX)&&(r.left-extent<v.left-.9||r.right+extent>v.right+.9))clip.push(el.className+':x');if(/auto|hidden|scroll/.test(st.overflowY)&&(r.top-extent<v.top-.9||r.bottom+extent>v.bottom+.9))clip.push(el.className+':y');}const art=p.querySelector('img'),artStyle=art&&getComputedStyle(art);return {radius:s.borderRadius,artRadius:artStyle&&artStyle.borderRadius,artClip:artStyle&&artStyle.clipPath,posterClip:s.clipPath,layout:[c.offsetWidth,c.offsetHeight,p.offsetWidth,p.offsetHeight],label:[title&&title.getBoundingClientRect().top-cr.top,meta&&meta.getBoundingClientRect().top-cr.top],rect:[r.x,r.y,r.width,r.height],expected:Number(s.getPropertyValue('--poster-focus-scale')),scale:m,clip,ring:s.boxShadow,outer:getComputedStyle(c).boxShadow};})()`);
    const before=await measure();
    await focus(selector);await sleep(150);
    const focused=await measure();
    assert.equal(focused.radius,before.radius);assert.deepEqual(focused.layout,before.layout);
    if(desktop){
      assert.equal(focused.posterClip,'none','the exterior focus ring must not be clipped');
      if(focused.artRadius!==null){assert.equal(focused.artRadius,focused.radius,'art corners must match focused poster');assert.match(focused.artClip,/inset\(0px round 9px\)/,'WCAG-visible focus ring must not be overpainted by square artwork');}
    }
    assert.ok(focused.label.every((v,i)=>v===null||Math.abs(v-before.label[i])<.1),'focus moved title/year');
    assert.ok(Math.abs(focused.scale-focused.expected)<.001,JSON.stringify(focused));
    assert.deepEqual(focused.clip,[],'scaled poster ring clipped: '+JSON.stringify(focused));
    assert.equal(focused.outer,'none');assert.ok(focused.ring.includes('0px 0px 0px 5px')&&focused.ring.includes(desktop?'rgb(168, 241, 255)':'rgb(113, 217, 233)')&&!focused.ring.includes('inset'),JSON.stringify(focused));
    if(name)await snap(name);
  }
  async function checkPosterReducedMotion(selector){
    await focus(selector);await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
    await sleep(150);
    const state=await ev(`(()=>{const p=document.querySelector(${JSON.stringify(selector)}).querySelector(".catalog-poster,.poster"),s=getComputedStyle(p);return {transform:s.transform,transition:s.transitionDuration,ring:s.boxShadow};})()`);
    assert.equal(state.transform,'none');assert.equal(state.transition,'0s');assert.ok(state.ring.includes('0px 0px 0px 5px'),JSON.stringify(state));
    await send('Emulation.setEmulatedMedia',{features:[]});await sleep(150);
  }
  async function checkRestoredActor(name) {
    assert.equal(await active(),'catalog-cast-0','Back must restore the actor focus, not another card');
    const result=await ev('(()=>{const c=document.activeElement,p=c.querySelector(".catalog-person-photo"),s=getComputedStyle(p),o=getComputedStyle(c),n=c.querySelector(".catalog-person-name");return {outer:o.boxShadow,outline:o.outlineStyle,round:s.borderRadius,avatar:s.boxShadow,name:getComputedStyle(n).color,count:document.querySelectorAll(".catalog-cast .catalog-person.is-focused").length};})()');
    assert.equal(result.outer,'none','actor should not have a rectangular focus ring');
    assert.equal(result.outline,'none');assert.equal(result.round,'50%');assert.equal(result.count,1);
    assert.ok(result.avatar.includes('0px 0px 0px '+(desktop?5:7)+'px')&&result.avatar.includes(desktop?'rgb(168, 241, 255)':'rgb(113, 217, 233)'),JSON.stringify(result));
    assert.equal(result.name,'rgb(113, 217, 233)');
    await snap(name);
  }
  async function checkProviderAlignment(name){
    await focus('[data-focus="catalog-provider-home"]');
    const state=()=>ev('(()=>{const rail=document.querySelector(".catalog-provider-rail"),row=rail.parentElement,a=document.activeElement.getBoundingClientRect(),r=rail.getBoundingClientRect(),first=rail.firstElementChild.getBoundingClientRect(),heading=document.querySelector(".page-heading h1").getBoundingClientRect(),arrow=row.querySelector(".catalog-provider-before").getBoundingClientRect(),scale=r.width/rail.offsetWidth;return {delta:(first.left-heading.left)/scale,left:rail.scrollLeft,max:rail.scrollWidth-rail.clientWidth,visible:a.left>=r.left+(row.classList.contains("has-before")?arrow.width:0)+(document.documentElement.classList.contains("desktop-host")?3:6)*scale-1&&a.right<=r.right-(document.documentElement.classList.contains("desktop-host")?3:6)*scale+1,count:rail.children.length,before:row.classList.contains("has-before"),after:row.classList.contains("has-after")};})()');
    const head=await state();assert.ok(Math.abs(head.delta)<1.1&&head.left<=1&&!head.before&&head.visible,JSON.stringify(head));
    await snap(name);
    if(head.max>1){
      for(let i=1;i<head.count;i++){await key(22);const x=await state();assert.ok(x.visible,JSON.stringify(x));}
      const tail=await state();assert.ok(tail.before&&!tail.after&&tail.max-tail.left<=2,JSON.stringify(tail));
      for(let i=1;i<head.count;i++){await key(21);const x=await state();assert.ok(x.visible,JSON.stringify(x));}
      const returned=await state();assert.ok(Math.abs(returned.delta)<1.1&&returned.left<=1&&!returned.before,JSON.stringify(returned));
    }
  }
  async function checkUnderlineTabs(selector, attr, name) {
    const activeBefore=await active();
    await ev('document.querySelector('+JSON.stringify(selector+'['+attr+'=true]')+').scrollIntoView({block:"nearest",inline:"nearest"})');
    await sleep(100);
    await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
    const read=()=>ev(`(()=>Array.from(document.querySelectorAll(${JSON.stringify(selector)})).filter(e=>e.getBoundingClientRect().width>0).map(e=>{
      const a=getComputedStyle(e),u=getComputedStyle(e,'::after'),r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,hit=document.elementFromPoint(x,y);
      return {id:e.getAttribute('data-focus'),selected:e.getAttribute(${JSON.stringify(attr)})==='true',bg:a.backgroundColor,border:a.borderColor,borderWidth:parseFloat(a.borderTopWidth),line:u.content!=='none'&&u.content!=='normal',lineColor:u.backgroundColor,lineHeight:parseFloat(u.height),radius:parseFloat(a.borderRadius),font:parseFloat(a.fontSize),weight:a.fontWeight,layoutHeight:e.offsetHeight,x,y,w:r.width,h:r.height,visible:!!hit&&e.contains(hit)&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight};}))()`);
    const before=await read();
    assert.equal(before.filter(x=>x.selected).length,1,JSON.stringify(before));
    for(const tab of before){
      assert.equal(tab.line,tab.selected,JSON.stringify(tab));
      assert.equal(tab.bg,'rgba(0, 0, 0, 0)',JSON.stringify(tab));
      assert.ok(tab.borderWidth===0||tab.border==='rgba(0, 0, 0, 0)',JSON.stringify(tab));
      assert.ok(tab.radius<20,JSON.stringify(tab));
      assert.equal(tab.font,desktop?16:22,JSON.stringify(tab));
      assert.equal(tab.weight,'600',JSON.stringify(tab));
      assert.equal(tab.layoutHeight,selector==='.library-tab'?(desktop?36:50):selector==='.library-type-button'?(desktop?34:44):(desktop?34:48),JSON.stringify(tab));
      if(tab.selected){assert.equal(tab.lineColor,'rgb(113, 217, 233)');assert.equal(tab.lineHeight,desktop?2:3);}
    }
    // Compare row height to the v0.1.28 typography in the same live DOM.
    // The new visual weight must not push the result/card grid downward.
    const rowHeights=await ev(`(()=>{const tabs=[...document.querySelectorAll(${JSON.stringify(selector)})],row=tabs[0].parentElement,
      old=tabs.map(e=>e.getAttribute('style')),scrollLeft=row.scrollLeft,scrollTop=row.scrollTop,height=()=>[row.offsetHeight,row.parentElement.offsetHeight],after=height();
      tabs.forEach(e=>{e.style.fontSize='${desktop?15:19.25}px';if(row.parentElement.classList.contains('catalog-dense-category-row')||(${desktop}&&row.parentElement.getAttribute('data-filter-row')==='category')){e.style.paddingLeft='${desktop?12:16}px';e.style.paddingRight='${desktop?12:16}px';}});
      const before=height();tabs.forEach((e,i)=>old[i]===null?e.removeAttribute('style'):e.setAttribute('style',old[i]));
      row.scrollLeft=scrollLeft;row.scrollTop=scrollTop;return {before,after};})()`);
    assert.deepEqual(rowHeights.after,rowHeights.before,'larger category type must preserve navigation row height: '+JSON.stringify(rowHeights));
    if(selector==='.library-tab'){
      const group=await ev('(()=>{const s=getComputedStyle(document.querySelector(".library-switch"));return [s.backgroundColor,s.borderColor];})()');
      assert.deepEqual(group,['rgba(0, 0, 0, 0)','rgba(0, 0, 0, 0)']);
    }
    await snap(name);
    if(desktop){
      const target=before.find(x=>!x.selected&&x.visible);
      assert.ok(target,'visible hover target missing: '+JSON.stringify(before));
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:target.x,y:target.y});
      const hovered=await read(), tab=hovered.find(x=>x.id===target.id);
      assert.equal(tab.bg,'rgb(27, 39, 69)',JSON.stringify(tab));
      assert.equal(tab.line,false);
      assert.deepEqual(hovered.map(x=>[x.id,x.selected,x.line,x.x,x.y,x.w,x.h]),before.map(x=>[x.id,x.selected,x.line,x.x,x.y,x.w,x.h]),'hover must not change selection or reflow tabs');
      await snap(name+'-hover');
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
      assert.equal((await read()).find(x=>x.id===target.id).bg,'rgba(0, 0, 0, 0)');
    }
    if(activeBefore&&await active()!==activeBefore)await focus('[data-focus='+JSON.stringify(activeBefore)+']');
  }
  async function checkSearchRing(name){
    const search='[data-focus="catalog-search-toggle"]';
    await checkUnderlineTabs('.catalog-filter-row:first-child .catalog-button','aria-pressed',name+'-tabs');
    await focus('.catalog-filter-row:first-child .catalog-button[aria-pressed="true"]');
    const common=await ev('getComputedStyle(document.activeElement).boxShadow');
    assert.equal(common,'rgb(113, 217, 233) 0px 0px 0px '+(desktop?2:4)+'px','ordinary focus uses one flush ring');
    await key(19);assert.equal(await active(),'catalog-search-toggle');
    const ring=await ev('(()=>{const b=document.activeElement,s=getComputedStyle(b),r=b.getBoundingClientRect(),stage=document.getElementById("stage").getBoundingClientRect(),scale=stage.width/document.getElementById("stage").offsetWidth;return {shadow:s.boxShadow,border:s.borderColor,radius:s.borderRadius,clearance:Math.min(stage.right-r.right,r.top-stage.top)/scale};})()');
    assert.equal(ring.shadow,common,'search button must not override shared focus thickness');
    assert.equal(ring.radius,'50%');assert.equal(ring.border,'rgba(0, 0, 0, 0)');
    assert.ok(ring.clearance>=(desktop?3:6),JSON.stringify(ring));
    await snap(name);
    await key(20);assert.match(await active(),/^catalog-(category|provider)-/);
    assert.equal(await ev('getComputedStyle(document.querySelector('+JSON.stringify(search)+')).boxShadow'),'none','search focus ring clears immediately');
  }
  async function checkGutter(){
    const x=await ev('(()=>{const m=document.querySelector(".main-area"),p=document.querySelector(".page-content"),h=document.querySelector(".page-heading h1"),mr=m.getBoundingClientRect(),hr=h.getBoundingClientRect(),scale=mr.width/m.offsetWidth;return{gutter:parseFloat(getComputedStyle(m).paddingLeft)+parseFloat(getComputedStyle(p).paddingLeft),heading:(hr.left-mr.left)/scale,right:parseFloat(getComputedStyle(m).paddingRight)+parseFloat(getComputedStyle(p).paddingRight)};})()');
    assert.equal(x.gutter,desktop?16:22);assert.equal(x.right,x.gutter);assert.ok(Math.abs(x.heading-x.gutter)<1.1,JSON.stringify(x));
  }
  async function checkDelayedBackdrop(){
    // A real blocked landscape request must never hide the detail or trap focus.
    await control({blockBackdrop:true,blockDetail:true});
    await focus('[data-tmdb-id="41"]');await sleep(380);
    const before=await metrics();
    await key(23);
    await wait('document.querySelector(".detail-loading-page .catalog-backdrop.is-preview-ready .catalog-backdrop-preview")');
    await wait('parseFloat(getComputedStyle(document.querySelector(".catalog-backdrop-preview")).opacity)>.95');
    await ev('window.fixturePreview=document.querySelector(".catalog-backdrop-preview")');
    await snap('detail-loading-bright-preview');
    await control({blockDetail:false});
    await wait('document.querySelector(".catalog-backdrop.is-preview-ready .catalog-backdrop-preview")&&document.querySelector(".catalog-backdrop-main")&&document.querySelector(".catalog-backdrop-main").getAttribute("src")');
    const state=await ev('(()=>{const b=document.querySelector(".catalog-backdrop"),i=b.querySelector(".catalog-backdrop-main"),p=b.querySelector(".catalog-backdrop-preview");return{ready:b.classList.contains("is-ready"),pending:!i.complete,source:i.getAttribute("src"),preview:p.getAttribute("src"),opacity:parseFloat(getComputedStyle(p).opacity),previewFilter:getComputedStyle(p).filter,mainFilter:getComputedStyle(i).filter,bleed:-p.offsetTop,sameBounds:JSON.stringify([p.offsetLeft,p.offsetTop,p.offsetWidth,p.offsetHeight])===JSON.stringify([i.offsetLeft,i.offsetTop,i.offsetWidth,i.offsetHeight]),focus:document.activeElement.getAttribute("data-focus")};})()');
    assert.ok(!state.ready&&state.pending&&state.preview==='/fixture-backdrop-preview.svg'&&state.sameBounds&&state.focus==='catalog-online',JSON.stringify(state));
    assert.equal(await ev('window.fixturePreview===document.querySelector(".catalog-backdrop-preview")'),true,'same decoded image survives metadata response');
    assert.equal(state.source,'/fixture-backdrop.svg');assert.equal(state.previewFilter,'blur(5px)');assert.equal(state.mainFilter,'none');assert.equal(state.bleed,16);await wait('parseFloat(getComputedStyle(document.querySelector(".catalog-backdrop-preview")).opacity)>.8');await snap('progressive-small-preview');
    await key(20);assert.match(await active(),/^catalog-cast-/);
    assert.equal(await ev('getComputedStyle(document.querySelector(".catalog-backdrop-preview")).filter'),'blur(5px)');
    await key(19);assert.equal(await active(),'catalog-online');
    await control({blockBackdrop:false});await wait('!!document.querySelector(".catalog-backdrop.is-ready")');
    const after=await metrics();
    assert.equal(after.backdropPreview-before.backdropPreview,0);
    assert.equal(after.backdropSmall-before.backdropSmall,0);
    assert.equal(after.backdropLarge-before.backdropLarge,1);
  }
  async function checkDetailEdge(selector){
    const g=await ev('(()=>{const h=document.querySelector('+JSON.stringify(selector)+'),s=getComputedStyle(h),r=h.getBoundingClientRect(),stage=document.getElementById("stage").getBoundingClientRect(),poster=h.querySelector(".catalog-detail-poster,.person-portrait"),p=poster.getBoundingClientRect(),scale=stage.width/document.getElementById("stage").offsetWidth;return {top:parseFloat(s.paddingTop),left:parseFloat(s.paddingLeft),posterTop:(p.top-stage.top)/scale,posterLeft:(p.left-stage.left)/scale,scroll:document.querySelector(".page-content").scrollTop,toolbarHidden:h.closest("section").querySelector(".catalog-detail-toolbar").hidden};})()');
    assert.equal(g.left,desktop?16:22);assert.equal(g.top,desktop?68:g.toolbarHidden?22:112);
    if(!desktop&&g.toolbarHidden&&g.scroll===0){assert.ok(Math.abs(g.posterTop-g.left)<1.1&&Math.abs(g.posterLeft-g.left)<1.1,JSON.stringify(g));}
  }
  async function checkDetailBackdrop(name,series){
    await wait('document.querySelector(".catalog-backdrop.is-ready .catalog-backdrop-main")&&document.querySelector(".catalog-backdrop-main").naturalWidth>0&&!document.querySelector(".catalog-backdrop-preview")');
    const read=()=>ev('(()=>{const b=document.querySelector(".catalog-backdrop"),i=b.querySelector("img"),r=b.getBoundingClientRect(),s=document.getElementById("stage").getBoundingClientRect(),h=document.querySelector(".catalog-detail-hero"),p=document.querySelector(".catalog-detail-sections"),root=document.querySelector(".page-content"),st=getComputedStyle(i);return{rect:[r.left,r.top,r.width,r.height],stage:[s.left,s.top,s.width,s.height],dim:b.classList.contains("is-subdued"),opacity:parseFloat(st.opacity),filter:st.filter,position:getComputedStyle(b).position,heroPadding:parseFloat(getComputedStyle(h).paddingLeft),sectionsPadding:parseFloat(getComputedStyle(p).paddingLeft),scroll:root.scrollTop,images:b.querySelectorAll("img").length,focus:document.activeElement.getAttribute("data-focus")};})()');
    await checkDetailEdge(".catalog-detail-hero");
    const bright=await read();assert.deepEqual(bright.rect,bright.stage);assert.equal(bright.position,'fixed');assert.equal(bright.dim,false);assert.equal(bright.filter,'none');assert.ok(bright.opacity>.8&&bright.images===1,JSON.stringify(bright));assert.equal(bright.heroPadding,desktop?16:22);assert.equal(bright.sectionsPadding,bright.heroPadding);
    await wait('!document.getElementById("toast").classList.contains("is-visible")');
    await wait('!document.querySelector("[data-detail-progress]").hidden');
    const actionRead=()=>ev('(()=>{let a=[...document.querySelectorAll(".catalog-detail-actions .catalog-button")],p=document.querySelector("[data-detail-progress]");return {labels:a.map(x=>getComputedStyle(x.querySelector(".source-filter-label")).display),radii:a.map(x=>getComputedStyle(x).borderRadius),bg:a.map(x=>getComputedStyle(x).backgroundColor),ring:a.map(x=>getComputedStyle(x).boxShadow),color:a.map(x=>getComputedStyle(x).color),border:a.map(x=>getComputedStyle(x).borderTopColor),borderWidth:a.map(x=>getComputedStyle(x).borderTopWidth),names:a.map(x=>x.getAttribute("aria-label")),progress:p.innerText,visible:!p.hidden,trackAligned:Math.abs(p.querySelector("[data-detail-progress-track]").getBoundingClientRect().top+p.querySelector("[data-detail-progress-track]").getBoundingClientRect().height/2-p.getBoundingClientRect().top-p.getBoundingClientRect().height/2)<1,overlap:a[0].getBoundingClientRect().right>a[1].getBoundingClientRect().left};})()');
    const firstAction=series?'catalog-watch':'catalog-online';
    let actions=await actionRead();assert.equal(actions.radii[0],desktop?'14px':'16px');assert.equal(actions.radii[1],actions.radii[0]);assert.ok(!actions.overlap&&actions.visible&&actions.trackAligned&&actions.names.every(Boolean));
    assert.equal(actions.labels[0],'block');assert.equal(actions.bg[0],'rgba(245, 247, 255, 0.15)');assert.equal(actions.color[0],'rgb(245, 247, 255)');assert.equal(actions.ring[0],'rgb(113, 217, 233) 0px 0px 0px '+(desktop?2:4)+'px');assert.equal(actions.ring[1],'none');assert.equal(actions.bg[1],'rgba(245, 247, 255, 0.15)');assert.equal(actions.border[1],'rgba(245, 247, 255, 0.26)');assert.equal(actions.border[0],'rgba(0, 0, 0, 0)');assert.equal(actions.borderWidth[1],'1px');assert.equal(actions.labels[1],desktop?'block':'none');
    assert.match(actions.progress,series?/第 2 季第 7 集.*50%/s:/30%/);
    await key(22);assert.equal(await active(),'catalog-find');actions=await actionRead();assert.equal(actions.labels[0],desktop?'block':'none');assert.equal(actions.labels[1],'block');assert.equal(actions.bg[1],'rgba(245, 247, 255, 0.15)');assert.equal(actions.color[1],'rgb(245, 247, 255)');assert.equal(actions.ring[1],'rgb(113, 217, 233) 0px 0px 0px '+(desktop?2:4)+'px');assert.equal(actions.ring[0],'none');assert.equal(actions.border[1],'rgba(0, 0, 0, 0)');assert.equal(actions.border[0],'rgba(245, 247, 255, 0.26)');assert.ok(!actions.overlap&&actions.visible);await snap(name+'-find-action');
    await key(21);assert.equal(await active(),firstAction);
    if(series){assert.equal(await ev('getComputedStyle(document.querySelector(".catalog-episode-grid .catalog-button")).borderRadius'),desktop?'14px':'16px');}
    await snap(name+'-actions');
    const composition=await ev('(()=>{const stage=document.getElementById("stage"),sr=stage.getBoundingClientRect(),img=document.querySelector(".catalog-backdrop-main").getBoundingClientRect(),synopsis=document.querySelector(".catalog-synopsis").getBoundingClientRect(),overview=document.querySelector(".catalog-overview"),toggle=document.querySelector("[data-focus=catalog-overview-toggle]");return{shift:(img.left-sr.left+parseFloat(getComputedStyle(document.querySelector(".catalog-backdrop")).getPropertyValue("--backdrop-bleed"))*sr.width/stage.offsetWidth)/sr.width,synopsisEdge:(synopsis.right-sr.left)/sr.width,small:document.documentElement.classList.contains("desktop-host")&&innerWidth<=900,hidden:toggle.hidden,clamped:overview.classList.contains("is-collapsed"),height:overview.clientHeight,natural:overview.scrollHeight};})()');
    assert.ok(Math.abs(composition.shift-(composition.small?.06:.10))<.002,JSON.stringify(composition));
    assert.ok(composition.small||composition.synopsisEdge<.71,JSON.stringify(composition));
    assert.ok(composition.clamped,JSON.stringify(composition));
    if(!series){
      assert.ok(!composition.hidden&&composition.natural>composition.height,JSON.stringify(composition));
      await key(19);assert.equal(await active(),'catalog-overview-toggle');await key(23);
      assert.equal(await ev('document.querySelector("[data-focus=catalog-overview-toggle]").getAttribute("aria-expanded")'),'true');
      assert.ok(await ev('document.querySelector(".catalog-overview").clientHeight>'+composition.height),'expanding must reveal all wrapped text');
      await key(23);assert.equal(await ev('document.querySelector("[data-focus=catalog-overview-toggle]").getAttribute("aria-expanded")'),'false');
      await key(20);assert.equal(await active(),'catalog-online');
    } else {assert.equal(composition.hidden,true,'short description has no redundant expand action');}
    await snap(name+'-bright');
    await key(20);assert.match(await active(),series?/^catalog-episode-/:/^catalog-cast-/);
    await wait('document.querySelector(".catalog-backdrop").classList.contains("is-subdued")');await sleep(300);
    const lower=await read();actions=await actionRead();assert.ok(actions.visible&&actions.labels.every(x=>x===(desktop?'block':'none')));assert.ok(actions.bg.every(x=>x==='rgba(245, 247, 255, 0.15)')&&actions.border.every(x=>x==='rgba(245, 247, 255, 0.26)'));assert.equal(lower.dim,true);assert.equal(lower.filter,'blur(3px)');assert.ok(lower.opacity<.4,JSON.stringify(lower));assert.deepEqual(lower.rect,bright.rect);
    if(series){for(let i=0;i<5;i++)await key(20);await sleep(300);const deep=await read();assert.ok(deep.scroll>0&&deep.dim,JSON.stringify(deep));assert.deepEqual(deep.rect,bright.rect);}
    await snap(name+'-subdued');
    if(series && desktop){const held=await active();await ev('document.querySelector(".page-content").scrollTop=0');await wait('!document.querySelector(".catalog-backdrop").classList.contains("is-subdued")');assert.equal(await active(),held);}
    for(let i=0;i<12;i++){if(/^catalog-(online|find|watch)$/.test(await active()))break;await key(19);}
    assert.match(await active(),/^catalog-(online|find|watch)$/);await sleep(300);
    const restored=await read();assert.equal(restored.dim,false);assert.equal(restored.filter,'none');assert.ok(restored.opacity>.8&&restored.scroll<=1,JSON.stringify(restored));assert.deepEqual(restored.rect,bright.rect);await snap(name+'-restored');
  }
  async function checkLibraryBadges(){
    await select('[data-page="library"]');await checkGutter();await select('[data-focus="library-continue"]');
    await wait('!!document.querySelector("[data-id=fixture-1] .library-episode-badge")');
    await select('[data-page="library"]');assert.match(await active(),/^card-/);await focus('[data-focus="library-continue"]');

    const badge=(id)=>ev('(()=>{const card=document.querySelector('+JSON.stringify('[data-id="'+id+'"]')+'),b=card&&card.querySelector(".library-episode-badge");return b?b.textContent:"";})()');
    assert.equal(await badge('fixture-1'),'第1季 · 第2集');assert.equal(await badge('fixture-2'),'第2季 · 第7集');
    assert.equal(await badge('fixture-3'),'');assert.equal(await badge('fixture-4'),'');
    await wait('document.querySelector("[data-id=fixture-1] [data-episode-art-loaded=true]")&&document.querySelector("[data-id=fixture-2] [data-episode-art-loaded=true]")');
    const still=(id)=>ev('document.querySelector('+JSON.stringify('[data-id="'+id+'"] img.poster-image')+').getAttribute("src")');
    assert.equal(await still('fixture-1'),'/fixture-poster/102.svg');
    assert.equal(await still('fixture-2'),'/fixture-poster/207.svg');
    assert.equal(await still('fixture-3'),'/fixture-poster/78.svg');
    assert.equal(await still('fixture-4'),'/fixture-poster/88.svg');
    const artCalls=(await metrics()).seasonCalls;assert.equal(artCalls['77:1'],1);assert.equal(artCalls['77:2'],1);assert.ok(!artCalls['88:0']);
    await snap('library-episode-artwork');

    assert.equal(await ev('document.querySelector("[data-id=fixture-1] .card-meta").textContent'),'片刻星光');
    assert.ok(await ev('Math.abs(document.querySelector("[data-id=fixture-1] .progress-track").getBoundingClientRect().top-document.querySelector("[data-id=fixture-2] .progress-track").getBoundingClientRect().top)<1.5'),'episode name must not shift aligned progress bars');
    await key(20);await key(20);
    await posterRing('[data-id="fixture-1"]','library-episode-badge');
    await select('[data-focus="library-manage"]');await select('[data-id="fixture-1"]');
    const corners=await ev('(()=>{const c=document.querySelector("[data-id=fixture-1]"),b=c.querySelector(".library-episode-badge").getBoundingClientRect(),m=c.querySelector(".library-selection-mark").getBoundingClientRect(),s=c.querySelector(".library-source-badge").getBoundingClientRect();return {safe:b.top>m.bottom&&b.top>s.bottom,checked:c.getAttribute("aria-checked"),label:c.getAttribute("aria-label")};})()');
    assert.ok(corners.safe&&corners.checked==='true'&&corners.label.includes('第1季 · 第2集'),JSON.stringify(corners));
    assert.equal(await ev('getComputedStyle(document.querySelector("[data-id=fixture-1] .poster"),"::before").content'),'none','selected and focused must not stack an inner ring');
    assert.match(await ev('getComputedStyle(document.querySelector("[data-id=fixture-1] .poster")).boxShadow'),/0px 0px 0px [35]px/);
    assert.equal(await ev('getComputedStyle(document.querySelector("[data-id=fixture-1]")).boxShadow'),'none');
    await select('[data-focus="library-manage"]');
    await select('[data-focus="library-browsing"]');await wait('!!document.querySelector("[data-id=tmdb-tv-77] .library-episode-badge")');
    assert.equal(await badge('tmdb-tv-77'),'第2季 · 第7集');assert.equal(await badge('tmdb-movie-78'),'');assert.equal(await badge('tmdb-tv-88'),'');
    await snap('library-recent-episode-badge');
    await select('[data-focus="library-all"]');assert.equal(await badge('tmdb-tv-77'),'第2季 · 第7集');
    assert.equal(await badge('tmdb-movie-78'),'');
    await snap('library-all-episode-badge');
    assert.equal(await ev('document.querySelector("[data-id=tmdb-tv-77] img").getAttribute("src")'),'/fixture-poster/77.svg');
    await select('[data-focus="library-continue"]');
    await wait('document.querySelector("[data-id=fixture-1] [data-episode-art-loaded=true]")');
    const again=(await metrics()).seasonCalls;assert.equal(again['77:1'],1);assert.equal(again['77:2'],1);
    await select('[data-focus="library-all"]');

  }
  async function checkLibraryTypes(){
    const activeType=()=>ev('document.querySelector("[data-library-type][aria-pressed=true]").getAttribute("data-library-type")');
    const ids=()=>ev('Array.from(document.querySelectorAll(".library-grid [data-id]")).map(x=>x.getAttribute("data-id"))');
    await select('[data-focus="library-continue"]');
    await key(20);assert.equal(await active(),'library-type-all');
    await key(22);assert.equal(await active(),'library-type-movie');await key(23);
    assert.equal(await activeType(),'movie');assert.deepEqual(await ids(),['fixture-3']);
    await key(22);await key(23);assert.equal(await activeType(),'tv');
    assert.ok((await ids()).includes('fixture-1')&&(await ids()).includes('fixture-2')&&(await ids()).includes('fixture-4'));
    assert.ok(!(await ids()).includes('fixture-3')&&!(await ids()).includes('fixture-local'));
    await key(20);assert.match(await active(),/^card-/);await key(19);assert.equal(await active(),'library-type-tv');
    await checkUnderlineTabs('.library-tab','aria-selected','library-primary-tabs');
    await checkUnderlineTabs('.library-type-button','aria-pressed','library-type-tabs');
    await snap('library-type-tv');
    await key(22);await key(23);assert.equal(await activeType(),'other');
    assert.ok((await ids()).includes('fixture-local')&&!(await ids()).includes('fixture-3'));
    await select('[data-focus="library-browsing"]');assert.equal(await activeType(),'other');
    await wait('document.querySelector(".empty-state h2").textContent==="暂无其他记录。"');
    await select('[data-focus="library-type-tv"]');assert.deepEqual((await ids()).sort(),['tmdb-tv-77','tmdb-tv-88']);
    await select('[data-focus="library-all"]');assert.equal(await activeType(),'tv');
    assert.ok((await ids()).includes('tmdb-tv-77')&&!(await ids()).includes('tmdb-movie-78')&&!(await ids()).includes('fixture-local'));
    await select('[data-focus="library-type-movie"]');assert.deepEqual(await ids(),['tmdb-movie-78']);
    await key(22);await key(22);await key(22);assert.equal(await active(),'library-manage');await key(23);
    await select('[data-focus="library-select-all"]');
    assert.equal(await ev('document.querySelectorAll(".library-grid [aria-checked=true]").length'),1);
    await select('[data-focus="library-delete-all"]');
    assert.ok(await ev('document.querySelector(".library-delete-dialog p").textContent.includes("「电影」分类")&&document.querySelector(".library-delete-dialog p").textContent.includes("1 项")'));
    await select('[data-focus="library-delete-cancel"]');
    await select('[data-focus="library-type-tv"]');
    assert.equal(await ev('document.querySelectorAll(".library-grid [aria-checked=true]").length'),0);
    assert.equal(await ev('document.querySelector("[data-focus=library-delete-selected]").disabled'),true);
    await select('[data-focus="library-manage"]');await select('[data-focus="library-type-all"]');
    assert.ok((await ids()).includes('tmdb-movie-78')&&(await ids()).includes('fixture-local'));
    await snap('library-types-all');
  }
  async function checkCompactFilters(field,name){
    await select('[data-source-filter="'+field+'"]');
    const g=await ev('(()=>{const p=document.querySelector(".source-filter-options"),pr=p.getBoundingClientRect(),s=getComputedStyle(p),items=[...p.querySelectorAll("button")],r=items.map(n=>n.getBoundingClientRect()),b=getComputedStyle(items[0]),stage=document.getElementById("stage"),scale=stage.getBoundingClientRect().width/stage.offsetWidth;return {border:s.borderTopWidth,background:s.backgroundColor,display:s.display,wrap:s.flexWrap,width:pr.width,first:r[0].width,firstHeight:r[0].height/scale,fontSize:b.fontSize,ring:b.boxShadow,count:items.length,rows:new Set(r.map(x=>Math.round(x.top))).size,overflow:r.some(x=>x.left<pr.left-1||x.right>pr.right+1),rightmost:Math.max(...r.map(x=>x.right)),left:pr.left};})()');
    assert.equal(g.border,'0px');assert.equal(g.background,'rgba(0, 0, 0, 0)');assert.equal(g.display,'flex');assert.equal(g.wrap,'wrap');
    assert.ok(g.first<g.width*.35&&g.firstHeight<=50&&!g.overflow,JSON.stringify(g));
    assert.equal(g.fontSize,desktop?'14px':'18px');assert.notEqual(g.ring,'none');
    if(field==='quality'&&g.count>1){await key(22);assert.equal(await active(),'source-option-1');await key(21);assert.equal(await active(),'source-option-0');}
    if(field==='episode'&&g.rows>1){await key(20);assert.match(await active(),/^source-option-/);assert.notEqual(await active(),'source-option-0');await key(19);assert.match(await active(),/^source-option-/);}
    await snap(name);await back();assert.equal(await active(),'source-filter-'+field);
  }
  const sourcePane = '(()=>{let p=document.querySelector(".source-results");while(p&&!(p.scrollHeight>p.clientHeight+20&&["auto","scroll"].includes(getComputedStyle(p).overflowY)))p=p.parentElement;return p;})()';
  const bounds = () => ev('(()=>{let p='+sourcePane+', r=p.getBoundingClientRect(),a=document.activeElement.getBoundingClientRect();return {top:p.scrollTop,max:p.scrollHeight-p.clientHeight,visible:a.top>=r.top-2&&a.bottom<=r.bottom+2,filter:document.querySelector(".source-filterbar-tv").getBoundingClientRect().top};})()');
  async function preparePage(page,verifyStartup=false) {
    await connect(page);
    await send('Page.enable'); await send('Runtime.enable'); await send('Inspector.enable');
    await send('Emulation.setFocusEmulationEnabled',{enabled:true});
    await send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
    await send('Emulation.setDeviceMetricsOverride',{width:Number(width),height:Number(height),deviceScaleFactor:1,mobile:false});
    // Mock the native boundary (no video, tracker, media or external requests).
    await send('Page.addScriptToEvaluateOnNewDocument',{source:`
      ${desktop?`window.fixtureMPVEvents={};window.fixtureMPVCalls=[];
      window.runtime={EventsOn:(name,callback)=>{window.fixtureMPVEvents[name]=callback;}};
      window.go={main:{App:{
        DesktopMPVOpen:(source,id,at)=>{window.fixtureMPVCalls.push({name:'open',source,id,at});return Promise.resolve();},
        DesktopMPVCommand:(id,command,value)=>{window.fixtureMPVCalls.push({name:command,id,value});return Promise.resolve();},
        DesktopMPVClose:(id,hash)=>{window.fixtureMPVCalls.push({name:'close',id,hash});return Promise.resolve();}}}};
      window.fixtureDesktopEmit=(name,value,session)=>window.fixtureMPVEvents['flick:desktop-mpv']({name,detail:typeof value==='string'?value:JSON.stringify(value),session:session||window.fixtureMPVCalls.find(c=>c.name==='open').id});`:''}
      window.fixturePlayback=[];
      window.fixtureClockOffset=${clockOffset};
      const realNow=Date.now.bind(Date); Date.now=()=>realNow()+window.fixtureClockOffset;
      window.FlickTVApp={
        openSourceSession:(source,title,session,at)=>window.fixturePlayback.push({source,title,session,at}),
        playerCommand:()=>{},closeSource:()=>{},closeSourceAndRelease:()=>{},setVideoBounds:()=>{},capturePoster:()=>{},
        setTextEditing:()=>{},setSelectFocused:()=>{}
      };`});
    if(verifyStartup)await control({blockLibrary:true});
    await send('Page.navigate',{url:base+'/'});
    if(verifyStartup){
      await wait('document.querySelector(".startup-ring")&&document.getElementById("stage").style.width&& !document.getElementById("startup").hidden');
      const g=await ev('(()=>{const q=s=>document.querySelector(s),b=q(".startup-brand"),l=q(".startup-logo"),r=q(".startup-ring"),t=q(".startup-status"),v=q(".startup-version"),stage=q("#stage"),x=b.getBoundingClientRect(),y=l.getBoundingClientRect(),sr=stage.getBoundingClientRect(),scale=sr.width/stage.offsetWidth;return {brand:b.offsetWidth,logo:l.offsetWidth,ring:r.offsetWidth,statusGap:(t.getBoundingClientRect().top-x.bottom)/scale,versionGap:(v.getBoundingClientRect().top-t.getBoundingClientRect().bottom)/scale,centered:Math.abs(x.left+x.width/2-y.left-y.width/2)<1&&Math.abs(x.top+x.height/2-y.top-y.height/2)<1,stackCentered:Math.abs((x.top+v.getBoundingClientRect().bottom)/2-(sr.top+sr.bottom)/2)<1};})()');
      assert.equal(g.brand,desktop?132:144);assert.equal(g.ring,g.brand);assert.equal(g.logo,desktop?82:88);assert.ok(g.centered&&g.stackCentered,JSON.stringify(g));assert.ok(Math.abs(g.statusGap-(desktop?16:24))<1);assert.ok(Math.abs(g.versionGap-(desktop?4:10))<1);
      await snap('startup-compact');
      await control({blockLibrary:false});
    }
    await wait('document.getElementById("app")&&!document.getElementById("app").hidden');
  }
  try {
    if(desktop)await control({desktop:true,releaseProviders:true,libraryBadges:true,prepare:true});
    await control({blockMovies:true});
    await preparePage(pages.find(t=>t.type==='page'),true);
    assert.equal(await active(),'nav-movies');await checkGutter();
    // Explicit OK, not merely arrow traversal, hands off to the first card once data is ready.
    await key(23);
    // Desktop starts with seeded local history: it must be immediately
    // usable even while the remote catalog is blocked. Empty-history TV
    // still waits at the sidebar and enters only when the list arrives.
    assert.equal(await active(),desktop?'home-resume-tmdb-movie-78':'nav-movies');
    await control({blockMovies:false});
    if(desktop){await wait('!!document.querySelector(".card-grid.catalog-grid .catalog-card")');await key(20);}
    await wait('/^catalog-movie-/.test(document.activeElement.getAttribute("data-focus"))');
    assert.equal(await ev('document.activeElement===document.querySelector(".catalog-grid .catalog-card")'),true);
    await key(22);const rememberedMovie=await active();
    await select('[data-page="settings"]');assert.equal(await active(),'settings-category-display');await checkUpdateBadges(false);
    await select('[data-page="movies"]');assert.equal(await active(),rememberedMovie);
    await key(21);await key(19);if(desktop){assert.equal(await active(),'home-resume-tmdb-movie-78');await key(19);}assert.match(await active(),/^catalog-category-/);
    await control({blockTVHome:true});await select('[data-page="shows"]');
    if(desktop){assert.equal(await active(),'home-resume-tmdb-tv-77');await key(21);}
    assert.equal(await active(),'nav-shows');
    await key(20);assert.equal(await active(),'nav-library');assert.equal(await ev('document.getElementById("page-title").textContent'),'电视剧');
    await control({blockTVHome:false});await wait('document.querySelectorAll(".tv-home-rail .catalog-card").length>2');
    await sleep(150);assert.equal(await active(),'nav-library','late list arrival cannot steal focus after moving sidebar');
    await key(19);await key(23);
    if(desktop)assert.equal(await active(),'home-resume-tmdb-tv-77');
    else await wait('/^tv-home-/.test(document.activeElement.getAttribute("data-focus"))');
    await key(19);assert.match(await active(),/^catalog-provider-/);
    await select('[data-page="movies"]');await focus('[data-page="movies"]');
    const checkPosterTitles=async selector=>{
      await wait('document.querySelectorAll('+JSON.stringify(selector)+').length>=2');
      const result=await ev('(()=>{var cards=Array.from(document.querySelectorAll('+JSON.stringify(selector)+')).slice(0,2);return cards.map(c=>{var t=c.querySelector(".card-title"),m=c.querySelector(".card-meta"),p=c.querySelector(".catalog-poster"),tr=t.getBoundingClientRect(),mr=m.getBoundingClientRect(),pr=p.getBoundingClientRect(),style=getComputedStyle(t);return {text:t.textContent,height:t.offsetHeight,line:parseFloat(style.lineHeight),clamp:style.webkitLineClamp,gap:(mr.top-tr.bottom)/(tr.height/t.offsetHeight),top:pr.top,poster:pr.height};});})()');
      assert.equal(result.length,2);
      assert.ok(result[1].text.length>24 && result.every(r=>r.clamp==='2'),JSON.stringify(result));
      assert.ok(Math.abs(result[0].height-result[0].line)<1.5&&Math.abs(result[1].height-2*result[1].line)<1.5,JSON.stringify(result));
      assert.ok(result.every(r=>r.gap>=0&&r.gap<=5)&&Math.abs(result[0].gap-result[1].gap)<1.5,JSON.stringify(result));
      assert.ok(Math.abs(result[0].top-result[1].top)<1.5&&Math.abs(result[0].poster-result[1].poster)<1.5,JSON.stringify(result));
    };
    await checkPosterTitles('.catalog-grid .catalog-card');
    await snap('poster-titles');
    await key(22);if(desktop&&/^home-resume-/.test(await active()))await key(20);assert.match(await active(),/^catalog-movie-/);
    await posterRing('.catalog-grid .catalog-card:first-child','poster-rounded-focus');
    await checkPosterReducedMotion('.catalog-grid .catalog-card:first-child');
    const gridShape=await ev('(()=>{const g=document.querySelector(".catalog-grid");return {count:g.children.length,cols:Number(g.dataset.focusColumns)};})()');
    assert.ok(gridShape.count>gridShape.cols,'fixture must have more than one grid row');
    for(let i=0;i<Math.floor((gridShape.count-1)/gridShape.cols);i++)await key(20);
    for(let i=0;i<(gridShape.count-1)%gridShape.cols;i++)await key(22);
    assert.equal(await ev('document.activeElement===document.querySelector(".catalog-grid .catalog-card:last-child")'),true);
    await posterRing('.catalog-grid .catalog-card:last-child','poster-scaled-grid-last');
    for(let i=0;i<(gridShape.count-1)%gridShape.cols;i++)await key(21);
    for(let i=0;i<Math.floor((gridShape.count-1)/gridShape.cols);i++)await key(19);
    await posterRing('.catalog-grid .catalog-card:first-child');
    await key(22);
    assert.equal(await ev('getComputedStyle(document.querySelector(".catalog-grid .catalog-card:first-child .catalog-poster")).boxShadow'),'none','previous poster ring must clear');
    await posterRing('.catalog-grid .catalog-card:nth-child(2)');
    if(desktop){
      const hoverRect=await ev('document.querySelector(".catalog-grid .catalog-card:first-child .catalog-poster").getBoundingClientRect().toJSON()');
      const prior=await active();
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:hoverRect.left+hoverRect.width/2,y:hoverRect.top+hoverRect.height/2});
      await sleep(150);
      const rings=await ev('Array.from(document.querySelectorAll(".catalog-grid .catalog-card .catalog-poster")).slice(0,2).map(p=>getComputedStyle(p).boxShadow)');
      const scales=await ev('Array.from(document.querySelectorAll(".catalog-grid .catalog-card .catalog-poster")).slice(0,2).map(p=>Number(getComputedStyle(p).transform.replace("matrix(","").split(",")[0]))');
      assert.ok(Math.abs(scales[0]-1.01)<.001&&Math.abs(scales[1]-1.02)<.001,JSON.stringify(scales));
      assert.equal(await active(),prior,'hover cannot move true keyboard focus');
      assert.ok(rings[0].includes('rgba(113, 217, 233, 0.88)')&&rings[0].includes('0px 0px 0px 3px'),JSON.stringify(rings));
      assert.ok(rings[1].includes('rgb(168, 241, 255)')&&rings[1].includes('0px 0px 0px 5px'),JSON.stringify(rings));
      await snap('desktop-poster-focus-hover');
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
      assert.equal(await ev('getComputedStyle(document.querySelector(".catalog-grid .catalog-card:first-child .catalog-poster")).boxShadow'),'none');
    }
    assert.ok(await ev('Math.abs(document.querySelector(".catalog-filter-row .catalog-button").getBoundingClientRect().left-document.querySelector(".page-heading h1").getBoundingClientRect().left)<1.5'),'movie filter alignment unchanged');
    await checkSearchRing('movie-search-focus');
    // Reproduce the reported screen: 高分 remains selected while 今日热门
    // has the remote/keyboard focus. Selection and focus must not conflate.
    await focus('[data-focus="catalog-category-trending"]');
    await key(22);await key(22);await key(22);
    assert.equal(await active(),'catalog-category-top_rated');await key(23);
    await wait('document.querySelector("[data-focus=catalog-category-top_rated]").getAttribute("aria-pressed")==="true"&&!!document.querySelector(".catalog-grid .catalog-card")');
    await key(21);await key(21);await key(21);
    assert.equal(await active(),'catalog-category-trending');
    await checkUnderlineTabs('[data-filter-row=category] .catalog-button','aria-pressed','movie-top-rated-trending-focus');
    assert.equal(await active(),'catalog-category-trending');
    await key(23);
    await wait('document.querySelector("[data-focus=catalog-category-trending]").getAttribute("aria-pressed")==="true"&&!!document.querySelector(".catalog-grid .catalog-card")');
    await focus('.catalog-grid .catalog-card:nth-child(2)');
    if(desktop){
      assert.equal(await ev('window.FlickDesktop&&document.documentElement.classList.contains("desktop-host")'),true);
      const checkDesktopSearch=async()=>{
        await select('[data-focus="catalog-search-toggle"]');
        assert.equal(await ev('!!document.querySelector(".catalog-search:not([hidden]) input")&&!document.querySelector("[data-focus=catalog-search-scan]")'),true);
        await ev('(()=>{let i=document.querySelector(".catalog-search input");i.value="合成查询";i.dispatchEvent(new Event("input",{bubbles:true}));document.querySelector(".catalog-search").requestSubmit();})()');
        await wait('document.querySelectorAll(".catalog-grid .catalog-card").length===20');
        assert.equal(await ev('document.querySelector(".catalog-search input").value'),"合成查询");
        assert.equal(await ev('!!document.querySelector("[data-focus=catalog-search-scan]")'),false);
        await select('[data-focus="catalog-search-clear"]');
        await select('[data-focus="catalog-search-toggle"]');
        assert.equal(await ev('document.querySelector(".catalog-search").hidden'),true);
      };
      await checkDesktopSearch();
      await wait('document.querySelectorAll(".catalog-grid .catalog-card").length===20');
      const geometry=()=>ev('(()=>{const root=document.documentElement,stage=document.getElementById("stage"),grid=document.querySelector(".catalog-grid"),cards=Array.from(grid.children),p=cards[0].querySelector(".card-title"),b=stage.getBoundingClientRect(),rect=cards[0].getBoundingClientRect();return {w:root.clientWidth,h:root.clientHeight,sw:b.width,sh:b.height,scale:getComputedStyle(stage).transform,cols:Number(grid.getAttribute("data-focus-columns")),actual:cards.filter(c=>Math.abs(c.getBoundingClientRect().top-rect.top)<1).length,fs:parseFloat(getComputedStyle(p).fontSize),cardWidth:rect.width,overflow:root.scrollWidth>root.clientWidth+1};})()');
      const resize=async(w,h,dpr=1)=>{await send('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:dpr,mobile:false});await wait('document.getElementById("stage").style.width==="'+w+'px"&&document.getElementById("stage").style.height==="'+h+'px"');await sleep(200);};
      const check=async(w,h)=>{const g=await geometry();assert.equal(g.w,w);assert.equal(g.h,h);assert.equal(g.sw,w);assert.equal(g.sh,h);assert.equal(g.cols,g.actual);assert.equal(g.fs,14);assert.ok(!g.overflow&&g.cardWidth>=145,JSON.stringify(g));return g;};
      const checkPosterArtwork=async()=>{
        await wait('(()=>{const p=document.querySelector(".catalog-grid .catalog-card:first-child .catalog-poster"),i=p&&p.querySelector("img");return i&&i.complete&&i.naturalWidth>0&&!p.classList.contains("image-pending");})()');
        const geometry=await ev('(()=>{const nodes=[...document.querySelectorAll(".catalog-grid .catalog-poster")];return nodes.map(p=>{const r=p.getBoundingClientRect(),i=p.querySelector("img"),a=i.getBoundingClientRect();return{ratio:r.height/r.width,match:Math.abs(a.height-r.height)<1.5&&Math.abs(a.width-r.width)<1.5,aspect:getComputedStyle(p).aspectRatio,loaded:i.complete&&i.naturalWidth>0,visible:getComputedStyle(i).visibility==="visible",pending:p.classList.contains("image-pending")};});})()');
        assert.ok(geometry.every(p=>Math.abs(p.ratio-1.5)<.03&&p.match&&p.aspect==='2 / 3'&&(!p.loaded||p.visible&&!p.pending)),JSON.stringify(geometry.slice(0,4)));
      };
      await resize(1920,1080);const wide=await check(1920,1080);await checkPosterArtwork();await snap('desktop-wide');
      await focus('.catalog-grid .catalog-card:nth-child(13)');const kept=await active();
      await ev('window.keptCard=document.activeElement');
      await resize(800,450);const narrow=await check(800,450);await checkPosterTitles('.catalog-grid .catalog-card');
      assert.ok(wide.cols>narrow.cols,JSON.stringify({wide,narrow}));assert.equal(await active(),kept);
      assert.equal(await ev('window.keptCard===document.activeElement'),true);
      assert.ok(await ev('(()=>{let a=document.activeElement.getBoundingClientRect(),b=document.getElementById("page-content").getBoundingClientRect();return a.top>=b.top-1&&a.bottom<=b.bottom+1;})()'));
      await key(19);assert.equal(await ev('Array.from(document.querySelector(".catalog-grid").children).indexOf(document.activeElement)'),12-narrow.cols);
      await snap('desktop-small');
      await resize(1280,800,2);const retina=await check(1280,800);await checkPosterTitles('.catalog-grid .catalog-card');await focus('.catalog-grid .catalog-card:first-child');await checkPosterArtwork();assert.ok(retina.cols>narrow.cols&&retina.cols<wide.cols);
      await resize(1280,800,1);assert.deepEqual(await geometry(),retina,'DPR must not change layout density');
      await snap('desktop-retina');
      await checkDelayedBackdrop();
      await checkDetailBackdrop('desktop-movie-backdrop',false);await snap('desktop-detail');
      await select('[data-person-id="91"]');await wait('document.querySelectorAll(".person-work-grid .catalog-card").length===20');await checkDetailEdge('.person-hero');
      await resize(1920,1080);let actor=await check(1920,1080);assert.ok(actor.cols>=wide.cols);
      await focus('.person-work-grid .catalog-card:nth-child(2)');
      await key(20);assert.equal(await ev('Array.from(document.querySelector(".person-work-grid").children).indexOf(document.activeElement)'),actor.cols+1);
      await snap('desktop-actor');
      await resize(1280,800);await back();assert.ok(await ev('document.querySelector(".catalog-backdrop").classList.contains("is-subdued")'),'restored actor focus must restore dim backdrop');await checkRestoredActor("desktop-actor-restored-focus");
      await select('[data-focus="catalog-find"]');await wait('document.querySelectorAll(".source-card").length>1');
      await checkCompactFilters('quality','desktop-compact-filter');
      await resize(800,450);await snap('desktop-source-small');
      assert.ok(await ev('(()=>{const p=document.querySelector(".torrent-source-scroll"),b=p.getBoundingClientRect();return b.top>=0&&b.bottom<=450&&b.height>95&&p.scrollHeight>p.clientHeight;})()'));
      await focus('.source-card');await key(20);
      assert.match(await active(),/^catalog-source-/);
      await back();await back();
      await select('[data-page="shows"]');await checkGutter();await wait('document.querySelectorAll(".tv-home-rail .catalog-card").length>2');
      await checkDesktopSearch();await wait('document.querySelectorAll(".tv-home-rail .catalog-card").length>2');
      await checkSearchRing('desktop-tv-search-focus');await checkProviderAlignment('desktop-platform-alignment');
      await select('[data-provider="all"]');
      await wait('!!document.querySelector("[data-filter-row=category] .catalog-button[aria-pressed=true]")');
      await checkUnderlineTabs('[data-filter-row=provider] .catalog-button','aria-pressed','desktop-tv-provider-tabs');
      await checkUnderlineTabs('[data-filter-row=category] .catalog-button','aria-pressed','desktop-tv-category-tabs');
      await select('[data-provider="netflix"]');
      await wait('document.querySelector("[data-provider=netflix]").getAttribute("aria-pressed")==="true"&&!!document.querySelector("[data-filter-row=category] .catalog-button[aria-pressed=true]")');
      await checkUnderlineTabs('[data-filter-row=provider] .catalog-button','aria-pressed','desktop-netflix-platform');
      await checkUnderlineTabs('[data-filter-row=category] .catalog-button','aria-pressed','desktop-netflix-category');
      await resize(600,500);
      for(const provider of ['tencent','iqiyi','youku','mango','bilibili']){
        await select('[data-provider="'+provider+'"]');
        await wait('document.querySelector("[data-provider='+provider+']").getAttribute("aria-pressed")==="true"');
        await checkUnderlineTabs('[data-filter-row=category] .catalog-button','aria-pressed','desktop-dense-'+provider);
      }
      await resize(800,450);
      await select('[data-provider="home"]');
      await wait('document.querySelectorAll(".tv-home-rail .catalog-card").length>2');
      await snap('desktop-tv-small');await resize(1920,1080);await snap('desktop-tv-wide');
      await control({longEpisodes:true});
      await select('.tv-home-rail [data-tmdb-id="42"]');await wait('document.querySelectorAll(".catalog-episode-grid [data-episode]").length===260');await resize(800,450);await checkDetailBackdrop('desktop-tv-backdrop',true);
      await select('[data-episode-view-mode="compact"]');
      const checkEpisodeLabels=async()=>{const labels=await ev('(()=>[...document.querySelectorAll(".catalog-episode-grid.is-compact .episode-compact-number")].map(e=>({label:e.textContent.trim(),fits:e.scrollWidth<=e.clientWidth+1,width:e.clientWidth,content:e.scrollWidth})))()');assert.equal(labels.length,260);assert.ok(labels.every(e=>e.fits),JSON.stringify(labels.filter(e=>!e.fits).slice(0,5)));};
      for(const [w,h,dpr] of [[800,450,1],[1024,600,2],[1280,800,1],[1920,1080,1]]){await resize(w,h,dpr);await checkEpisodeLabels();}
      await focus('[data-episode="250"]');await snap('desktop-episodes-250');
      await resize(800,450);await checkEpisodeLabels();await select('[data-episode-view-mode="cards"]');
      await control({longEpisodes:false});
      await snap('desktop-episode-small');
      await back();await select('[data-page="settings"]');await checkGutter();
      assert.equal(await active(),'settings-category-display','desktop nav activation enters selected category immediately');
      await key(21);assert.equal(await active(),'nav-settings');await key(22);assert.equal(await active(),'settings-category-display');
      await checkChoiceMarks();
      await checkGlobalSubtitle();await select('[data-focus="settings-category-tmdb"]');await checkTMDBSpacing();await snap('desktop-tmdb-connection');
      await select('[data-focus="settings-category-system"]');await checkChoiceMarks();await wait('document.querySelector("[data-update-message]").textContent.includes("已是最新版本")');
      await control({update:59});await select('[data-action="check-update"]');await wait('Array.from(document.querySelectorAll(".update-badge")).every(x=>!x.hidden)');await checkUpdateBadges(true);
      await focus('[data-page="settings"]');await snap('desktop-update-badge-icons');
      await select('[data-focus="settings-category-online"]');
      await key(22);assert.match(await active(),/^setting-regional-source-/);await snap('desktop-settings-small');
      await select('[data-focus="settings-category-download"]');assert.equal(await ev('!!document.querySelector("[data-action=test-downloader]")&&!document.querySelector("[data-action=scan-downloader]")'),true);await key(22);await key(20);
      assert.equal(await active(),'downloader-endpoint');
      await ev('window.keptInput=document.activeElement');
      await resize(1280,800);assert.equal(await ev('window.keptInput===document.activeElement'),true);
      await snap('desktop-settings');
      await select('[data-page="transfers"]');await checkGutter();assert.equal(await ev('!!document.querySelector("#torrent-input")&&!document.querySelector("[data-action=scan-torrent]")'),true);await snap('desktop-transfers');
      await checkLibraryBadges();await checkLibraryTypes();
      await select('[data-page="movies"]');await wait('document.querySelectorAll(".catalog-grid .catalog-card").length===20');
      await select('[data-page="settings"]');await checkGutter();assert.equal(await active(),'settings-category-download','desktop re-entry remembers category');await select('[data-focus="settings-category-display"]');await select('#setting-sidebar [data-setting-value="expanded"]');
      await wait('document.querySelector("#setting-sidebar").getAttribute("data-save-state")==="saved"');await checkUpdateBadges(true);
      await select('[data-focus="settings-category-system"]');await focus('[data-page="settings"]');await snap('desktop-update-badge-expanded');
      await control({update:0});await select('[data-action="check-update"]');await wait('Array.from(document.querySelectorAll(".update-badge")).every(x=>x.hidden)');await checkUpdateBadges(false);
      await select('[data-page="movies"]');await wait('document.querySelectorAll(".catalog-grid .catalog-card").length===20');
      const expanded=await check(1280,800);assert.ok(expanded.cols<=retina.cols);
      await snap('desktop-expanded');
      await resize(800,450);await check(800,450);
      await select('[data-page="settings"]');await checkGutter();await select('[data-focus="settings-category-download"]');
      const endpoint=await ev('document.querySelector("[data-focus=downloader-endpoint]").getBoundingClientRect().toJSON()');
      assert.ok(endpoint.width>120);
      await focus('[data-focus="downloader-endpoint"]');const prior=await active();
      const hover=await ev('document.querySelector("[data-focus=settings-category-online]").getBoundingClientRect().toJSON()');
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x:hover.left+10,y:hover.top+10});
      assert.equal(await active(),prior,'desktop hover should not steal focus');
      const pane=await ev('document.querySelector(".settings-pane").getBoundingClientRect().toJSON()');
      await send('Input.dispatchMouseEvent',{type:'mouseWheel',x:pane.left+40,y:pane.top+120,deltaX:0,deltaY:530});
      await sleep(250);assert.equal(await active(),prior,'desktop wheel should not steal focus');
      assert.ok(await ev('document.querySelector(".settings-pane").scrollTop>0'));
      await snap('desktop-expanded-minimum-settings');
      // Trigger the actual preparation dialog with local synthetic torrent data.
      await select('[data-page="movies"]');await wait('document.querySelectorAll(".catalog-grid .catalog-card").length===20');
      await select('.catalog-grid .catalog-card:first-child');await wait('!!document.querySelector("[data-focus=catalog-find]")');
      await select('[data-focus="catalog-find"]');await wait('document.querySelectorAll(".source-card").length>1');
      await checkSourceMediaDrawer('desktop-media-info');
      await select('.source-card');await wait('!!document.querySelector(".file-choices")');
      assert.equal(await ev('getComputedStyle(document.querySelector(".catalog-source-dialog")).filter'),'blur(3px)');
      assert.equal(await ev('getComputedStyle(document.querySelector("#dialog-layer .dialog-card")).filter'),'none');
      assert.equal(await ev('document.querySelector("#catalog-source-layer").getAttribute("aria-hidden")'),'true');
      await select('[data-focus="files-play"]');
      await wait('document.querySelector("[data-prepare-bytes]")&&document.querySelector("[data-prepare-bytes]").textContent.includes("48.0 MB")');
      assert.equal(await ev('getComputedStyle(document.querySelector(".catalog-source-dialog")).filter'),'blur(3px)');
      assert.equal(await ev('getComputedStyle(document.querySelector(".playback-prepare-card")).filter'),'none');
      await ev('document.querySelector(".prepare-heading-title").textContent="一场穿越漫长时光的星海之旅：梦境与未来的奇妙重逢"');
      const prepGeometry=()=>ev('(()=>{const q=s=>document.querySelector(s),r=e=>e.getBoundingClientRect(),box=r(q(".playback-prepare-card")),art=r(q(".prepare-art")),body=q(".prepare-body"),title=q(".prepare-heading-title"),stats=[...document.querySelectorAll(".prepare-stats>div")].map(c=>{const b=r(c);return [...c.querySelectorAll("span,strong")].every(n=>{const range=document.createRange();range.selectNodeContents(n);const a=range.getBoundingClientRect();return a.left>=b.left-1&&a.right<=b.right+1;});}),actions=[...document.querySelectorAll(".prepare-actions button:not([hidden])")].map(n=>r(n));return {box:box.toJSON(),artRatio:art.width/box.width,titleWidth:r(title).width,headingWidth:r(title.parentElement).width,titleHeight:r(title).height,stats,buttons:actions.every(b=>b.left>=box.left+1&&b.right<=box.right-1&&b.top>=box.top&&b.bottom<=box.bottom),bodyScroll:body.scrollHeight-body.clientHeight,focus:document.activeElement.dataset.focus};})()');
      for(const [w,h,dpr] of [[1280,800,1],[800,450,1],[673,568,2],[1920,1080,1]]){
        await resize(w,h,dpr);const g=await prepGeometry();await snap('desktop-prepare-'+w);
        assert.ok(g.stats.every(Boolean),JSON.stringify(g));
        assert.ok(g.artRatio<=.36&&g.titleWidth>=g.headingWidth*.95&&g.buttons&&g.box.height<=h-34,JSON.stringify(g));
        assert.equal(g.focus,'prepare-now');
      }
      await resize(800,450);await control({prepareFailed:true});
      await wait('!document.querySelector(".prepare-retry").hidden');
      const failed=await prepGeometry();await snap('desktop-prepare-failed');
      assert.ok(failed.stats.every(Boolean)&&failed.buttons,JSON.stringify(failed));assert.equal(failed.focus,'prepare-retry');
      // Desktop torrents use the Wails-native bridge, not Android or HTML video.
      await control({prepareFailed:false});
      await ev('delete window.FlickTVApp;window.fixtureFullscreen={enter:0,exit:0,active:false};window.runtime.WindowIsFullscreen=()=>Promise.resolve(window.fixtureFullscreen.active);window.runtime.WindowFullscreen=()=>{window.fixtureFullscreen.enter++;window.fixtureFullscreen.active=true;};window.runtime.WindowUnfullscreen=()=>{window.fixtureFullscreen.exit++;window.fixtureFullscreen.active=false;};window.fixtureMini={size:{w:800,h:450},pos:{x:80,y:60},min:{w:800,h:450},top:false,max:false};const m=window.fixtureMini,r=window.runtime;r.WindowGetSize=()=>Promise.resolve(m.size);r.WindowGetPosition=()=>Promise.resolve(m.pos);r.WindowSetSize=(w,h)=>{m.size={w,h}};r.WindowSetPosition=(x,y)=>{m.pos={x,y}};r.WindowSetMinSize=(w,h)=>{m.min={w,h}};r.WindowSetAlwaysOnTop=v=>{m.top=v};r.WindowIsMaximised=()=>Promise.resolve(m.max);r.WindowMaximise=()=>{m.max=true};r.WindowUnmaximise=()=>{m.max=false};');
      await select('[data-focus="prepare-retry"]');await wait('!!document.querySelector("[data-focus=prepare-now]:not([hidden]):not([disabled])")');
      await select('[data-focus="prepare-now"]');
      await wait('!!document.querySelector(".player-layer.native-player-active")&&window.fixtureMPVCalls.some(c=>c.name==="open")');
      assert.equal(await ev('!!document.querySelector(".html-video")'),false);
      assert.match(await ev('window.fixtureMPVCalls.find(c=>c.name==="open").source'),/^\/api\/torrent\/media\/[a-f0-9]{40}\?index=\d+$/);
      await ev('window.fixtureDesktopEmit("tracks",[{id:2,type:"sub",codec:"subrip",language:"eng",title:"Test A"},{id:3,type:"sub",codec:"subrip",language:"eng",title:"Test B"}]);window.fixtureDesktopEmit("duration","60");window.fixtureDesktopEmit("time","1");window.fixtureDesktopEmit("playing","");window.fixtureDesktopEmit("first-frame","");');
      await select('[data-focus="player-subtitles"]');await wait('!!document.querySelector(".player-menu-group[aria-label=内置字幕]")');
      assert.equal(await ev('!!document.querySelector(".player-menu-group[aria-label=已下载字幕]")'),false,'empty downloaded section is hidden');
      for (const [w,h,dpr] of [[800,450,1],[1280,800,2],[1920,1080,1]]) {
        await resize(w,h,dpr);
        await focus('[data-focus="menu-back"]');
        const close=await ev('(()=>{const a=document.querySelector(".player-menu"), b=document.querySelector("[data-focus=menu-back]"), r=a.getBoundingClientRect(), c=b.getBoundingClientRect(), s=getComputedStyle(b);return {width:c.width,height:c.height,top:c.top-r.top,right:r.right-c.right,shadow:s.boxShadow};})()');
        assert.equal(close.width,30,JSON.stringify(close));assert.equal(close.height,30,JSON.stringify(close));
        assert.ok(close.top>4&&close.right>4&&close.shadow.includes('0px 0px 0px 2px'),JSON.stringify(close));
        await snap('desktop-subtitle-select-'+w);
      }
      await resize(800,450);
      await back();assert.equal(await active(),'player-subtitles');
      await select('[data-focus="player-subtitle-settings"]');
      assert.equal(await active(),'subtitle-setting-language');
      assert.equal(await ev('Array.from(document.querySelectorAll(".player-menu-group-heading")).map(x=>x.textContent).join("|")'),'字幕显示|字幕翻译');
      await key(20);assert.equal(await active(),'subtitle-setting-size');
      assert.equal(await ev('getComputedStyle(document.querySelector("[data-focus=subtitle-setting-size]")).boxShadow'),'rgb(113, 217, 233) 0px 0px 0px 2px');
      assert.equal(await ev('getComputedStyle(document.querySelector("[data-focus=subtitle-setting-size]")).borderTopColor'),'rgba(0, 0, 0, 0)');
      await key(20);assert.equal(await active(),'subtitle-setting-delay');
      const originalDelay=await ev('document.querySelector("[data-inline-subtitle-delay]").textContent');
      await key(22);assert.notEqual(await ev('document.querySelector("[data-inline-subtitle-delay]").textContent'),originalDelay);
      assert.equal(await active(),'subtitle-setting-delay');
      await snap('desktop-player-inline-delay');
      await key(21);assert.equal(await ev('document.querySelector("[data-inline-subtitle-delay]").textContent'),originalDelay);
      await key(20);assert.equal(await active(),'subtitle-setting-translation');
      await snap('desktop-subtitle-settings');
      await focus('[data-focus="translation-retry"]');await key(20);
      assert.ok(await ev('(()=>{const n=document.querySelector("[data-subtitle-preferences-status]"), p=document.querySelector(".menu-body");return n.getBoundingClientRect().bottom<=p.getBoundingClientRect().bottom+1;})()'),'footer hint is visible at bottom');
      await back();assert.equal(await active(),'player-subtitle-settings');
      await select('[data-focus="player-subtitles"]');await select('[data-focus="embedded-subtitle-2"]');
      await wait('window.fixtureMPVCalls.some(c=>c.name==="subtitle"&&JSON.parse(c.value).id===2)');
      await ev('window.fixtureDesktopEmit("subtitle-cue",{trackId:2,token:"",text:"SYNTHETIC ORIGINAL A",start:0,end:8});window.fixtureDesktopEmit("time","2");');
      await wait('document.querySelector("[data-subtitle-primary]").textContent.includes("SYNTHETIC ORIGINAL A")');
      await wait('document.querySelector("[data-subtitle-secondary]").textContent.includes("合成译文 A")');
      await select('[data-focus="player-subtitles"]');await select('[data-focus="embedded-subtitle-3"]');
      await ev('window.fixtureDesktopEmit("subtitle-cue",{trackId:2,token:"",text:"STALE TRACK",start:0,end:8});window.fixtureDesktopEmit("subtitle-cue",{trackId:3,token:"",text:"SYNTHETIC ORIGINAL B",start:0,end:8});window.fixtureDesktopEmit("time","3");');
      await wait('document.querySelector("[data-subtitle-primary]").textContent.includes("SYNTHETIC ORIGINAL B")');
      await wait('document.querySelector("[data-subtitle-secondary]").textContent.includes("合成译文 B")');
      assert.equal(await ev('document.querySelector(".subtitle-overlay").textContent.includes("STALE TRACK")'),false);
      assert.equal(await ev('document.querySelector(".player-layer").classList.contains("is-fullscreen")'),true);
      assert.equal(await ev('!!document.querySelector("[data-focus=player-fullscreen],[data-focus=player-close]")'),false);
      assert.equal(await ev('!!document.querySelector("[data-focus=player-error-close]")'),true,'error fallback retains return');
      await ev('document.querySelector(".player-surface").dispatchEvent(new MouseEvent("dblclick",{bubbles:true}))');
      await wait('window.fixtureFullscreen.active');
      assert.deepEqual(await ev('window.fixtureFullscreen'),{enter:1,exit:0,active:true},'desktop never toggles fullscreen during playback');
      await snap('desktop-player-controls');
      const nativeBefore=await ev('window.fixtureMPVCalls.filter(c=>c.name==="open"||c.name==="close").length');
      await select('[data-focus="player-mini"]');
      await wait('document.querySelector(".player-layer").classList.contains("desktop-mini-player")&&window.fixtureMini.top');
      await resize(560,315);
      await ev('window.fixtureDesktopEmit("time","4");document.querySelector(".player-panel").dispatchEvent(new MouseEvent("mousemove",{bubbles:true}));');
      const mini=await ev('(()=>{const r=document.querySelector(".player-layer").getBoundingClientRect(),buttons=[...document.querySelectorAll(".player-controls button,.mini-volume")].filter(e=>e.getBoundingClientRect().width);return {visible:buttons.map(e=>e.dataset.focus),inside:buttons.every(e=>{const b=e.getBoundingClientRect();return b.left>=r.left&&b.right<=r.right&&b.bottom<=r.bottom}),subtitle:document.querySelector(".subtitle-overlay").textContent,focus:document.querySelector("[data-focus=player-mini]").getAttribute("aria-label")};})()');
      assert.equal(mini.inside,true,JSON.stringify(mini));assert.equal(mini.focus,'恢复全屏');
      assert.ok(mini.visible.includes('player-mini-stop')&&mini.visible.includes('mini-volume')&&!mini.visible.includes('player-subtitles'),JSON.stringify(mini));
      assert.match(mini.subtitle,/SYNTHETIC ORIGINAL B/);assert.match(mini.subtitle,/合成译文 B/);
      assert.equal(await ev('window.fixtureMPVCalls.filter(c=>c.name==="open"||c.name==="close").length'),nativeBefore,'mini preserves native session');
      await snap('desktop-mini-player-native');
      await select('[data-focus="player-mini"]');await wait('!document.querySelector(".player-layer").classList.contains("desktop-mini-player")&&window.fixtureFullscreen.active&&!window.fixtureMini.top');
      await resize(800,450);
      assert.equal(await ev('window.fixtureMPVCalls.filter(c=>c.name==="open"||c.name==="close").length'),nativeBefore,'restore preserves native session');
      // Real menu, actual fixture cache handoff: the chosen container subtitle
      // stays marked even when the renderer uses extracted text instead of MPV.
      await control({cachedSubtitles:true});
      await select('[data-focus="player-subtitles"]');
      await wait('!!document.querySelector("[data-focus=cached-subtitle-73][aria-pressed=true] .selection-icon")');
      await focus('[data-focus="cached-subtitle-73"]');
      assert.equal(await ev('document.querySelector("[data-focus=embedded-subtitle-off]").textContent.includes("取消当前字幕选择")'),true);
      assert.equal(await ev('document.querySelector("[data-focus=subtitle-toggle]").textContent.includes("暂时不显示，保留已选字幕")'),true);
      await control({cachedPreview:'New preview'});
      await wait('document.querySelector("[data-focus=cached-subtitle-73]").textContent.includes("New preview")');
      assert.equal(await active(),'cached-subtitle-73','passive preview refresh keeps focused track');
      await select('[data-focus="cached-subtitle-74"]');
      await select('[data-focus="player-subtitles"]');
      assert.equal(await active(),'cached-subtitle-74');
      assert.equal(await ev('!!document.querySelector("[data-focus=cached-subtitle-74][aria-pressed=true] .selection-icon")'),true);
      assert.equal(await ev('document.querySelector("[data-focus=subtitle-toggle] .state-switch").classList.contains("is-on")'),true);
      await select('[data-focus="subtitle-toggle"]');await select('[data-focus="player-subtitles"]');
      assert.equal(await ev('!!document.querySelector("[data-focus=cached-subtitle-74][aria-pressed=true] .selection-icon")'),true,'hidden retains selection');
      assert.equal(await ev('document.querySelector("[data-focus=subtitle-toggle]").getAttribute("aria-pressed")'),'false');
      await select('[data-focus="embedded-subtitle-off"]');await select('[data-focus="player-subtitles"]');
      assert.equal(await ev('!!document.querySelector("[data-focus=embedded-subtitle-off][aria-pressed=true] .selection-icon")'),true);
      await snap('desktop-subtitle-selection-off');
      await back();await control({cachedSubtitles:false});
      await ev('document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",bubbles:true,cancelable:true}))');
      await wait('!document.querySelector(".player-panel")&&window.fixtureFullscreen.exit===2');
      assert.deepEqual(await ev('window.fixtureFullscreen'),{enter:2,exit:2,active:false},'Esc restores browsing window');
      await wait('window.fixtureMPVCalls.some(c=>c.name==="close"&&c.hash)');
      assert.equal(await ev('!!document.querySelector(".playback-prepare-card")'),false);
      // Switch to the local synthetic online source via the real catalog path.
      if(await ev('!!document.querySelector("[data-focus=catalog-source-online]")'))await select('[data-focus="catalog-source-online"]');
      else {
        await select('[data-page="movies"]');await wait('!!document.querySelector(".catalog-grid .catalog-card")');
        await select('.catalog-grid .catalog-card:first-child');await wait('!!document.querySelector("[data-focus=catalog-online]")');await select('[data-focus="catalog-online"]');
      }
      await wait('!!document.querySelector("[data-focus=regional-play]")');
      await select('[data-focus="regional-play"]');await wait('!!document.querySelector(".html-video")&&document.querySelector(".html-video").readyState>=2');
      await ev('window.fixtureOnlineVideo=document.querySelector(".html-video");window.fixtureOnlineVideo.pause();window.fixtureOnlineTime=window.fixtureOnlineVideo.currentTime;');
      await select('[data-focus="player-mini"]');await wait('document.querySelector(".player-layer").classList.contains("desktop-mini-player")&&window.fixtureMini.top');
      await resize(560,315);
      assert.equal(await ev('window.fixtureOnlineVideo===document.querySelector(".html-video")&&window.fixtureOnlineVideo.currentTime===window.fixtureOnlineTime&&window.fixtureOnlineVideo.paused'),true,'mini must preserve online video and position');
      assert.equal(await ev('getComputedStyle(window.fixtureOnlineVideo).objectFit'),'contain');
      await snap('desktop-mini-player-online');
      await select('[data-focus="player-mini-stop"]');await wait('!document.querySelector(".player-panel")&&!window.fixtureMini.top&&!window.fixtureFullscreen.active');
      await resize(800,450);
      assert.deepEqual(await ev('window.fixtureMini.min'),{w:800,h:450});
      assert.deepEqual(errors,[],'uncaught browser exceptions');console.log('Desktop responsiveness passed',JSON.stringify({wide,narrow,retina,expanded}));return;
    }
    // Desktop stylesheet and window density must never affect Android/TV.
    assert.equal(await ev('window.FlickDesktop||document.documentElement.classList.contains("desktop-host")'),false);
    assert.equal(await ev('!!document.querySelector("[data-focus=catalog-search-scan]")'),true);
    assert.equal(await ev('document.querySelector(".catalog-grid").getAttribute("data-focus-columns")'),'6');
    assert.equal(await ev('parseFloat(getComputedStyle(document.querySelector(".catalog-card .card-title")).fontSize)'),18);
    const tvCanvas=await ev('(()=>{let s=document.getElementById("stage"),r=s.getBoundingClientRect();return {logical:s.offsetWidth,width:r.width,height:r.height};})()');
    assert.deepEqual(tvCanvas,{logical:1280,width:Number(width),height:Number(height)});
    // Movie: pending state survives later provider redraw; use the real TV key entry.
    await ev('window.FlickTVApp.getPlatform=()=> "android"');
    await checkDelayedBackdrop(); await checkDetailBackdrop('movie-backdrop',false);
    await key(20);assert.equal(await active(),"catalog-cast-0");await key(23);await wait('document.querySelectorAll(".person-work-grid .catalog-card").length===20');await checkDetailEdge('.person-hero');await snap('android-person-compact');await back();await checkRestoredActor("tv-actor-restored-focus");
    await ev('delete window.FlickTVApp.getPlatform');await select('[data-focus="catalog-find"]');
    const hash='b'.repeat(40),download='[data-focus="catalog-download-'+hash+'"]';
    await select(download);
    await metricWait(m=>m.downloads===1);
    await control({releaseProviders:true});
    await wait('document.querySelectorAll(".source-card").length>1');
    await checkCompactFilters('quality','movie-compact-filter');
    assert.equal(await ev('document.querySelector('+JSON.stringify(download)+').getAttribute("aria-busy")'),'true');
    await select(download); await sleep(250);
    assert.equal((await metrics()).downloads,1,'duplicate download after provider redraw');
    await control({releaseDownload:true});
    await wait('document.querySelector('+JSON.stringify(download)+').getAttribute("aria-busy")!=="true"');
    await control({errorProvider:'apibay'});
    await select('[data-focus="source-refresh"]');
    await wait('document.querySelector("[data-torrent-provider=apibay]")&&document.querySelector("[data-torrent-provider=apibay]").getAttribute("data-provider-state")==="error"');
    const providerSurfaces=await ev(`(()=>Array.from(document.querySelectorAll('[data-torrent-provider]')).map(n=>{const s=getComputedStyle(n),b=n.querySelector('button'),bs=getComputedStyle(b);return {name:n.getAttribute('data-torrent-provider'),border:s.borderTopWidth,bg:s.backgroundColor,role:n.getAttribute('role'),tab:n.tabIndex,retry:!b.hidden,retryBorder:bs.borderTopWidth,retryBg:bs.backgroundColor};}))()`);
    for(const p of providerSurfaces){assert.equal(p.border,'0px');assert.equal(p.bg,'rgba(0, 0, 0, 0)');assert.equal(p.tab,-1);assert.notEqual(p.role,'button');}
    const failedProvider=providerSurfaces.find(p=>p.name==='apibay');
    assert.ok(failedProvider.retry&&parseFloat(failedProvider.retryBorder)>0&&failedProvider.retryBg!=='rgba(0, 0, 0, 0)');
    await focus('[data-focus="source-provider-retry-apibay"]');await snap('torrent-provider-status');
    await control({errorProvider:''});await key(23);
    await wait('document.querySelector("[data-torrent-provider=apibay]")&&document.querySelector("[data-torrent-provider=apibay]").getAttribute("data-provider-state")==="ready"');
    await control({releaseProviders:false});
    await back(); await back(); await select('[data-page="shows"]');await checkGutter();
    await checkPosterTitles('.tv-home-rail .catalog-card');
    await key(22);assert.match(await active(),/^tv-home-/);
    await posterRing('.tv-home-rail .catalog-card:first-child','tv-poster-rounded-focus');
    const railCount=await ev('document.querySelector(".tv-home-rail").children.length');
    assert.ok(await ev('(()=>{const r=document.querySelector(".tv-home-rail");return r.scrollWidth>r.clientWidth;})()'),'fixture must scroll horizontally');
    for(let i=1;i<railCount;i++)await key(22);
    const railLast='.catalog-tv-home-section:first-child .tv-home-rail > :last-child';
    assert.equal(await ev('document.activeElement===document.querySelector('+JSON.stringify(railLast)+')'),true);
    await posterRing(railLast,'tv-poster-scaled-rail-last');
    assert.ok(await ev('(()=>{const r=document.querySelector(".tv-home-rail");return Math.abs(r.scrollWidth-r.clientWidth-r.scrollLeft)<=2;})()'),'final rail card must reach right edge');
    for(let i=1;i<railCount;i++)await key(21);
    await posterRing('.tv-home-rail .catalog-card:first-child');
    // Reported on a real TV: returning up from another group must reveal
    // the heading of that specific row, not only its first poster.
    await wait('document.querySelectorAll(".catalog-tv-home-section .tv-home-rail").length>=3');
    async function checkHomeShelf(){const b=await ev('(()=>{const n=document.activeElement,s=n.closest(".catalog-tv-home-section"),v=document.getElementById("page-content").getBoundingClientRect(),h=s.querySelector("header h2").getBoundingClientRect(),r=n.getBoundingClientRect();return {top:h.top,bottom:r.bottom,vtop:v.top,vbottom:v.bottom};})()');assert.ok(b.top>=b.vtop-1&&b.bottom<=b.vbottom+1,JSON.stringify(b));}
    await key(20);await checkHomeShelf();await key(20);await checkHomeShelf();await key(19);await checkHomeShelf();await key(19);await checkHomeShelf();await snap('tv-home-shelf-heading-restored');
    await checkSearchRing('tv-search-focus');await checkProviderAlignment('tv-platform-alignment');
    // The TV platform rail uses real production choices, not simulated labels.
    await focus('[data-focus="catalog-provider-home"]');
    const railState=()=>ev('(()=>{var rail=document.querySelector(".catalog-provider-rail"),row=rail.parentElement,buttons=Array.from(rail.querySelectorAll(".focusable")),a=document.activeElement.getBoundingClientRect(),b=rail.getBoundingClientRect();return {count:buttons.length,last:buttons[buttons.length-1].getAttribute("data-focus"),first:buttons[0].getAttribute("data-focus"),left:rail.scrollLeft,max:rail.scrollWidth-rail.clientWidth,visible:a.left>=b.left-1&&a.right<=b.right+1,before:row.classList.contains("has-before"),after:row.classList.contains("has-after")};})()');
    const head=await railState();assert.ok(head.count>8&&head.max>0&&head.after&&head.left<=2,JSON.stringify(head));
    for(let i=1;i<head.count;i++)await key(22);
    const tail=await railState();assert.equal(await active(),tail.last);
    assert.ok(tail.visible&&tail.before&&!tail.after&&tail.max-tail.left<=2,JSON.stringify(tail));
    await key(22);assert.equal(await active(),tail.last,'right boundary must not jump to another row');
    await snap('platform-end');
    await key(23);
    await wait('document.querySelector(".catalog-provider-rail [aria-pressed=true]").getAttribute("data-focus")==='+JSON.stringify(tail.last));
    await checkUnderlineTabs('[data-filter-row=provider] .catalog-button','aria-pressed','tv-provider-tabs');
    await checkUnderlineTabs('[data-filter-row=category] .catalog-button','aria-pressed','tv-category-tabs');
    await back();await wait('!!document.querySelector(".tv-home-rail .catalog-card")');
    assert.equal(await ev('document.querySelector(".catalog-provider-rail [aria-pressed=true]").getAttribute("data-provider")'),'home');
    // Match the reported screen: select Netflix, check both text tiers, then
    // return to the original TV home entry before proceeding to playback.
    await focus('[data-provider="home"]');await key(22);await key(22);assert.equal(await active(),'catalog-provider-netflix');await key(23);
    await wait('document.querySelector("[data-provider=netflix]").getAttribute("aria-pressed")==="true"&&!!document.querySelector(".catalog-grid .catalog-card")');
    await checkUnderlineTabs('[data-filter-row=provider] .catalog-button','aria-pressed','netflix-platform');
    await checkUnderlineTabs('[data-filter-row=category] .catalog-button','aria-pressed','netflix-category');
    for(const provider of ['tencent','iqiyi','youku','mango','bilibili']){
      await select('[data-provider="'+provider+'"]');
      await wait('document.querySelector("[data-provider='+provider+']").getAttribute("aria-pressed")==="true"');
      await checkUnderlineTabs('[data-filter-row=category] .catalog-button','aria-pressed','dense-'+provider);
    }
    await back();await wait('!!document.querySelector(".tv-home-rail .catalog-card")');
    await ev('window.FlickTVApp.getPlatform=()=> "android"');
    await select('.tv-home-rail [data-tmdb-id="42"]');await wait('document.querySelectorAll(".catalog-episode-grid [data-episode]").length>5');await checkDetailBackdrop('tv-backdrop',true);
    await ev('delete window.FlickTVApp.getPlatform');await select('[data-focus="catalog-find"]');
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
    await checkCompactFilters('episode','tv-compact-episode-filter');
    await checkCompactFilters('quality','tv-compact-quality-filter');
    await checkSourceMediaDrawer('tv-media-info');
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
    assert.equal(await ev('getComputedStyle(document.querySelector(".catalog-source-dialog")).filter'),'blur(3px)');
    assert.equal(await ev('getComputedStyle(document.querySelector("#dialog-layer .dialog-card")).filter'),'none');
    assert.equal(await ev('document.querySelector("#catalog-source-layer").getAttribute("aria-hidden")'),'true');
    await snap('chooser');
    await back();
    assert.equal(await ev('getComputedStyle(document.querySelector(".catalog-source-dialog")).filter'),'none');
    assert.equal(await ev('document.querySelector("#catalog-source-layer").hasAttribute("aria-hidden")'),false);
    assert.match(await active(),/^catalog-source-resume-/);
    assert.equal((await metrics()).startCalls,0,'cancel started a file');
    await back(); // leave the source modal before starting an automatic check
    await nextUpdateCheck({update:58,blockUpdate:true,historyFail:true});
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
    // Deliberately kill only the renderers of the disposable browser
    // launched by browser-e2e.py. Page.crash can hang inside Crashpad
    // on Linux runners; SIGKILL avoids any pagehide or graceful exit.
    const {webSocketDebuggerUrl}=await (await fetch(dev+'/json/version')).json();
    const targetId=(await (await fetch(dev+'/json/list')).json())
      .find(t=>t.webSocketDebuggerUrl===ws.url).id;
    crashObserver=new WebSocket(webSocketDebuggerUrl);
    let browserCrash, browserCommandId=0, browserPending=new Map();
    crashObserver.onmessage=e=>{
      const o=JSON.parse(e.data);
      if(o.id&&browserPending.has(o.id)){
        const [resolve,reject,timer]=browserPending.get(o.id);clearTimeout(timer);browserPending.delete(o.id);
        o.error?reject(Error(JSON.stringify(o.error))):resolve(o.result);
      }
      if(o.method==='Target.targetCrashed'&&o.params.targetId===targetId){browserCrash=o.params;crashed=true;}
    };
    await new Promise((r,j)=>{crashObserver.onopen=r;crashObserver.onerror=j;});
    const browserSend=(method,params={})=>new Promise((resolve,reject)=>{
      const id=++browserCommandId;
      browserPending.set(id,[resolve,reject,setTimeout(()=>{browserPending.delete(id);reject(Error('Browser CDP timeout: '+method));},10000)]);
      crashObserver.send(JSON.stringify({id,method,params}));
    });
    await browserSend('Target.setDiscoverTargets',{discover:true});
    const {processInfo}=await browserSend('SystemInfo.getProcessInfo');
    assert.ok(Number(browserPid)>1&&processInfo.some(p=>p.type==='browser'&&p.id===Number(browserPid)),
      'refusing to terminate processes outside the disposable test browser');
    const renderers=processInfo.filter(p=>p.type==='renderer'&&p.id>1&&p.id!==Number(browserPid));
    assert.ok(renderers.length,'test browser has no renderer');
    for(const p of renderers){try{process.kill(p.id,'SIGKILL');}catch(e){if(e.code!=='ESRCH')throw e;}}
    for(let i=0;!crashed&&i<200;i++) await sleep(50);
    assert.ok(crashed,'Chrome did not confirm disposable renderer termination');
    console.log('Synthetic renderer terminated',browserCrash||'Inspector.targetCrashed');
    ws.close();
    await control({historyFail:false,blockUpdate:false,libraryBadges:true});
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
    await nextUpdateCheck({update:58});await sleep(700);
    assert.equal(await ev('!!document.querySelector(".update-dialog")'),false,'same version prompted twice after next check');
    await nextUpdateCheck({update:0});
    await wait('Array.from(document.querySelectorAll(".update-badge")).every(x=>x.hidden)');await checkUpdateBadges(false);
    await nextUpdateCheck({update:59});
    await wait('!!document.querySelector(".update-dialog")');
    assert.match(await ev('document.querySelector(".update-dialog").textContent'),/fixture-59/);
    await key(23);await metricWait(m=>m.updateSeen===2);
    await metricWait(m=>m.transferConcurrent===0);
    await control({resetTransferMetrics:true});
    await select('[data-page="transfers"]');await checkGutter();
    assert.equal(await ev('!!document.querySelector("[data-action=scan-torrent]")'),true);
    const final = await metricWait(m=>m.transferCalls>=2);
    assert.equal(await active(),'torrent-add');
    assert.ok(final.transferCalls>=2);assert.equal(final.transferPeak,1);
    assert.equal(final.downloads,1);assert.equal(final.startCalls,1);
    // Settings choices stay in the page, with selection distinct from focus.
    await select('[data-page="settings"]');await checkGutter();
    assert.equal(await active(),'settings-category-display','TV nav OK enters selected category without a second key');await checkUpdateBadges(true);
    assert.equal(await ev('getComputedStyle(document.querySelector("[data-focus=settings-category-display]")).boxShadow'),'rgb(113, 217, 233) 0px 0px 0px 4px');
    assert.equal(await ev('getComputedStyle(document.querySelector("[data-focus=settings-category-display]")).borderTopColor'),'rgba(0, 0, 0, 0)');
    await key(21);assert.equal(await active(),'nav-settings');
    await key(22);assert.equal(await active(),'settings-category-display');
    await snap('settings-update-badge-icons');await snap('settings-direct-entry');
    await select('[data-focus="settings-category-display"]');
    await key(22); assert.equal(await active(),'setting-sidebar-1');
    await key(21);assert.equal(await active(),'setting-sidebar-0');
    assert.equal(await ev('document.activeElement.getAttribute("aria-pressed")'),'false');
    await key(23);
    await wait('document.documentElement.getAttribute("data-sidebar-mode")==="expanded"');
    await wait('document.querySelector("#setting-sidebar").getAttribute("data-save-state")==="saved"');
    assert.equal(await ev('document.activeElement.getAttribute("aria-pressed")'),'true');
    assert.equal(await ev('document.querySelector("#setting-sidebar [aria-pressed=true]").getAttribute("data-setting-value")'),'expanded');
    await checkUpdateBadges(true);await snap('settings-update-badge-expanded');await snap('settings-display');
    await key(21);assert.equal(await active(),'settings-category-display');
    await key(20);assert.equal(await active(),'settings-category-online');
    await key(22);assert.equal(await active(),'setting-regional-source-0');
    await key(22);await key(23);
    await wait('document.querySelector("#setting-regional-source").getAttribute("data-save-state")==="saved"');
    assert.equal(await ev('document.activeElement.getAttribute("data-setting-value")'),'maoyan');
    await key(20);assert.match(await active(),/^setting-online-source-/);
    await select('#setting-online-source [data-setting-value="cinejoy"]');
    await wait('document.querySelector("#setting-online-source").getAttribute("data-save-state")==="saved"');
    await checkChoiceMarks();await snap('settings-online');
    await select('[data-focus="settings-category-download"]');
    assert.equal(await ev('!!document.querySelector("[data-action=scan-downloader]")'),true);
    await key(22);assert.equal(await active(),'setting-download-client-2');
    await key(21);await key(23);assert.equal(await active(),'setting-download-client-1');
    await wait('document.querySelector("#setting-download-client").getAttribute("data-save-state")==="saved"');
    assert.ok(await ev('!!document.querySelector("[data-focus=downloader-username]")'));
    await key(20);assert.equal(await active(),'downloader-endpoint');
    await key(19);assert.equal(await active(),'setting-download-client-1');
    await key(22);await key(23);
    await wait('document.querySelector("#setting-download-client").getAttribute("data-save-state")==="saved"');
    assert.ok(await ev('!!document.querySelector("[data-focus=downloader-port]")'));
    assert.equal(await ev('document.querySelectorAll(".settings-option[aria-haspopup=dialog]").length'),0);
    assert.equal(await ev('Array.from(document.querySelectorAll("[role=dialog]")).some(x=>x.getBoundingClientRect().width>0)'),false);
    await checkChoiceMarks();await snap('settings-download');
    await select('[data-page="movies"]');await select('[data-page="settings"]');await checkGutter();
    assert.equal(await active(),'settings-category-download','re-entry focuses remembered category, not stale setting control');
    await key(21);assert.equal(await active(),'nav-settings');await key(23);assert.equal(await active(),'settings-category-download');
    await select('[data-focus="settings-category-system"]');
    await wait('!document.querySelector("[data-action=download-update]").hidden');
    assert.equal((await metrics()).updateDownloads,0,'update reminders must never download automatically');
    await select('#setting-update-proxy [data-setting-value="direct"]');
    await wait('document.querySelector("#setting-update-proxy").getAttribute("data-save-state")==="saved"');
    assert.equal(await ev('document.querySelectorAll("[data-action=copy-asset]").length'),1);
    await select('#setting-update-proxy [data-setting-value="https://ghfast.top/"]');
    await wait('document.querySelector("#setting-update-proxy").getAttribute("data-save-state")==="saved"');
    assert.equal(await ev('document.querySelectorAll("[data-action=copy-asset]").length'),5);
    assert.match(await ev('document.querySelector("[data-action=copy-asset]").textContent'),/ghfast.top/);
    await checkGlobalSubtitle();await select('[data-focus="settings-category-tmdb"]');await checkTMDBSpacing();
    await select('#setting-tmdb-connection [data-setting-value="proxy"]');
    await wait('document.querySelector("#setting-tmdb-connection").getAttribute("data-save-state")==="saved"');
    assert.match(await ev('document.querySelector("#setting-tmdb-connection [data-setting-value=proxy]").textContent'),/代理优先/);
    await select('[data-action="tmdb-test"]');
    await wait('!document.querySelector("[data-action=tmdb-test]").hasAttribute("aria-busy")');
    assert.match(await ev('document.querySelector("[data-tmdb-connection-status]").textContent'),/数据：代理.*图片：官方直连/);
    assert.equal(await active(),'settings-tmdb-test','connection check does not steal focus');await checkTMDBSpacing();await snap('tmdb-connection');
    await select('#setting-tmdb-connection [data-setting-value="auto"]');
    await wait('document.querySelector("#setting-tmdb-connection").getAttribute("data-save-state")==="saved"');
    await select('[data-focus="settings-category-system"]');

    // A manual check remains focusable while its HTTP response is held.
    await control({blockUpdate:true});
    const priorChecks=(await metrics()).updateChecks;
    await select('[data-action="check-update"]');
    await metricWait(m=>m.updateChecks===priorChecks+1);
    assert.equal(await active(),'settings-check-update');
    assert.equal(await ev('document.activeElement.disabled'),false);
    assert.equal(await ev('document.activeElement.getAttribute("aria-disabled")'),'true');
    await key(23);assert.equal((await metrics()).updateChecks,priorChecks+1,'repeat OK sends no second check');
    await key(22);assert.notEqual(await active(),'settings-check-update');
    await key(21);assert.equal(await active(),'settings-check-update');
    await key(20);assert.match(await active(),/^setting-update-proxy-/);
    const away=await active();
    await control({blockUpdate:false});
    await wait('document.querySelector("[data-action=check-update]").getAttribute("aria-busy")==="false"');
    assert.equal(await active(),away,'finished request must not steal focus');
    // Hold a polling GET carrying an active snapshot while selecting cancel.
    // The action must succeed during the read, and the stale GET cannot restore it.
    await control({blockUpdatePoll:true});
    await select('[data-action="download-update"]');await metricWait(m=>m.updateDownloads===1);
    await wait('!document.querySelector("[data-action=cancel-update]").hidden');
    assert.match(await ev('document.querySelector("[data-update-download]").textContent'),/30%/);
    await snap('settings-update-download');
    await metricWait(m=>m.updatePollHeld===1);
    assert.equal(await ev('document.querySelector("[data-action=cancel-update]").getAttribute("aria-disabled")'),'false','status polling cannot disable cancellation');
    await select('[data-action="cancel-update"]');
    await metricWait(m=>m.updateCancels===1);
    await wait('document.querySelector("[data-update-download]").textContent.includes("已取消")');
    await control({blockUpdatePoll:false});
    await metricWait(m=>m.updatePollReleased===1);
    await new Promise(r=>setTimeout(r,500));
    assert.equal(await ev('document.querySelector("[data-update-download]").textContent.includes("已取消")'),true,'stale active status cannot undo cancellation');
    assert.equal((await metrics()).updateCancels,1);
    assert.equal(await ev('document.querySelector(".update-badge").hidden'),false);
    await checkLibraryBadges();await checkLibraryTypes();
    // TV viewport uses the production menu, CSS and D-pad router with a
    // synthetic selected cached track. Never claim physical-device playback.
    await ev(`(()=>{const root=document.createElement('div');root.className='player-layer is-fullscreen';root.innerHTML='<div class="player-panel"><div class="player-menu"></div></div>';document.getElementById('stage').appendChild(root);const p=Object.assign(Object.create(FlickPlayer.prototype),{root,android:true,menu:'',menuGeneration:0,subtitleTracks:[{id:73,cached:true,selected:true,language:'eng',sample_line:'Synthetic preview'}],cachedSubtitleTrack:73,externalSubtitleActive:true,activeDownloadId:null,subtitleName:'英语',downloadedSubtitles:[],item:{title:'Fixture',torrentId:'a'.repeat(40)},overlay:{visible:true,delay:0},options:{escape:String,focus(id){const n=root.querySelector('[data-focus="'+id+'"]');if(!n)return false;n.focus({preventScroll:true});n.scrollIntoView({block:'nearest'});return true;},preferences:()=>({subtitleSize:28})},showControls(){},updateTranslationStatus(){},updateSubtitlePreferencesStatus(){}});window.subtitleMenuFixture=p;p.showMenu('subtitles');})()`);
    assert.equal(await active(),'cached-subtitle-73');
    assert.equal(await ev('!!document.querySelector("[data-focus=cached-subtitle-73][aria-pressed=true] .selection-icon")'),true);
    await ev('window.subtitleMenuFixture.moveFocus(document.activeElement,"up")');
    assert.equal(await active(),'embedded-subtitle-off');
    assert.equal(await ev('!!document.querySelector("[data-focus=cached-subtitle-73][aria-pressed=true] .selection-icon")'),true,'moving focus never clears track selection');
    assert.equal(await ev('document.querySelector("[data-focus=embedded-subtitle-off]").textContent.includes("取消当前字幕选择")'),true);
    await ev('window.subtitleMenuFixture.moveFocus(document.activeElement,"down");window.subtitleMenuFixture.moveFocus(document.activeElement,"down")');
    assert.equal(await active(),'subtitle-toggle');
    assert.equal(await ev('document.querySelector("[data-focus=subtitle-toggle]").textContent.includes("暂时不显示，保留已选字幕")'),true);
    await snap('tv-subtitle-selection');await ev('window.subtitleMenuFixture.root.remove();delete window.subtitleMenuFixture');
    assert.deepEqual(errors,[],'uncaught browser exceptions');
    console.log(width+'x'+height+' passed',JSON.stringify(final));
  } catch(error) {
    console.error('Last focus:',await active().catch(()=>'(unavailable)'),'browser exceptions:',JSON.stringify(errors));
    await snap('failure').catch(()=>{}); throw error;
  } finally {if(ws)ws.close();if(crashObserver)crashObserver.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});

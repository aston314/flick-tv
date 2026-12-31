'use strict';
// Playwright renders production pages with synthetic playback clocks and
// local-only files. This verifies layout and interaction, not actual video.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const output=process.argv[2]||'/tmp/flick-smart-skip-left-browser';
fs.mkdirSync(output,{recursive:true});
(async()=>{
 const server=spawn('python3',[path.join(__dirname,'browser_fixture.py')],{stdio:['ignore','pipe','ignore']});
 const port=await new Promise((resolve,reject)=>{server.stdout.once('data',d=>resolve(Number(String(d).trim())));server.once('error',reject);});
 const base='http://127.0.0.1:'+port;
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,headless:true,args:['--disable-background-networking','--no-sandbox']});
 try{
 for(const [width,height,desktop] of [[960,540,false],[1280,720,false],[1920,1080,false],[800,450,true],[1280,800,true],[1920,1080,true]]){
 const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
 const prefix=(desktop?'desktop':'tv')+'-'+width;
 let requests=0;
 await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==base)return route.abort();
   if(url.pathname==='/api/player/smart-skip'){
     requests++;
     await new Promise(r=>setTimeout(r,250));
     return route.fulfill({json:{intro:{start:10,end:90,verified:true},outro:url.searchParams.get('episode')==='2'?{start:1650,end:1800,verified:true}:{start:1650,end:1760}}});
   }
   if(url.pathname==='/api/catalog/tv/42'){
      const response=await route.fetch(),data=await response.json();data.imdbId='tt0012345';
      return route.fulfill({response,json:data});
   }
   return route.continue();
 });
 await page.addInitScript(({desktop})=>{
  window.fixturePlayback=[];window.fixtureCommands=[];window.fixtureSeeks=[];
  if(desktop){
   window.runtime={EventsOn(){},WindowIsFullscreen(){return Promise.resolve(false)},WindowFullscreen(){},WindowUnfullscreen(){}};
   window.go={main:{App:{}}};
  }else{
   const open=(source,title,session,at)=>window.fixturePlayback.push({source,title,session,at});
   window.FlickTVApp={getPlatform:()=> 'android',openSourceSession:open,openSourceSessionWithOptions:open,playerCommand:(name,value)=>window.fixtureCommands.push({name,value}),closeSource(){},closeSourceAndRelease(){},setVideoBounds(){},capturePoster(){},setTextEditing(){},setSelectFocused(){}};
  }
 },{desktop});
 await page.goto(base);
 await page.locator('#app').waitFor({state:'visible'});
 // Capture the instance created by the real catalogue path; entry point and
 // markup remain unmodified.
 await page.evaluate(()=>{
  const original=FlickPlayer.prototype.present,seek=FlickPlayer.prototype.seek;
  FlickPlayer.prototype.present=function(){window.fixturePlayer=this;return original.apply(this,arguments)};
  FlickPlayer.prototype.seek=function(seconds,automatic){window.fixtureSeeks.push(seconds);return seek.apply(this,arguments)};
  // Desktop layout still uses the real online player / DOM. Replace only
  // the HTML decoder clock to avoid actual short fixture-media events
  // overwriting the synthetic long episode position.
  if(window.FlickDesktop)FlickPlayer.prototype.attachVideo=function(){
   this.video=this.root.querySelector('.html-video');
   let position=0;Object.defineProperty(this.video,'currentTime',{configurable:true,get(){return position},set(v){position=v}});
  };
 });
 const select=async(selector)=>{
   const loc=page.locator(selector).first();await loc.waitFor({state:'visible'});
   if(desktop)await loc.click();else{await loc.focus();await page.evaluate(()=>window.FlickTVKey(23));}
 };
 await select('[data-page="shows"]');
 await select('.tv-home-rail [data-tmdb-id="42"]');
 await select('[data-focus="catalog-episode-mode-online"]');
 await select('[data-focus="catalog-episode-1"]');
 await select('[data-focus="regional-play"]');
 await page.waitForFunction(()=>window.fixturePlayer&&window.fixturePlayer.item);
 if(desktop){
   // Allow local HTML5 initialization, then freeze its real short fixture clock
   // so synthetic episode duration/position can be exercised.
   await page.waitForFunction(()=>window.fixturePlayer.video);
   await page.evaluate(()=>{const v=window.fixturePlayer.video;v.pause();});
 }else await page.waitForFunction(()=>window.fixturePlayback.length===1);
 await page.addStyleTag({content:'.player-surface{background:radial-gradient(ellipse at 55% 42%,#344555,#111923 68%)!important;}.player-surface .html-video{visibility:hidden;}'}); // synthetic backdrop only
 const event=(name,value)=>page.evaluate(({name,value})=>window.fixturePlayer.event(name,value),{name,value});
 await event('duration',1800);await event('time',30);await event('first-frame','');await event('playing','');
 const button=page.locator('[data-focus="player-smart-skip"]');
 await button.waitFor({state:'visible'});
 assert.equal(await button.innerText(),'跳过片头');
 const caption='这是一句用于测试的较长字幕，确保智能跳过按钮不会覆盖文字内容。This is a deliberately long synthetic caption.';
 await page.evaluate(c=>window.FlickTVSetSubtitleText('1\n00:00:01,000 --> 00:29:59,000\n'+c+'\n\n','srt'),caption);
 await event('time',30);
 assert.ok(await page.locator('[data-subtitle-primary]').innerText());
 // Check actual painted bounds, not just CSS declarations.
 async function geometry(){
  return page.evaluate(()=>{
   const rect=s=>{const n=document.querySelector(s),r=n.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
   return {button:rect('.player-smart-skip'),status:rect('.player-status'),timeline:rect('.player-timeline'),subtitle:rect('.subtitle-text'),panel:rect('.player-panel'),
     active:document.activeElement.getAttribute('data-focus'),hidden:document.querySelector('.player-layer').classList.contains('controls-hidden'),actions:getComputedStyle(document.querySelector('.player-actions')).visibility,mark:document.querySelector('.player-layer').classList.contains('has-smart-skip')};
  });
 }
 const noIntersect=(a,b)=>a.right<=b.left+.5||b.right<=a.left+.5||a.bottom<=b.top+.5||b.bottom<=a.top+.5;
 let shown=await geometry();
 assert.ok(shown.button.left>=shown.panel.left&&shown.button.left<shown.panel.left+width*.065&&shown.button.bottom<shown.status.top-5,JSON.stringify(shown));
 assert.ok(noIntersect(shown.button,shown.timeline)&&noIntersect(shown.button,shown.subtitle),JSON.stringify(shown));
 assert.ok(shown.mark&&!shown.hidden);
 assert.equal(shown.active,'player-toggle','suggestion does not steal focus');
 await page.screenshot({path:path.join(output,prefix+'-shown-subtitle.png')});
 await page.evaluate(()=>window.fixturePlayer.hideControls());
 await page.waitForFunction(()=>document.querySelector('.player-layer').classList.contains('controls-hidden'));
 await page.waitForTimeout(250);
 let hidden=await geometry();
 assert.ok(hidden.hidden&&hidden.actions==='hidden'&&hidden.button.bottom>shown.button.bottom,JSON.stringify(hidden));
 assert.ok(hidden.panel.bottom-hidden.button.bottom<45&&hidden.button.left===shown.button.left&&noIntersect(hidden.button,hidden.subtitle),JSON.stringify(hidden));
 assert.notEqual(hidden.active,'player-smart-skip');
 await page.screenshot({path:path.join(output,prefix+'-hidden-subtitle.png')});
 if(!desktop){
  // Hidden UP intentionally reaches the suggestion, RIGHT or DOWN returns
  // to the adjacent timeline, UP returns to the suggestion.
  await page.evaluate(()=>window.FlickTVKey(19));
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-focus')),'player-smart-skip');
  await page.evaluate(()=>window.FlickTVKey(22));
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-focus')),'player-seek');
  await page.evaluate(()=>window.FlickTVKey(19));
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-focus')),'player-smart-skip');
  await page.evaluate(()=>window.FlickTVKey(20));
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-focus')),'player-seek');
  await page.evaluate(()=>window.FlickTVKey(19));
  await page.screenshot({path:path.join(output,prefix+'-focused.png')});
  await page.evaluate(()=>window.FlickTVKey(23));
 }else{
  // Pointer must be able to click the independent button while controls hide.
  assert.equal(await button.isEnabled(),true);
  await button.hover();
  const hover=await geometry();
  assert.ok(hover.hidden&&hover.button.bottom===hidden.button.bottom,'hover must not move the target');
  await button.click();
 }
 await page.waitForFunction(()=>window.fixtureSeeks.includes(90));
 assert.equal(await button.isVisible(),false);
 assert.equal(await page.evaluate(()=>document.querySelector('.player-layer').classList.contains('has-smart-skip')),false);
 // Actual second segment still uses the same safe location and manual action.
 await event('time',90);await event('cache-ready','');await event('duration',1800);await event('time',1700);await event('playing','');
 await button.waitFor({state:'visible'});
 assert.equal(await button.innerText(),'建议跳过片尾');
 const outro=await geometry();assert.ok(noIntersect(outro.button,outro.subtitle)&&noIntersect(outro.button,outro.status),JSON.stringify(outro));
 await page.screenshot({path:path.join(output,prefix+'-outro.png')});
 assert.equal(requests,1);
 if(!desktop&&width===960){
   // The setting lives in the existing player trim panel and saves with the
   // same preference writer; enabling during a single-source segment is silent.
   await select('[data-focus="player-episode-trim"]');
   const toggle=page.locator('[data-focus="episode-trim-smart-auto"]');
   assert.equal(await toggle.getAttribute('aria-pressed'),'false');
   await page.screenshot({path:path.join(output,prefix+'-auto-off.png')});
   await select('[data-focus="episode-trim-smart-auto"]');
   assert.equal(await toggle.getAttribute('aria-pressed'),'true');
   assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-focus')),'episode-trim-smart-auto');
   await page.waitForFunction(()=>fetch('/api/settings').then(r=>r.json()).then(v=>v.preferences.smartAutoSkip===true));
   await page.screenshot({path:path.join(output,prefix+'-auto-on.png')});
   await page.evaluate(()=>window.FlickTVBack());
   assert.equal(await button.isVisible(),false);
   assert.equal(await page.evaluate(()=>window.fixtureSeeks.length),1);
   await select('[data-focus="player-episode-trim"]');
   await select('[data-focus="episode-trim-smart-auto"]');
   assert.equal(await toggle.getAttribute('aria-pressed'),'false');
   await page.waitForFunction(()=>fetch('/api/settings').then(r=>r.json()).then(v=>v.preferences.smartAutoSkip===false));
   await page.evaluate(()=>window.FlickTVBack());
   await button.waitFor({state:'visible'});
   // Re-enable, leave the current source, and actually select episode 2
   // from the production detail page. The persisted setting applies there.
   await select('[data-focus="player-episode-trim"]');
   await select('[data-focus="episode-trim-smart-auto"]');
   await page.waitForFunction(()=>fetch('/api/settings').then(r=>r.json()).then(v=>v.preferences.smartAutoSkip===true));
   await page.evaluate(()=>window.FlickTVBack());
   await page.evaluate(()=>window.FlickTVBack());
   await page.waitForFunction(()=>!document.querySelector('.player-panel'));
   await page.evaluate(()=>window.FlickTVBack());
   await select('[data-focus="catalog-episode-2"]');
   await select('[data-focus="regional-play"]');
   await page.waitForFunction(()=>window.fixturePlayback.length===2);
   await event('duration',1800);await event('time',0);await event('first-frame','');await event('playing','');
   await page.waitForFunction(()=>window.fixturePlayer.smartSkipState.ranges&&window.fixturePlayer.smartSkipState.ranges.intro);
   await page.evaluate(()=>window.fixturePlayer.hideControls());
   await event('time',10);
   await page.waitForFunction(()=>window.fixtureSeeks.filter(v=>v===90).length===2);
   assert.equal(await button.isVisible(),false);
   assert.equal(await page.evaluate(()=>window.fixturePlayer.hiddenControls),true,'automatic skip must not surface controls');
   await page.screenshot({path:path.join(output,prefix+'-automatic-intro.png')});
   await event('time',90);await event('cache-ready','');await event('playing','');
   await page.evaluate(()=>window.fixturePlayer.seek(12));
   await event('time',12);await event('cache-ready','');await event('playing','');
   assert.equal(await page.evaluate(()=>window.fixtureSeeks.filter(v=>v===90).length),2,'rewinding after auto skip must not retrigger');
   await page.evaluate(()=>window.fixturePlayer.hideControls());
   await event('time',1651);
   await page.waitForFunction(()=>window.fixtureSeeks.includes(1799));
   assert.equal(await button.isVisible(),false);
   assert.equal(await page.evaluate(()=>window.fixturePlayer.hiddenControls),true);
   await event('time',1799);await event('cache-ready','');
   await page.evaluate(()=>window.FlickTVKey(23));
   await select('[data-focus="player-episode-trim"]');
   await select('[data-focus="episode-trim-smart-auto"]');
   assert.equal(await toggle.getAttribute('aria-pressed'),'false');
   await page.waitForFunction(()=>fetch('/api/settings').then(r=>r.json()).then(v=>v.preferences.smartAutoSkip===false));
   await page.evaluate(()=>window.FlickTVBack());
 }
 await page.evaluate(()=>window.FlickTVBack());
 await page.waitForFunction(()=>!document.querySelector('.player-panel'));
 assert.equal(await page.locator('.player-smart-skip').count(),0);
 assert.equal(await page.evaluate(()=>document.querySelector('.player-layer').classList.contains('has-smart-skip')),false);
 assert.ok(await page.evaluate(()=>!!document.activeElement.getAttribute('data-focus')));
 console.log(prefix,JSON.stringify({shownGap:shown.status.top-shown.button.bottom,hiddenBottom:hidden.panel.bottom-hidden.button.bottom,subtitleSafe:true,seek:90,exit:true}));
 await page.close();
 }
 }finally{await browser.close();server.kill();}
})().catch(error=>{console.error(error);process.exitCode=1;});

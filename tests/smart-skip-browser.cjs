'use strict';
// Product entry point, real DOM + remote keys. Synthetic native clock and
// metadata only; no real media, network or device claims.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path');
const output=process.argv[2]||'/tmp/flick-smart-skip-browser';
const fs=require('node:fs');fs.mkdirSync(output,{recursive:true});
(async()=>{
 const server=spawn('python3',[path.join(__dirname,'browser_fixture.py')],{stdio:['ignore','pipe','ignore']});
 const port=await new Promise((resolve,reject)=>{server.stdout.once('data',d=>resolve(Number(String(d).trim())));server.once('error',reject);});
 const base='http://127.0.0.1:'+port;
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,headless:true,args:['--disable-background-networking','--no-sandbox']});
 try{
 for(const [width,height] of [[960,540],[1280,720],[1920,1080]]){
 const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
 let requests=0;
 await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==base)return route.abort();
   if(url.pathname==='/api/player/smart-skip'){
     requests++;
     await new Promise(r=>setTimeout(r,300));
     return route.fulfill({json:{intro:{start:10,end:90,verified:true},outro:{start:1650,end:1760}}});
   }
   if(url.pathname==='/api/catalog/tv/42'){
      const response=await route.fetch();const data=await response.json();data.imdbId='tt0012345';
      return route.fulfill({response,json:data});
   }
   return route.continue();
 });
 await page.addInitScript(()=>{
  window.fixturePlayback=[];window.fixtureCommands=[];
  window.FlickTVApp={getPlatform:()=> 'android',openSourceSession:(source,title,session,at)=>window.fixturePlayback.push({source,title,session,at}),openSourceSessionWithOptions:(source,title,session,at)=>window.fixturePlayback.push({source,title,session,at}),
    playerCommand:(name,value)=>window.fixtureCommands.push({name,value}),closeSource:()=>{},closeSourceAndRelease:()=>{},setVideoBounds:()=>{},capturePoster:()=>{},setTextEditing:()=>{},setSelectFocused:()=>{}};
 });
 await page.goto(base);
 await page.locator('#app').waitFor({state:'visible'});
 const select=async(selector)=>{const loc=page.locator(selector).first();await loc.waitFor({state:'visible'});await loc.focus();await page.evaluate(()=>window.FlickTVKey(23));};
 await select('[data-page="shows"]');
 await select('.tv-home-rail [data-tmdb-id="42"]');
 await select('[data-focus="catalog-episode-mode-online"]');
 await select('[data-focus="catalog-episode-1"]');
 await select('[data-focus="regional-play"]');
 await page.waitForFunction(()=>window.fixturePlayback.length===1);
 const playback=await page.evaluate(()=>window.fixturePlayback[0]);
 const event=(name,value)=>page.evaluate(({name,value,session})=>window.FlickTVPlayerEvent(name,value,session),{name,value,session:playback.session});
 await page.addStyleTag({content:'.player-surface{background:radial-gradient(ellipse at 55% 42%,#344555,#111923 68%)!important;}'});
 await event('duration',1800);await event('time',30);await event('first-frame','');await event('playing','');
 const button=page.locator('[data-focus="player-smart-skip"]');
 assert.equal(await button.isVisible(),false,'must not wait for suggestions before playback');
 await button.waitFor({state:'visible'});
 assert.equal(await button.innerText(),'跳过片头');
 const markers=await page.evaluate(()=>['intro','outro'].map(kind=>{const n=document.querySelector('[data-trim-'+kind+']');return [n.style.display,parseFloat(n.style.left),parseFloat(n.style.width),getComputedStyle(n).backgroundColor];}));
 assert.equal(markers[0][0],'block');assert.equal(markers[1][0],'block');
 assert.ok(Math.abs(markers[0][1]-10/1800*100)<.001&&Math.abs(markers[0][2]-80/1800*100)<.001,JSON.stringify(markers));
 assert.ok(Math.abs(markers[1][1]-1650/1800*100)<.001&&Math.abs(markers[1][2]-110/1800*100)<.001,JSON.stringify(markers));
 assert.notEqual(markers[0][3],markers[1][3]);
 assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-focus')),'player-toggle','do not steal focus');
 assert.equal(await page.evaluate(()=>window.fixtureCommands.filter(c=>c.name==='seek').length),0,'must not auto skip');
 await page.evaluate(()=>{window.FlickTVKey(19);window.FlickTVKey(19);});
 assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-focus')),'player-smart-skip');
 const rect=await button.boundingBox();assert.ok(rect.x>=-0.5&&rect.y>=-0.5&&rect.x+rect.width<=width+.5&&rect.y+rect.height<=height+.5,JSON.stringify(rect));
 await page.screenshot({path:path.join(output,width+'-intro.png')});
 await page.evaluate(()=>window.FlickTVKey(23));
 await page.waitForFunction(()=>window.fixtureCommands.some(c=>c.name==='seek'&&JSON.parse(c.value)===90));
 assert.equal(await button.isVisible(),false);
 // Native seek completes; arrive in the single-provider outro.
 await event('time',90);await event('cache-ready','');await event('time',1700);await event('playing','');
 await button.waitFor({state:'visible'});assert.equal(await button.innerText(),'建议跳过片尾');
 await page.screenshot({path:path.join(output,width+'-outro.png')});
 assert.equal(requests,1,'one background request per episode');
 await event('duration',1801);await event('time',1701);
 assert.equal(requests,1,'duration jitter does not trigger another request');
 await page.close();
 console.log(width+'×'+height+' production fixture entry, remote navigation, explicit seek, single source suggestion and request bound OK');
 }
 }finally{await browser.close();server.kill();}
})().catch(error=>{console.error(error);process.exitCode=1;});

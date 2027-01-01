'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const out=process.argv[2]||'/tmp/flick-home-continue-browser';fs.mkdirSync(out,{recursive:true});
(async()=>{
 const server=spawn('python3',[path.join(__dirname,'browser_fixture.py')],{stdio:['ignore','pipe','ignore']});
 const port=await new Promise((resolve,reject)=>{server.stdout.once('data',d=>resolve(Number(String(d).trim())));server.once('error',reject)});
 const base='http://127.0.0.1:'+port;
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,headless:true,args:['--disable-background-networking','--no-sandbox']});
 try{
 for(const [width,height,desktop] of [[960,540,false],[1280,720,false],[1920,1080,false],[800,450,true],[1280,800,true],[1920,1080,true]]){
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});let historyReads=0,titleReads=0;
  const rec=(kind,id,time,episode=1,completed=false,position=30)=>({id:'online-'+kind+'-'+id+'-e'+episode,position,duration:100,progress:position/100,updatedAt:time,completed,catalogOnly:true,subtitleContext:{kind,tmdbId:id,displayTitle:(kind==='movie'?'影片':'电视剧')+' '+id,posterUrl:'/fixture-poster/'+id+'.svg',year:'2026',season:2,episode}});
  const rows=[rec('movie',41,800),rec('movie',44,1000),rec('movie',45,900),rec('movie',47,1100,1,true,100),rec('movie',49,1200,1,false,0),rec('tv',42,400,1),rec('tv',42,700,7),rec('tv',43,500,3),rec('tv',48,900,1,true,100)];
  for(let i=0;i<20;i++){rows.push(rec('movie',50+i,100+i));rows.push(rec('tv',60+i,100+i));}
  await page.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==base)return route.abort();
   if(url.pathname==='/api/library'){historyReads++;return route.fulfill({json:{items:rows}})}
   if(/^\/api\/catalog\/(movie|tv)\/\d+$/.test(url.pathname))titleReads++;
   return route.continue();
  });
  await page.addInitScript(({desktop})=>{if(desktop){window.runtime={EventsOn(){}};window.go={main:{App:{}}};}else window.FlickTVApp={getPlatform:()=> 'android',setTextEditing(){},setSelectFocused(){},setVideoBounds(){}};},{desktop});
  await page.goto(base);const rail=page.locator('.home-continue-rail'),active=()=>page.evaluate(()=>document.activeElement.getAttribute('data-focus')),key=code=>page.evaluate(code=>window.FlickTVKey(code),code);
  await rail.waitFor({state:'visible'});await page.locator('.card-grid.catalog-grid > .catalog-card').first().waitFor({state:'visible'});
  assert.deepEqual(await rail.locator('[data-home-resume]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-home-resume'))),['tmdb-movie-44','tmdb-movie-45','tmdb-movie-41'].concat(Array.from({length:17},(_,i)=>'tmdb-movie-'+(69-i))));
  assert.equal(await page.locator('.home-continue-divider h2').textContent(),'今日热门');assert.equal(titleReads,0);assert.equal(historyReads,1);
  await page.locator('[data-focus="catalog-category-trending"]').focus();await key(20);assert.equal(await active(),'home-resume-tmdb-movie-44');
  await key(20);assert.match(await active(),/^catalog-movie-/);await key(19);assert.equal(await active(),'home-resume-tmdb-movie-44');
  await page.screenshot({path:path.join(out,(desktop?'desktop':'tv')+'-'+width+'-movie.png')});
  for(let i=0;i<20;i++)await key(22);assert.equal(await active(),'tv-home-more-home-continue');
  let edge=await rail.evaluate(n=>{let a=n.getBoundingClientRect(),b=document.activeElement.getBoundingClientRect();return {left:b.left-a.left,right:a.right-b.right}});
  assert.ok(edge.left>=0&&edge.right>=0,JSON.stringify(edge));
  await key(23);assert.equal(await page.locator('[data-library-type="movie"]').getAttribute('aria-pressed'),'true');assert.equal(await page.locator('[data-library-mode="continue"]').getAttribute('aria-selected'),'true');
  await page.evaluate(()=>window.FlickTVBack());await rail.waitFor();assert.equal(await active(),'tv-home-more-home-continue');await page.locator('[data-category="top_rated"]').click();assert.equal(await rail.count(),0);
  await page.locator('[data-category="trending"]').click();await rail.waitFor();await page.locator('[data-focus="catalog-search-toggle"]').click();await page.locator('[data-focus="catalog-query"]').fill('Synthetic');await page.locator('[data-focus="catalog-search"]').click();assert.equal(await rail.count(),0);
  await page.locator('[data-page="shows"]').click();await rail.waitFor();await page.locator('[data-tv-home-section] .catalog-card').first().waitFor({state:'visible'});
  assert.deepEqual(await rail.locator('[data-home-resume]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-home-resume'))),['tmdb-tv-42','tmdb-tv-43'].concat(Array.from({length:18},(_,i)=>'tmdb-tv-'+(79-i))));
  assert.match(await rail.locator('[data-home-resume="tmdb-tv-42"]').textContent(),/第2季 · 第7集/);
  await page.locator('[data-focus="catalog-provider-home"]').focus();await key(20);assert.equal(await active(),'home-resume-tmdb-tv-42');await key(20);assert.match(await active(),/^tv-home-trending_week-/);await key(19);assert.equal(await active(),'home-resume-tmdb-tv-42');
  const shelfBounds=()=>page.evaluate(()=>{const a=document.activeElement,section=a.closest('.catalog-tv-home-section'),v=document.getElementById('page-content').getBoundingClientRect();if(!section)return null;const h=section.querySelector('header h2').getBoundingClientRect(),r=a.getBoundingClientRect();return {headTop:h.top,headBottom:h.bottom,cardTop:r.top,cardBottom:r.bottom,viewTop:v.top,viewBottom:v.bottom};});
  const assertShelf=async()=>{const b=await shelfBounds();assert.ok(b&&b.headTop>=b.viewTop-1&&b.cardBottom<=b.viewBottom+1,JSON.stringify(b));};
  await assertShelf();await key(20);await assertShelf();
  await page.waitForFunction(()=>document.querySelectorAll('.catalog-tv-home-section .tv-home-rail').length>=3);
  await key(20);await assertShelf();await key(20);await assertShelf();
  await key(19);await assertShelf();await page.screenshot({path:path.join(out,(desktop?'desktop':'tv')+'-'+width+'-middle-shelf-up.png')});await key(19);await assertShelf();await key(19);await assertShelf();
  await page.screenshot({path:path.join(out,(desktop?'desktop':'tv')+'-'+width+'-shows.png')});
  await rail.locator('[data-home-continue-more]').click();assert.equal(await page.locator('[data-library-type="tv"]').getAttribute('aria-pressed'),'true');
  await page.evaluate(()=>window.FlickTVBack());await rail.waitFor();assert.equal(await active(),'tv-home-more-home-continue');await page.locator('[data-provider="netflix"]').click();assert.equal(await rail.count(),0);
  await page.close();console.log('continue home '+width+'x'+height+' desktop='+desktop+' passed');
 }
 // A real app player session with synthetic native events: a previously
 // watched older episode becomes latest before its history write completes.
 {
  const page=await browser.newPage({viewport:{width:960,height:540}});
  const row=(id,episode,updatedAt,position)=>({id:'fixture-'+id+'-'+episode,title:'Fixture '+id,position,duration:100,progress:position/100,updatedAt,source:'/fixture-playback.mp4',subtitleContext:{kind:'tv',tmdbId:id,displayTitle:'Fixture '+id,posterUrl:'/fixture-poster/'+id+'.svg',season:2,episode}});
  const rows=[row(42,2,10,20),row(42,5,30,50),row(43,1,40,30)];
  let releaseWrite,firstWrite=new Promise(r=>releaseWrite=r),writes=0;
  await page.route('**/*',async r=>{const u=new URL(r.request().url());if(u.origin!==base)return r.abort();if(u.pathname==='/api/library')return r.fulfill({json:{items:rows}});
   if(u.pathname==='/api/history'&&r.request().method()==='PUT'){writes++;await firstWrite;return r.fulfill({json:r.request().postDataJSON()})}return r.continue();});
  await page.addInitScript(()=>{window.fixturePlayback=[];const open=(source,title,session,at)=>window.fixturePlayback.push({source,title,session,at});window.FlickTVApp={getPlatform:()=> 'android',setTextEditing(){},setSelectFocused(){},setVideoBounds(){},openSourceSession:open,openSourceSessionWithOptions:open,playerCommand(){},closeSource(){},closeSourceAndRelease(){},capturePoster(){}};});
  await page.goto(base);await page.locator('[data-page="shows"]').click();
  const rail=page.locator('.home-continue-rail'),order=()=>rail.locator('[data-home-resume]').evaluateAll(ns=>ns.map(n=>n.getAttribute('data-home-resume')));
  await rail.waitFor();assert.deepEqual(await order(),['tmdb-tv-43','tmdb-tv-42']);
  assert.equal(await rail.locator('[data-home-continue-more]').count(),0);
  await page.locator('[data-page="library"]').click();await page.locator('[data-library-type="tv"]').click();
  await page.locator('[data-id="fixture-42-2"]').click();await page.waitForFunction(()=>window.fixturePlayback.length===1);
  const session=await page.evaluate(()=>window.fixturePlayback[0].session);
  for(const [type,detail] of [['duration',100],['time',35],['first-frame',''],['paused','']])await page.evaluate(([type,detail,session])=>window.FlickTVPlayerEvent(type,detail,session),[type,detail,session]);
  await page.waitForFunction(()=>document.querySelector('#player-layer')&&!document.querySelector('#player-layer').hidden);
  await page.evaluate(()=>window.FlickTVBack());await page.waitForFunction(()=>document.querySelector('#player-layer').hidden);
  await page.locator('[data-page="shows"]').click();await rail.waitFor();assert.deepEqual(await order(),['tmdb-tv-42','tmdb-tv-43']);assert.match(await rail.locator('[data-home-resume="tmdb-tv-42"]').textContent(),/第2季 · 第2集/);
  assert.ok(writes>0);const oldFocus=await page.evaluate(()=>document.activeElement.getAttribute('data-focus'));
  releaseWrite();await page.waitForFunction(()=>{const x=JSON.parse(localStorage.getItem('flick-pending-history-v1')||'{}');return !x.entries||x.entries.length===0});
  assert.deepEqual(await order(),['tmdb-tv-42','tmdb-tv-43']);assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-focus')),oldFocus);
  await rail.locator('[data-home-resume="tmdb-tv-42"]').click();await page.waitForFunction(()=>window.fixturePlayback.length===2);
  assert.equal(await page.evaluate(()=>window.fixturePlayback[1].at),35);
  await page.close();console.log('new viewing order and exact episode resume while history write pending passed');
 }
 for(const count of [1,6,10,20,21]){
  const page=await browser.newPage({viewport:{width:960,height:540}});
  const rows=[];for(const kind of ['movie','tv'])for(let i=1;i<=count;i++)rows.push({id:kind+i,title:kind+i,position:10,duration:100,updatedAt:i,subtitleContext:{kind,tmdbId:i,displayTitle:kind+i,season:1,episode:1}});
  await page.route('**/*',r=>{const u=new URL(r.request().url());return u.origin!==base?r.abort():u.pathname==='/api/library'?r.fulfill({json:{items:rows}}):r.continue();});
  await page.goto(base);const rail=page.locator('.home-continue-rail');await rail.waitFor();
  for(const kind of ['movie','tv']){if(kind==='tv'){await page.locator('[data-page="shows"]').click();await rail.waitFor();}assert.equal(await rail.locator('[data-home-resume]').count(),Math.min(count,20));assert.equal(await rail.locator('[data-home-continue-more]').count(),count>20?1:0);}
  await page.close();
 }
 const empty=await browser.newPage({viewport:{width:960,height:540}});await empty.route('**/*',r=>new URL(r.request().url()).origin!==base?r.abort():r.continue());await empty.goto(base);await empty.locator('.card-grid.catalog-grid .catalog-card').first().waitFor();assert.equal(await empty.locator('.home-continue-rail').count(),0);assert.equal(await empty.locator('.home-continue-divider').count(),0);await empty.close();
 }finally{await browser.close();server.kill();}
})().catch(e=>{console.error(e);process.exitCode=1});

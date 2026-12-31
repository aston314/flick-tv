'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const output=process.argv[2]||'/tmp/flick-watched-poster-browser';
fs.mkdirSync(output,{recursive:true});
(async()=>{
 const server=spawn('python3',[path.join(__dirname,'browser_fixture.py')],{stdio:['ignore','pipe','ignore']});
 const port=await new Promise((resolve,reject)=>{server.stdout.once('data',d=>resolve(Number(String(d).trim())));server.once('error',reject);});
 const base='http://127.0.0.1:'+port;
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,headless:true,args:['--disable-background-networking','--no-sandbox']});
 try{
 for(const [width,height,desktop] of [[960,540,false],[1280,720,false],[1920,1080,false],[800,450,true],[1280,800,true],[1920,1080,true]]){
 const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});
 let watchedReads=0,metadataReads=0,releaseWatched;
 const gate=new Promise(r=>releaseWatched=r);
 const title=(kind,tmdbId)=>({id:'tmdb-'+kind+'-'+tmdbId,kind,tmdbId,title:'合成影片',score:0,posterUrl:'/fixture-poster/'+tmdbId+'.svg'});
 const watched=[title('movie',41),title('tv',42),title('movie',242)];
 await page.route('**/*',async route=>{
   const url=new URL(route.request().url());
   if(url.origin!==base)return route.abort();
   if(url.pathname==='/api/library/watched'){
      watchedReads++;await gate;return route.fulfill({json:{items:watched}});
   }
   if(url.pathname==='/api/library'){
      return route.fulfill({json:{items:[
       {id:'online-movie-241',title:'实际播放记录',position:20,duration:900,started:true,subtitleContext:{kind:'movie',tmdbId:241,displayTitle:'实际播放记录'}},
       {id:'online-movie-141',title:'仅下载',position:0,duration:900,started:false,subtitleContext:{kind:'movie',tmdbId:141,displayTitle:'仅下载'}}
      ]}});
   }
   if(/^\/api\/catalog\/(movie|tv)\/\d+$/.test(url.pathname))metadataReads++;
   if(url.pathname==='/api/catalog/movie/141'){
      const response=await route.fetch(),data=await response.json();
      data.tmdbId=141;data.title='尚未播放的测试影片';data.imdbId='tt0012345';
      return route.fulfill({response,json:data});
   }
   if(url.pathname==='/api/history'&&route.request().method()==='PUT'){
      const entry=route.request().postDataJSON();
      if(entry.started && entry.subtitleContext && entry.subtitleContext.tmdbId===141 && !watched.some(item=>item.tmdbId===141)){
        watched.push(title('movie',141));
      }
   }
   if(url.pathname==='/api/catalog/movie'){
      const response=await route.fetch(),data=await response.json();
      data.items=data.items.map(item=>item.tmdbId===242?{...item,date:'2099-01-01',status:'Planned'}:item);
      return route.fulfill({response,json:data});
   }
   return route.continue();
 });
 await page.addInitScript(({desktop})=>{
  if(desktop){window.runtime={EventsOn(){}};window.go={main:{App:{}}};}
  else {
    window.fixturePlayback=[];
    const open=(source,title,session,at)=>window.fixturePlayback.push({source,title,session,at});
    window.FlickTVApp={getPlatform:()=> 'android',setTextEditing(){},setSelectFocused(){},setVideoBounds(){},openSourceSession:open,openSourceSessionWithOptions:open,playerCommand(){},closeSource(){},closeSourceAndRelease(){},capturePoster(){}};
  }
 },{desktop});
 await page.goto(base);
 await page.locator('#app').waitFor({state:'visible'});
 const card=(id,kind='movie')=>page.locator('.catalog-card[data-tmdb-id="'+id+'"]').first();
 const mark=(id)=>card(id).locator('.poster-watch-mark');
 await card(41).waitFor({state:'visible'});
 await card(41).focus();
 const before=await card(41).boundingBox();
 assert.equal(await mark(41).isVisible(),false,'not guessed while watched API is pending');
 assert.equal(await mark(241).isVisible(),true,'existing progress immediately available');
 assert.equal(await mark(141).isVisible(),false,'download alone is not playback');
 assert.equal(await mark(242).count(),0,'upcoming title should never have badge');
 releaseWatched();
 await mark(41).waitFor({state:'visible'});
 assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-tmdb-id')),'41','asynchronous marker does not steal focus');
 const after=await card(41).boundingBox();assert.deepEqual(after,before,'marker does not affect card layout');
 const geometry=await card(41).evaluate(n=>{
  const p=n.querySelector('.catalog-poster'),m=n.querySelector('.poster-watch-mark'),rating=n.querySelector('.catalog-rating');
  const r=p.getBoundingClientRect(),b=m.getBoundingClientRect(),s=rating.getBoundingClientRect();
  return {width:b.width,height:b.height,center:Math.abs((b.left+b.right-r.left-r.right)/2),top:b.top-r.top,scoreGap:s.left-b.right,svg:m.querySelector('svg').getAttribute('focusable'),pointer:getComputedStyle(m).pointerEvents,focusClass:n.classList.contains('is-focused')};
 });
 assert.ok(geometry.center<.6&&geometry.top>0&&geometry.scoreGap>1,JSON.stringify(geometry));
 assert.equal(geometry.svg,'false');assert.equal(geometry.pointer,'none');assert.ok(Math.abs(geometry.width-geometry.height)<.2);
 if(!desktop&&width===960)assert.ok(geometry.width>=18&&geometry.width<=22,JSON.stringify(geometry));
 await page.screenshot({path:path.join(output,(desktop?'desktop':'tv')+'-'+width+'-movie.png')});
 assert.equal(metadataReads,0,'watched index load must not fetch extra title metadata');
 assert.equal(watchedReads,1,'one startup index read, not one per poster');
 const nav=page.locator('[data-page="shows"]');await nav.click();
 const watchedTV=page.locator('.tv-home-rail [data-tmdb-id="42"]').first();
 await watchedTV.locator('.poster-watch-mark').waitFor({state:'visible'});
 assert.equal(await page.locator('.tv-home-rail [data-tmdb-id="142"]').first().locator('.poster-watch-mark').isVisible(),false);
 await watchedTV.focus();
 await page.screenshot({path:path.join(output,(desktop?'desktop':'tv')+'-'+width+'-tv.png')});
 assert.equal(watchedReads,1,'navigation does not reload watched index');
 // Verify portrait library cards, but not horizontal continue-watch tiles.
 await page.locator('[data-page="library"]').click();
 await page.locator('[data-focus="library-continue"]').waitFor({state:'visible'});
 assert.equal(await page.locator('.poster .poster-watch-mark').count(),0);
 await page.locator('[data-focus="library-all"]').click();
 await page.locator('.library-title-card[data-id="tmdb-movie-241"] .poster-watch-mark').waitFor({state:'visible'});
 assert.equal(await page.locator('.library-title-card[data-id="tmdb-movie-141"] .poster-watch-mark').isVisible(),false);
 if(!desktop&&width===960){
   // Actual user-facing online selection and native playback clock; a mere
   // details visit must not mark the title. Only acknowledged history does.
   await page.locator('[data-page="movies"]').click();
   const target=card(141);
   await target.click();
   await page.locator('[data-focus="catalog-online"]').waitFor({state:'visible'});
   assert.equal(watched.some(item=>item.tmdbId===141),false);
   await page.locator('[data-focus="catalog-online"]').click();
   await page.locator('[data-focus="regional-play"]').click();
   await page.waitForFunction(()=>window.fixturePlayback.length===1);
   const playback=await page.evaluate(()=>window.fixturePlayback[0]);
   const event=(name,value)=>page.evaluate(({name,value,session})=>window.FlickTVPlayerEvent(name,value,session),{name,value,session:playback.session});
   await event('duration',1800);await event('time',12);await event('first-frame','');
   await page.evaluate(()=>window.FlickTVBack());
   await page.waitForFunction(()=>!document.querySelector('.player-panel'));
   await page.evaluate(()=>window.FlickTVBack());
   await page.evaluate(()=>{if(!document.querySelector('.catalog-grid .catalog-card'))window.FlickTVBack();});
   await mark(141).waitFor({state:'visible'});
   assert.equal(watched.some(item=>item.tmdbId===141),true);
   await page.screenshot({path:path.join(output,'tv-960-after-playback.png')});
 }
 console.log((desktop?'desktop':'TV')+' '+width+'×'+height+': '+JSON.stringify(geometry));
 await page.close();
 }
 }finally{await browser.close();server.kill();}
})().catch(error=>{console.error(error);process.exitCode=1;});

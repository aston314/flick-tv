'use strict';
const {chromium}=require('playwright'),assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const out=process.argv[2]||'/tmp/flick-continue-actions-browser';fs.mkdirSync(out,{recursive:true});
(async()=>{
 const server=spawn('python3',[path.join(__dirname,'browser_fixture.py')],{stdio:['ignore','pipe','ignore']});
 const port=await new Promise((resolve,reject)=>{server.stdout.once('data',d=>resolve(Number(String(d).trim())));server.once('error',reject)}),base='http://127.0.0.1:'+port;
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,headless:true,args:['--disable-background-networking','--no-sandbox']});
 try{
 for(const [width,height,desktop] of [[960,540,false],[1280,720,false],[1920,1080,false],[800,450,true],[1280,800,true],[1920,1080,true]]){
  const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1});let posts=[],watchedPosts=[],fail=true,blocked=false,unblock;const barrier=new Promise(r=>unblock=r);
  const rec=(kind,id,time,episode=1,completed=false,position=30)=>({id:'online-'+kind+'-'+id+'-e'+episode,position,duration:100,progress:position/100,updatedAt:time,completed,catalogOnly:true,subtitleContext:{kind,tmdbId:id,displayTitle:(kind==='movie'?'影片':'电视剧')+' '+id,posterUrl:'/fixture-poster/'+id+'.svg',year:'2026',season:2,episode}});
  let rows=[rec('movie',42,100),rec('movie',44,200),rec('tv',42,100,1,true,100),rec('tv',42,300,7),rec('tv',42,400,8,false,0),rec('tv',43,200,3)];
  let watchedRows=[{id:'tmdb-movie-42',kind:'movie',tmdbId:42,title:'影片 42',score:8,posterUrl:'/fixture-poster/42.svg',backdropThumbnailUrl:'/fixture-poster/42.svg'},{id:'tmdb-tv-43',kind:'tv',tmdbId:43,title:'电视剧 43',score:8,posterUrl:'/fixture-poster/43.svg',backdropThumbnailUrl:'/fixture-poster/43.svg'}];
  await page.route('**/*',async route=>{const url=new URL(route.request().url());if(url.origin!==base)return route.abort();
   if(url.pathname==='/api/library')return route.fulfill({json:{items:rows}});
   if(url.pathname==='/api/library/watched')return route.fulfill({json:{items:watchedRows}});
   if(url.pathname==='/api/library/remove'){const b=route.request().postDataJSON();if(b.collection==='watched'){watchedPosts.push(b);watchedRows=watchedRows.filter(r=>!b.ids.includes(r.id));return route.fulfill({json:{collection:'watched',removed:b.ids.length}});}posts.push(b);assert.equal(b.collection,'history');assert.deepEqual(b.torrentIds,[]);assert.match(b.historyWriter,/^[0-9a-f]{32}$/);if(fail){fail=false;return route.fulfill({status:503,json:{error:'Synthetic failure'}});}if(blocked)await barrier;rows=rows.filter(r=>!b.ids.includes(r.id));return route.fulfill({json:{collection:'history',removed:b.ids.length}});}
   return route.continue();
  });
  await page.addInitScript(({desktop})=>{if(desktop){window.runtime={EventsOn(){}};window.go={main:{App:{}}};}else window.FlickTVApp={getPlatform:()=> 'android',setTextEditing(){},setSelectFocused(){},setVideoBounds(){}};},{desktop});
  const rail=page.locator('.home-continue-rail'),card=(kind,id)=>rail.locator('[data-home-resume="tmdb-'+kind+'-'+id+'"]'),drawer=page.locator('.source-action-drawer'),active=()=>page.evaluate(()=>document.activeElement.dataset.focus),key=code=>page.evaluate(code=>window.FlickTVKey(code),code),back=()=>page.evaluate(()=>window.FlickTVBack());
  const open=async target=>{await target.focus();if(desktop)await target.click({button:'right'});else{await page.evaluate(()=>window.FlickTVSelectKey(true,false));await drawer.waitFor();await page.evaluate(()=>window.FlickTVSelectKey(false,false));}await drawer.waitFor();};
  const name=(desktop?'desktop':'tv')+'-'+width+'x'+height;
  await page.goto(base);await card('movie',44).waitFor();
  await open(card('movie',44));assert.equal(await active(),'continue-delete');assert.equal(posts.length,0);assert.match(await drawer.textContent(),/观看操作.*影片 44/);await page.screenshot({path:path.join(out,name+'-movie-menu.png')});
  await key(23);assert.equal(await active(),'source-action-back');assert.match(await drawer.textContent(),/1 条观看记录/);assert.equal(posts.length,0);await page.screenshot({path:path.join(out,name+'-movie-confirm.png')});
  await back();assert.equal(await active(),'continue-delete');await back();assert.equal(await active(),'home-resume-tmdb-movie-44');assert.equal(posts.length,0);
  // Failed request keeps the card and offers a retry; successful retry deletes only this title.
  await open(card('movie',44));await key(23);await key(22);assert.equal(await active(),'continue-delete-confirm');await key(23);await page.waitForFunction(()=>document.activeElement.dataset.focus==='source-action-back');assert.equal(posts.length,1);assert.equal(await card('movie',44).count(),1);
  await key(22);await key(23);await drawer.waitFor({state:'hidden'});await card('movie',44).waitFor({state:'detached'});assert.equal(await active(),'home-resume-tmdb-movie-42');assert.deepEqual(posts[1].ids,['online-movie-44-e1']);
  await page.locator('[data-page="shows"]').click();await card('tv',42).waitFor();await open(card('tv',42));await key(23);assert.match(await drawer.textContent(),/2 条观看记录/);await page.screenshot({path:path.join(out,name+'-tv-confirm.png')});
  // Pending request cannot be triggered a second time or close the modal.
  blocked=true;await key(22);await key(23);await page.waitForFunction(()=>document.querySelector('[data-action=continue-delete-confirm]').getAttribute('aria-disabled')==='true');await key(23);await back();assert.equal(await drawer.count(),1);unblock();await drawer.waitFor({state:'hidden'});await card('tv',42).waitFor({state:'detached'});assert.deepEqual(posts[2].ids,['online-tv-42-e1','online-tv-42-e7']);assert.equal(posts.length,3);assert.equal(await active(),'home-resume-tmdb-tv-43');assert.ok(rows.some(r=>r.id==='online-tv-42-e8'));assert.ok(rows.some(r=>r.id==='online-movie-42-e1'));
  // Last-card deletion removes the entire shelf, with focus returning to content, not a detached node.
  blocked=false;await open(card('tv',43));await key(23);await key(22);await key(23);await drawer.waitFor({state:'hidden'});await rail.waitFor({state:'detached'});assert.ok((await active())&&!String(await active()).startsWith('home-resume-'));
  await page.locator('[data-page="movies"]').click();await card('movie',42).waitFor();assert.equal(await card('movie',44).count(),0);assert.equal(await rail.locator('[data-home-resume]').count(),1);
  assert.equal(await page.locator('.catalog-poster').count()>0,true);
  // Library Recently Watched cards use the normal watched-title API, not the playback history API.
  await page.locator('[data-page="library"]').click();await page.locator('[data-library-mode="browsing"]').click();
  const lib=id=>page.locator('.library-grid [data-id="'+id+'"]');
  await lib('tmdb-movie-42').waitFor();await open(lib('tmdb-movie-42'));assert.match(await drawer.textContent(),/保留播放进度/);await key(23);assert.match(await drawer.textContent(),/最近观看记录/);await page.screenshot({path:path.join(out,name+'-library-watched-confirm.png')});await key(22);await key(23);await drawer.waitFor({state:'hidden'});await lib('tmdb-movie-42').waitFor({state:'detached'});assert.deepEqual(watchedPosts[0].ids,['tmdb-movie-42']);assert.ok(rows.some(r=>r.id==='online-movie-42-e1'));assert.equal(await active(),'card-tmdb-tv-43');
  // Continue Watching in the library is one playback card, not an entire series.
  rows.push(rec('tv',55,100,1),rec('tv',55,200,2));await page.reload();await page.locator('[data-page="library"]').click();await page.locator('[data-library-mode="continue"]').click();
  await lib('online-tv-55-e2').waitFor();await open(lib('online-tv-55-e2'));await key(23);assert.match(await drawer.textContent(),/一条播放记录/);await page.screenshot({path:path.join(out,name+'-library-history-confirm.png')});await key(22);await key(23);await drawer.waitFor({state:'hidden'});await lib('online-tv-55-e2').waitFor({state:'detached'});assert.deepEqual(posts.at(-1).ids,['online-tv-55-e2']);assert.equal(await lib('online-tv-55-e1').count(),1);
  // Existing batch management retains the original tap/checkbox behavior.
  const postCount=posts.length;await page.locator('[data-library-action="manage"]').click();await lib('online-tv-55-e1').focus();await page.evaluate(()=>window.FlickTVSelectKey(true,false));await page.waitForTimeout(650);await page.evaluate(()=>window.FlickTVSelectKey(false,false));assert.equal(await drawer.count(),0);assert.equal(await lib('online-tv-55-e1').getAttribute('aria-checked'),'true');assert.equal(posts.length,postCount);await page.locator('[data-library-action="manage"]').click();
  // All Media is intentionally excluded: no accidental media-file deletion via history actions.
  await page.locator('[data-library-mode="all"]').click();const first=page.locator('.library-grid .media-card').first();await first.waitFor();if(desktop)await first.click({button:'right'});else {await first.focus();await page.evaluate(()=>window.FlickTVSelectKey(true,false));await page.evaluate(()=>window.FlickTVSelectKey(false,false));}assert.equal(await drawer.count(),0);
  await page.close();console.log('PASS continue and library actions '+name);
 }
 }finally{await browser.close();server.kill();}
})().catch(e=>{console.error(e);process.exitCode=1});

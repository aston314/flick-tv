'use strict';
// Actual product catalogue and source modal; entirely synthetic metadata.
// No torrent is downloaded or played.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),{spawn}=require('node:child_process'),path=require('node:path'),fs=require('node:fs');
const output=process.argv[2]||'/tmp/flick-quality-hint-browser';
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
  const id=(n)=>String(n).repeat(40);
  const row=(n,title,quality,seeders,sourceCapture,release)=>({hash:id(n),magnet:'magnet:?xt=urn:btih:'+id(n),title,filename:title,quality,seeders,peers:2,provider:'API Bay',sourceCapture,release,codec:'H264',size:'800 MB'});
  const movies=[
   row(1,'Synthetic.Movie.2025.1080p.WEB-DL.mkv','1080p',40,'','WEB-DL'),
   row(2,'Synthetic.Movie.2025.1080p.HDCAM.x264.mkv','1080p',30,'HDCAM',''),
   row(3,'Synthetic.Movie.2025.1080p.HDTC.x264.mkv','1080p',20,'HDTC',''),
   row(4,'Synthetic.Movie.2025.1080p.DVDSCR.x264.mkv','1080p',10,'DVDSCR',''),
   row(5,'Synthetic.Movie.2025.480p.WEB-DL.mkv','480p',5,'','WEB-DL'),
   row(6,'Synthetic.Movie.2025.1080p.ts','1080p',8,'',''),
   row(7,'Synthetic.Movie.2025.1080p.TS.x264.mkv','1080p',7,'TS',''),
   row(8,'Synthetic.Movie.2025.720p.HDTS.x264.mkv','720p',3,'HDTS','')
  ];
  await page.route('**/*',async route=>{
   const url=new URL(route.request().url());if(url.origin!==base)return route.abort();
   if(url.pathname==='/api/catalog/sources'){
    const provider=url.searchParams.get('provider')||'apibay';
    const items=provider==='apibay'?movies:[];
    return route.fulfill({json:{imdbId:'tt0000000',items,total:items.length,providers:[{name:provider==='apibay'?'API Bay':'YTS',status:'ok',count:items.length}],fixture:true}});
   }
   return route.continue();
  });
  await page.addInitScript(({desktop})=>{
   if(desktop){window.runtime={EventsOn(){}};window.go={main:{App:{}}};}
   else window.FlickTVApp={getPlatform:()=> 'android',setTextEditing(){},setSelectFocused(){},setVideoBounds(){}};
  },{desktop});
  await page.goto(base);
  await page.locator('#app').waitFor({state:'visible'});
  const select=async(selector)=>{const loc=page.locator(selector).first();await loc.waitFor({state:'visible'});if(desktop)await loc.click();else{await loc.focus();await page.evaluate(()=>window.FlickTVKey(23));}};
  await select('.catalog-grid .catalog-card:first-child');
  await select('[data-focus="catalog-find"]');
  const card=n=>page.locator('[data-focus="catalog-source-'+id(n)+'"]');
  await card(2).waitFor({state:'visible'});
  const tag=n=>card(n).locator('.source-card-tag-capture');
  assert.equal(await tag(2).innerText(),'枪版');
  assert.equal(await tag(3).innerText(),'HDTC转制');
  assert.equal(await tag(4).innerText(),'DVDSCR审片版');
  assert.equal(await tag(8).innerText(),'枪版');
  for(const n of [1,5,6,7])assert.equal(await tag(n).count(),0);
  assert.equal(await card(2).locator('.source-card-quality').innerText(),'1080p');
  assert.equal(await card(5).locator('.source-card-quality').innerText(),'480p');
  assert.equal(await card(2).locator('.source-card-seeders').innerText(),'做种 30');
  const order=await page.locator('.source-group').first().locator('[data-source]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-focus')));
  assert.deepEqual(order,[1,2,3,4,6,7].map(n=>'catalog-source-'+id(n)),'no change to grouping or seed-count order');
  const filters=await page.locator('[data-source-filter]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('data-source-filter')));
  assert.ok(!filters.some(f=>/capture|warning|hint/i.test(f)),'no filter added');
  await card(1).focus();
  await page.evaluate(()=>{window.FlickTVKey(22);if(document.activeElement.hasAttribute('data-source-download'))window.FlickTVKey(22);});
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const geometry=await card(2).evaluate(n=>{
    const rect=e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height}};
    const tag=n.querySelector('.source-card-tag-capture'),download=n.parentNode.querySelector('.source-card-download'),quality=n.querySelector('.source-card-quality');
    return {tag:rect(tag),row:rect(n.querySelector('.source-card-tags')),card:rect(n),download:download?rect(download):null,quality:rect(quality),pointer:getComputedStyle(tag).pointerEvents,tab:tag.tabIndex,focus:document.activeElement===n,tagName:tag.tagName};
  });
  assert.ok(geometry.tag.left>=geometry.card.left&&geometry.tag.right<=geometry.card.right&&geometry.tag.bottom<=geometry.card.bottom&&geometry.tag.top>=geometry.row.top-.5,JSON.stringify(geometry));
  if(geometry.download)assert.ok(geometry.tag.right<=geometry.download.left||geometry.tag.bottom<=geometry.download.top,JSON.stringify(geometry));
  assert.ok(geometry.quality.bottom<=geometry.tag.top+.5,JSON.stringify(geometry));
  assert.equal(geometry.pointer,'none');assert.equal(geometry.tab,-1);assert.equal(geometry.tagName,'SPAN');assert.equal(geometry.focus,true);
  assert.equal(await page.locator('.source-card.is-focused').count(),1,'only the actual source has focus');
  await page.screenshot({path:path.join(output,prefix+'-capture.png')});
  // Confirm a flagged resource still reaches the ordinary local file selector.
  if(!desktop&&width===960){
    await select('[data-focus="catalog-source-'+id(2)+'"]');
    await page.locator('.file-choices').waitFor({state:'visible'});
    await page.screenshot({path:path.join(output,prefix+'-capture-play-select.png')});
    await page.evaluate(()=>window.FlickTVBack());
  }
  console.log(prefix,JSON.stringify({tagSize:geometry.tag.width,normalQuality:'480p',warnings:4,order,focus:geometry.focus}));
  await page.close();
 }
 }finally{await browser.close();server.kill();}
})().catch(error=>{console.error(error);process.exitCode=1;});

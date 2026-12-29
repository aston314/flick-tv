/* Production trim menu/stylesheet, isolated synthetic player; no media requests. */
const {chromium}=require('playwright');
const path=require('node:path'),assert=require('node:assert/strict');
const ui=path.resolve(__dirname,'../ui');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH||undefined,headless:true,args:['--disable-background-networking','--no-sandbox']});
 try{
 for(const [w,h,desktop] of [[960,540,false],[1280,720,false],[1920,1080,false],[800,450,true],[1280,800,true],[1920,1080,true]]){
 const page=await browser.newPage({viewport:{width:w,height:h},deviceScaleFactor:1});
 await page.route('**/*',r=>r.abort());
 await page.setContent('<html><body><div id="stage"><div class="player-layer is-fullscreen" id="player-layer"><div class="player-panel"><div class="player-menu episode-trim-panel"></div></div></div></div></body></html>');
 await page.addStyleTag({path:path.join(ui,'app.css')}); await page.addStyleTag({path:path.join(ui,'desktop-layout.css')});
 await page.addScriptTag({path:path.join(ui,'player-model.js')});await page.addScriptTag({path:path.join(ui,'player.js')});
 await page.evaluate(({w,h,desktop})=>{
  if(desktop)document.documentElement.classList.add('desktop-host');else document.querySelector('#stage').style.transform='scale('+Math.min(w/1280,h/720)+')';
  const root=document.querySelector('#player-layer'),panel=root.querySelector('.player-menu');
  const settings={introEndSeconds:135,outroStartSeconds:1200,skipIntro:true,skipOutro:false};
  const player=Object.assign(Object.create(FlickPlayer.prototype),{menu:'episode-trim',android:!desktop,desktop,model:{duration:1304,position:300},root,
  episodeTrimSettings:()=>({...settings}),saveEpisodeTrim:(value)=>{Object.assign(settings,value);return true;},checkEpisodeTrim:()=>false,
  options:{focus(id){const n=panel.querySelector('[data-focus="'+id+'"]');if(!n||n.disabled)return false;n.focus({preventScroll:true});n.scrollIntoView({block:'nearest'});return true;}}});
  function render(focus){panel.innerHTML=player.menuHTML('跳过片头片尾',player.episodeTrimMenuBody());player.options.focus(focus||'episode-trim-intro-toggle');}
  player.showMenu=()=>render(document.activeElement.getAttribute('data-focus'));window.trimPlayer=player;render();
 },{w,h,desktop});
 assert.equal(await page.locator('.episode-trim-value').first().innerText(),'02:15');
 assert.equal(await page.locator('.episode-trim-value').last().innerText(),'20:00');
 assert.equal(await page.locator('.episode-trim-mark-content svg').count(),2);
 // Real rendered button focus follows the existing corner radius and is flush.
 const ring=await page.evaluate(()=>{const n=document.activeElement,c=getComputedStyle(n);return {shadow:c.boxShadow,border:c.borderTopColor,radius:c.borderTopLeftRadius};});
 assert.match(ring.shadow,new RegExp('^rgb\\(113, 217, 233\\) 0px 0px 0px '+(desktop?'2':'4')+'px$'));
 assert.equal(ring.border,'rgba(0, 0, 0, 0)');
 assert.notEqual(ring.radius,'0px');

 for(const direction of ['right','left']) await page.evaluate(d=>trimPlayer.moveFocus(document.activeElement,d),direction);
 assert.equal(await page.locator('.episode-trim-value').first().innerText(),'02:15');
 await page.evaluate(()=>trimPlayer.moveFocus(document.activeElement,'down'));
 assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('data-focus')),'episode-trim-outro-toggle');
 await page.evaluate(()=>trimPlayer.moveFocus(document.activeElement,'right'));
 assert.equal(await page.locator('.episode-trim-value').last().innerText(),'20:05');
 for(let i=0;i<2;i++)await page.evaluate(()=>trimPlayer.moveFocus(document.activeElement,'down'));
 const v=await page.evaluate(()=>{
  const rect=e=>e.getBoundingClientRect(),panel=rect(document.querySelector('.player-menu')),body=rect(document.querySelector('.episode-trim-scroll')),foot=rect(document.querySelector('.episode-trim-footer')),target=rect(document.activeElement);
  const overflow=Array.from(document.querySelectorAll('.episode-trim-row')).some(row=>{const title=rect(row.querySelector('.episode-trim-copy')),controls=rect(row.querySelector('.episode-trim-controls'));return title.right>controls.left+1||controls.right>rect(row).right+1;});
  return {id:document.activeElement.getAttribute('data-focus'),panelBottom:panel.bottom,footerBottom:foot.bottom,footerTop:foot.top,bodyBottom:body.bottom,bodyTop:body.top,targetBottom:target.bottom,targetTop:target.top,overflow};
 });
 assert.equal(v.id,'episode-trim-mark-outro');
 assert.ok(v.footerBottom<=v.panelBottom+.75&&v.footerTop>=v.bodyBottom-.75&&v.targetBottom<=v.bodyBottom+.75&&v.targetTop>=v.bodyTop-.75&&!v.overflow,JSON.stringify(v));
 if(w===1280&&h===720)await page.screenshot({path:'/tmp/flick-trim-menu-tv.png'});
 if(w===800&&desktop)await page.screenshot({path:'/tmp/flick-trim-menu-small-desktop.png'});
 console.log('PASS',w,h,desktop?'desktop':'TV',JSON.stringify(v));await page.close();
 }
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});

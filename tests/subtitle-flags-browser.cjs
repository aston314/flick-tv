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
 await wait('window.FlickPlayer && document.getElementById("app")&&!document.getElementById("app").hidden');
 const expected={chi:'cn',zht:'cn',eng:'gb',jpn:'jp',kor:'kr',fre:'fr',ger:'de',spa:'es',rus:'ru',ita:'it',por:'pt',pob:'br',dut:'nl',ara:'sa',tur:'tr',swe:'se',pol:'pl',vie:'vn',ell:'gr',hun:'hu',cze:'cz',rum:'ro',tha:'th',hin:'in',fin:'fi',dan:'dk',nor:'no',ind:'id',heb:'il',ukr:'ua',zh:'cn','zh-TW':'cn',en:'gb',ja:'jp',ko:'kr',fr:'fr',de:'de',es:'es'};
 await ev(`(()=>{const root=document.createElement('div');root.className='player-layer is-fullscreen';root.innerHTML='<div class="player-panel"><div class="player-surface" style="background:linear-gradient(135deg,#243d65,#151c33 50%,#111a2c)"></div><div class="player-header"><div><strong>Fixture Series</strong><span class="player-subheading">S02 · E03 · 1080p</span></div></div><div class="player-bottom"><div class="player-actions"><div class="player-status"><span>Playing</span></div><div class="player-timeline"><span>05:00</span><div class="player-seek-wrap"><div class="player-seek-track"><div class="player-seek-fill" style="width:20%"></div></div></div><span>24:43</span></div><div class="player-controls" id="fixture-playercontrols"></div></div></div><div class="player-menu"></div></div>';document.getElementById('stage').appendChild(root);const prefs={subtitleLanguages:'eng',subtitleSize:28};const p=Object.assign(Object.create(FlickPlayer.prototype),{root,android:${hostMode!=='desktop'},desktop:${hostMode==='desktop'},menu:'',menuGeneration:0,subtitleLanguageReturn:'subtitle-download',downloadLanguage:'eng',item:{title:'Fixture'},overlay:{delay:0,configure(){},update(){}},model:{position:0},translator:{target:'ja',mode:'off'},options:{escape:String,focus(id){const n=root.querySelector('[data-focus="'+id+'"]');if(!n)return false;root.querySelectorAll('.is-focused').forEach(x=>x.classList.remove('is-focused'));n.classList.add('is-focused');n.focus({preventScroll:true});n.scrollIntoView({block:'nearest'});return true;},preferences:()=>prefs},showControls(){},updateTranslationStatus(){},updateSubtitlePreferencesStatus(){}});root.querySelector('#fixture-playercontrols').innerHTML=p.button('fixture-rewind','Rewind','rewind')+p.button('fixture-play','Pause','toggle')+p.button('fixture-forward','Forward','forward')+p.button('fixture-next','Next','next')+'<span class="player-control-space"></span>'+p.button('fixture-subtitles','Subtitles','subtitles')+p.button('fixture-trim','Trim','episode-trim')+p.button('fixture-more','More','more');window.flagPlayer=p;})()`);
 const settingIds=['subtitle-setting-language','subtitle-setting-size','subtitle-setting-delay','subtitle-setting-translation','translation-language','subtitle-setting-order'];
 await ev('flagPlayer.showMenu("subtitle-settings")');
 const settings=await ev(`Array.from(document.querySelectorAll('.subtitle-setting-icon')).map(i=>{const b=i.closest('button'),r=i.getBoundingClientRect(),t=i.nextElementSibling.getBoundingClientRect(),br=b.getBoundingClientRect();return {id:b.dataset.focus,label:b.getAttribute('aria-label'),path:i.querySelector('svg g').innerHTML,decorative:i.getAttribute('aria-hidden')==='true'&&i.querySelector('svg').getAttribute('focusable')==='false',inside:r.left>=br.left&&t.right<=br.right+1&&r.right<t.left&&Math.abs(r.width-r.height)<1};})`);
 assert.deepEqual(settings.map(r=>r.id),settingIds);assert.equal(new Set(settings.map(r=>r.path)).size,6);assert.ok(settings.every(r=>r.label&&r.decorative&&r.inside),JSON.stringify(settings));
 for(let i=0;i<settingIds.length;i++){assert.equal(await ev('document.activeElement.dataset.focus'),settingIds[i]);if(i===0||i===5)await screenshot('subtitle-settings-'+i);if(i<5)await ev('flagPlayer.moveFocus(document.activeElement,"down")');}
 await ev('flagPlayer.options.focus("subtitle-setting-delay")');
 assert.equal(await ev('document.querySelector("[data-inline-subtitle-delay]").textContent'),'0.0 秒');
 await ev('flagPlayer.moveFocus(document.activeElement,"right")');
 assert.equal(await ev('flagPlayer.overlay.delay'),0.1);assert.equal(await ev('flagPlayer.prefs().subtitleDelay'),0.1);
 assert.equal(await ev('document.activeElement.dataset.focus'),'subtitle-setting-delay');
 assert.equal(await ev('document.querySelector("[data-inline-subtitle-delay]").textContent'),'+0.1 秒');
 await screenshot('subtitle-delay-inline');
 await click('[data-subtitle-delay-step="-0.1"]');
 assert.equal(await ev('flagPlayer.overlay.delay'),0);
 assert.equal(await ev('flagPlayer.menu'),'subtitle-settings');
 await ev('flagPlayer.moveFocus(document.activeElement,"left")');
 assert.equal(await ev('document.querySelector("[data-inline-subtitle-delay]").textContent'),'-0.1 秒');
 await ev('flagPlayer.moveFocus(document.activeElement,"right")');
 await click('[data-focus="subtitle-setting-delay"]');assert.equal(await ev('flagPlayer.menu'),'subtitle-delay');
 await click('[data-focus="subtitle-later"]');assert.equal(await ev('flagPlayer.overlay.delay'),0.1);
 await click('[data-focus="subtitle-earlier"]');assert.equal(await ev('flagPlayer.overlay.delay'),0);
 await ev('flagPlayer.back()');assert.equal(await ev('document.activeElement.dataset.focus'),'subtitle-setting-delay');
 // Actual first-level click and Back use the unchanged production action IDs.
 for(const [id,menu] of [[settingIds[0],'subtitle-language'],[settingIds[1],'subtitle-size'],[settingIds[2],'subtitle-delay'],[settingIds[3],'subtitle-translation'],[settingIds[4],'translation-language'],[settingIds[5],'translation-order']]){
   await click('[data-focus="'+id+'"]');assert.equal(await ev('flagPlayer.menu'),menu);assert.equal(await ev('document.querySelectorAll(".subtitle-setting-icon").length'),0);
   await ev('flagPlayer.back()');assert.equal(await ev('flagPlayer.menu'),'subtitle-settings');assert.equal(await ev('document.activeElement.dataset.focus'),id);
 }
 await ev('flagPlayer.translator.mode="bilingual";flagPlayer.showMenu("subtitle-settings")');assert.equal(await ev('document.querySelectorAll(".subtitle-setting-icon").length'),7);await ev('flagPlayer.translator.mode="off";flagPlayer.subtitleLanguageReturn="subtitle-download"');
 for(const [menu,prefix,count,selected,next] of [['subtitle-language','subtitle-language-',30,'eng','jpn'],['translation-language','translation-target-',8,'ja','ko']]){
   await ev('flagPlayer.showMenu('+JSON.stringify(menu)+')');
   await wait(`Array.from(document.querySelectorAll('.subtitle-language-flag')).length===${count} && Array.from(document.querySelectorAll('.subtitle-language-flag')).every(i=>i.complete&&i.naturalWidth>0)`);
   const rows=await ev(`Array.from(document.querySelectorAll('.player-menu .subtitle-language-flag')).map(img=>{const b=img.closest('button'),r=img.getBoundingClientRect(),t=img.nextElementSibling.getBoundingClientRect(),br=b.getBoundingClientRect();return {code:b.dataset.focus.slice(${prefix.length}),url:img.getAttribute('src'),label:b.getAttribute('aria-label'),selected:b.getAttribute('aria-pressed')==='true',check:!!b.querySelector('.selection-icon'),focusable:img.tabIndex>=0,ratio:r.width/r.height,inside:r.left>=br.left&&t.right<=br.right+1&&r.right<t.left};})`);
   assert.equal(rows.length,count);for(const row of rows){assert.equal(row.url,'/ui/assets/subtitle-flags/'+expected[row.code]+'.svg');assert.ok(row.label&&row.inside&&!row.focusable&&Math.abs(row.ratio-4/3)<.04,JSON.stringify(row));assert.equal(row.check,row.selected);}
   assert.equal(rows.filter(r=>r.selected).length,1);assert.equal(rows.find(r=>r.selected).code,selected);
   assert.equal(await ev('document.activeElement.dataset.focus'),prefix+selected);
   await screenshot(menu+'-selected');
   await ev('flagPlayer.moveFocus(document.activeElement,"down")');assert.equal(await ev('document.activeElement.dataset.focus'),prefix+next);
   assert.equal(await ev('document.querySelector("[data-focus='+prefix+selected+']").getAttribute("aria-pressed")'),'true');
   await screenshot(menu+'-focus');
   const before=await ev('document.querySelector("[data-focus='+prefix+selected+']").getAttribute("aria-pressed")');
   await ev(`(()=>{const nodes=Array.from(document.querySelectorAll('.subtitle-language-flag'));for(let i=0;i<nodes.length;i++){if(document.activeElement.dataset.focus===nodes[nodes.length-1].closest('button').dataset.focus)break;flagPlayer.moveFocus(document.activeElement,'down');}})()`);
   assert.equal(await ev('document.activeElement.dataset.focus'),prefix+rows.at(-1).code);
   assert.equal(await ev('document.querySelector("[data-focus='+prefix+selected+']").getAttribute("aria-pressed")'),before);
   await screenshot(menu+'-last');
 }
 // Verify the same production markup, state and focus logic for all actual two-state rows.
 await ev(`(()=>{const p=flagPlayer, prefs=p.prefs();prefs.smartAutoSkip=false;prefs.episodeTrims={'42':{introEndSeconds:135,outroStartSeconds:1200,skipIntro:true,skipOutro:false}};p.item={title:'Fixture Series',subtitleContext:{kind:'tv',tmdbId:42}};p.trimSeriesId='42';p.model={position:300,duration:1480,volume:70,muted:false,firstFrame:false};p.queue=[];p.audioTracks=[];p.subtitleTracks=[];p.downloadedSubtitles=[];p.repeat=false;p.passiveState='ready';p.options.currentFocus=()=>document.activeElement.dataset.focus;p.render=()=>{};p.command=(name,value)=>{if(name==='mute')p.model.muted=value;};p.closeMenu=()=>{p.menu='';p.root.querySelector('.player-menu').hidden=true;};p.showMenu('episode-trim');})()`);
 const switchState=async id=>ev(`(()=>{const button=document.querySelector('[data-focus="'+${JSON.stringify(id)}+'"]'),s=button.querySelector('.state-switch'),thumb=s.querySelector('.state-switch-thumb'),r=s.getBoundingClientRect(),t=thumb.getBoundingClientRect(),br=button.getBoundingClientRect(),on=s.classList.contains('is-on');return {on,pressed:button.getAttribute('aria-pressed'),check:!!thumb.querySelector('svg'),side: t.left+t.width/2>r.left+r.width/2,decorative:s.tabIndex<0&&s.getAttribute('aria-hidden')==='true',inside:r.left>=br.left-1&&r.right<=br.right+1&&r.top>=br.top-1&&r.bottom<=br.bottom+1};})()`);
 const expectSwitch=async(id,enabled)=>assert.deepEqual(await switchState(id),{on:enabled,pressed:String(enabled),check:enabled,side:enabled,decorative:true,inside:true});
 const trimIds=['episode-trim-smart-auto','episode-trim-intro-toggle','episode-trim-outro-toggle'];
 await expectSwitch(trimIds[0],false);await expectSwitch(trimIds[1],true);await expectSwitch(trimIds[2],false);
 await ev('flagPlayer.options.focus("episode-trim-intro-toggle")');await screenshot('trim-switches');
 await ev('flagPlayer.moveFocus(document.activeElement,"right")');assert.equal(await ev('flagPlayer.episodeTrimSettings().introEndSeconds'),140);
 assert.equal(await ev('document.activeElement.dataset.focus'),trimIds[1]);
 await ev('flagPlayer.moveFocus(document.activeElement,"left")');assert.equal(await ev('flagPlayer.episodeTrimSettings().introEndSeconds'),135);
 for(const [row,original] of [[trimIds[0],false],[trimIds[1],true],[trimIds[2],false]]){
   await ev('flagPlayer.options.focus('+JSON.stringify(row)+')');
   await click('[data-focus="'+row+'"]');await expectSwitch(row,!original);assert.equal(await ev('document.activeElement.dataset.focus'),row);
   await click('[data-focus="'+row+'"]');await expectSwitch(row,original);
 }
 // Subtitle display remains distinct from selecting/clearing a subtitle track.
 await ev('flagPlayer.overlay.visible=true;flagPlayer.showMenu("subtitles")');await expectSwitch('subtitle-toggle',true);
 await ev('flagPlayer.options.focus("subtitle-toggle")');await screenshot('subtitle-display-switch');
 await click('[data-focus="subtitle-toggle"]');assert.equal(await ev('flagPlayer.overlay.visible'),false);
 await ev('flagPlayer.showMenu("subtitles")');await expectSwitch('subtitle-toggle',false);
 await click('[data-focus="subtitle-toggle"]');assert.equal(await ev('flagPlayer.overlay.visible'),true);
 await ev('flagPlayer.showMenu("more")');await expectSwitch('menu-repeat',false);
 await click('[data-focus="menu-repeat"]');assert.equal(await ev('flagPlayer.repeat'),true);
 await ev('flagPlayer.showMenu("more")');await expectSwitch('menu-repeat',true);await screenshot('repeat-switch');
 await click('[data-focus="menu-repeat"]');assert.equal(await ev('flagPlayer.repeat'),false);
 await ev('flagPlayer.showMenu("audio")');await expectSwitch('menu-mute',false);
 await click('[data-focus="menu-mute"]');assert.equal(await ev('flagPlayer.model.muted'),true);
 await ev('flagPlayer.showMenu("audio")');await expectSwitch('menu-mute',true);await screenshot('mute-switch');
 await click('[data-focus="menu-mute"]');assert.equal(await ev('flagPlayer.model.muted'),false);
 for(const locale of ['zh-TW','en-US']){
   await ev('window.FlickI18n.set('+JSON.stringify(locale)+');flagPlayer.showMenu("episode-trim")');
   await ev('flagPlayer.options.focus("episode-trim-intro-toggle")');
   const fits=()=>ev(`Array.from(document.querySelectorAll('.episode-trim-row')).every(row=>{const c=row.querySelector('.episode-trim-copy'),o=row.querySelector('.episode-trim-controls');return c.getBoundingClientRect().right<=o.getBoundingClientRect().left+1&&c.scrollWidth<=c.clientWidth+1})`);
   assert.equal(await fits(),true,locale+' trim rows');
   await expectSwitch(trimIds[0],false);await expectSwitch(trimIds[1],true);
   await screenshot(locale+'-trim-switches');
   await ev('flagPlayer.showMenu("subtitle-settings");flagPlayer.options.focus("subtitle-setting-delay")');
   const delay=await ev(`(()=>{const c=document.querySelector('.subtitle-delay-inline .state-switch-copy'),n=document.querySelector('.subtitle-delay-inline .episode-trim-time');return {fits:c.getBoundingClientRect().right<=n.getBoundingClientRect().left+1&&c.scrollWidth<=c.clientWidth+1,note:c.textContent}})()`);
   assert.ok(delay.fits,JSON.stringify(delay));assert.ok(locale==='en-US'?delay.note.includes('later'):delay.note.includes('延後'),JSON.stringify(delay));
   await screenshot(locale+'-subtitle-delay');
 }
 await ev('window.FlickI18n.set("zh-CN")');
 assert.deepEqual(errors,[]);ws.close();console.log('Flags, six switches, inline subtitle delay, three locales and focus/layout passed',width,height,hostMode);
})().catch(e=>{console.error(e);process.exit(1);});

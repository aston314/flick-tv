const test=require('node:test'),assert=require('node:assert/strict');
global.window={FlickFocusModel:require('./focus-model'),FlickSourceModel:require('./source-model')};
require('./catalog');const Catalog=window.FlickCatalog;
test('TV requests the smaller backdrop first; wide desktop uses full size; legacy avoids poster blur',()=>{
 const markup=title=>Catalog.prototype.backdropMarkup.call({e:s=>String(s).replace(/"/g,'&quot;')},title);
 window.FlickDesktop=false;window.navigator={userAgent:'Android 11',deviceMemory:2};
 assert.match(markup({backdropUrl:'wide".jpg',backdropThumbnailUrl:'small.jpg'}),/can-soften.*aria-hidden="true".*src="small\.jpg" data-fallback="wide&quot;\.jpg"/);
 assert.equal((markup({backdropUrl:'wide.jpg',backdropThumbnailUrl:'small.jpg'}).match(/<img/g)||[]).length,1);
 assert.match(markup({backdropUrl:'https://image.tmdb.org/t/p/w1280/abc.jpg',posterUrl:'poster.jpg'}),/src="https:\/\/image\.tmdb\.org\/t\/p\/w780\/abc.jpg".*catalog-backdrop-placeholder.*src="poster.jpg"/);
 assert.match(markup({backdropThumbnailUrl:'small.jpg'}),/src="small\.jpg"/);
 assert.doesNotMatch(markup({}),/<img/);
 window.navigator={userAgent:'Android 6',deviceMemory:1};assert.doesNotMatch(markup({backdropUrl:'wide.jpg',posterUrl:'poster.jpg'}),/can-soften|placeholder/);
 window.navigator={userAgent:'Android 11',deviceMemory:1};assert.doesNotMatch(markup({backdropUrl:'wide.jpg'}),/can-soften/);
 window.FlickDesktop=true;window.innerWidth=1920;assert.match(markup({backdropUrl:'wide.jpg',backdropThumbnailUrl:'small.jpg'}),/src="wide\.jpg" data-fallback="small\.jpg"/);
 window.FlickDesktop=false;
});
test('one image request on success; fallback only once after error, fade removes temporary poster',()=>{
 let fallback='wide.jpg',timer,removed=false,changes=[];
 const main={complete:false,hidden:false,src:'small.jpg',getAttribute:()=>fallback,removeAttribute:()=>{fallback=null;}};
 const placeholder={};const backdrop={querySelector:s=>s==='.catalog-backdrop-main'?main:placeholder,classList:{add:n=>changes.push(n)},removeChild:n=>{assert.equal(n,placeholder);removed=true;}};placeholder.parentNode=backdrop;
 window.setTimeout=fn=>{timer=fn;};const c=Object.assign(Object.create(Catalog.prototype),{root:{querySelector:()=>backdrop}});
 c.bindDetailBackdrop();assert.equal(main.src,'small.jpg');main.onload();assert.equal(main.src,'small.jpg');assert.deepEqual(changes,['is-ready']);timer();assert.equal(removed,true);
 fallback='wide.jpg';changes=[];c.bindDetailBackdrop();main.onerror();assert.equal(main.src,'wide.jpg');main.onerror();assert.equal(main.hidden,true);assert.deepEqual(changes,['is-failed']);assert.equal(main.onerror,null);
});
test('lower focus dims once, return restores, scroll position can independently dim or restore, other screens do not change it',()=>{
 const top={},lower={},elsewhere={};let focused=top,dim=false,writes=0;
 const backdrop={classList:{contains:()=>dim,toggle:(name,next)=>{assert.equal(name,'is-subdued');dim=next;writes++;}}};
 const hero={offsetHeight:400},sections={contains:n=>n===lower};
 const page={contains:n=>n===top||n===lower,querySelector:s=>s==='.catalog-backdrop'?backdrop:s==='.catalog-detail-hero'?hero:s==='.catalog-detail-sections'?sections:s==='.is-focused'?focused:null};
 const root={scrollTop:0,querySelector:()=>page};
 const c=Object.assign(Object.create(Catalog.prototype),{active:true,detail:{kind:'movie'},root});
 c.refreshDetailBackdrop(top);assert.equal(dim,false);assert.equal(writes,0);
 focused=lower;c.refreshDetailBackdrop(lower);assert.equal(dim,true);c.refreshDetailBackdrop(lower);assert.equal(writes,1);
 c.refreshDetailBackdrop(elsewhere);assert.equal(dim,true);assert.equal(writes,1);
 focused=top;c.refreshDetailBackdrop(top);assert.equal(dim,false);assert.equal(writes,2);
 root.scrollTop=180;c.refreshDetailBackdrop();assert.equal(dim,true);
 root.scrollTop=0;c.refreshDetailBackdrop();assert.equal(dim,false);
 c.person={};c.refreshDetailBackdrop(lower);assert.equal(dim,false);
});

test('measured wrapping shows expand only when needed, preserves focused or expanded controls',()=>{
 const overview={clientHeight:90,scrollHeight:90};let expanded=false,focused=false;
 const button={hidden:true,getAttribute:()=>String(expanded),classList:{contains:()=>focused}};
 const c=Object.assign(Object.create(Catalog.prototype),{active:true,detail:{},root:{querySelector:s=>s==='.catalog-overview'?overview:button}});
 c.syncDetailOverview();assert.equal(button.hidden,true);
 overview.scrollHeight=130;c.syncDetailOverview();assert.equal(button.hidden,false);
 overview.scrollHeight=90;focused=true;c.syncDetailOverview();assert.equal(button.hidden,false);
 focused=false;c.syncDetailOverview();assert.equal(button.hidden,true);
 expanded=true;c.syncDetailOverview();assert.equal(button.hidden,false);
});

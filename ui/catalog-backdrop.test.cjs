const test=require('node:test'),assert=require('node:assert/strict');
global.window={FlickFocusModel:require('./focus-model'),FlickSourceModel:require('./source-model')};
require('./catalog');const Catalog=window.FlickCatalog;
test('capable TV and desktop progressively request the same TMDB image; older devices cap final resolution',()=>{
 const markup=title=>Catalog.prototype.backdropMarkup.call({e:s=>String(s).replace(/"/g,'&quot;'),imageURL:String},title);
 window.FlickDesktop=false;window.navigator={userAgent:'Android 11',deviceMemory:2};
 const title={backdropUrl:'https://image.tmdb.org/t/p/w1280/abc.jpg',backdropThumbnailUrl:'https://image.tmdb.org/t/p/w780/abc.jpg',posterUrl:'poster.jpg'};
 assert.match(markup(title),/data-src="https:\/\/image\.tmdb\.org\/t\/p\/w1280\/abc.jpg".*catalog-backdrop-preview.*src="https:\/\/image\.tmdb\.org\/t\/p\/w200\/abc.jpg"/);
 assert.doesNotMatch(markup(title),/src="poster.jpg"/);
 assert.match(markup({backdropUrl:'wide".jpg',backdropThumbnailUrl:'small.jpg'}),/src="wide&quot;\.jpg" data-fallback="small\.jpg"/);
 assert.equal((markup({backdropUrl:'wide.jpg',backdropThumbnailUrl:'small.jpg'}).match(/<img/g)||[]).length,1);
 assert.doesNotMatch(markup({}),/<img/);
 window.navigator={userAgent:'Android 6',deviceMemory:1};assert.match(markup(title),/data-src="https:\/\/image\.tmdb\.org\/t\/p\/w780\/abc.jpg".*w200/);
 assert.doesNotMatch(markup(title),/can-soften|data-fallback/);
 window.FlickDesktop=true;window.navigator={userAgent:'desktop'};window.innerWidth=1920;
 assert.match(markup(title),/data-src="https:\/\/image\.tmdb\.org\/t\/p\/w1280/);
 window.FlickDesktop=false;
});
function artHarness(){
 const attrs={'data-src':'large.jpg','data-fallback':'medium.jpg'},classes=new Set(),timers=new Map();let serial=0,connected=true,removed=false;
 const main={complete:false,naturalWidth:0,hidden:false,getAttribute:k=>attrs[k]||null,removeAttribute:k=>delete attrs[k],get src(){return attrs.src;},set src(v){attrs.src=v;}};
 const preview={complete:false,naturalWidth:0,hidden:false};
 const backdrop={querySelector:s=>s==='.catalog-backdrop-main'?main:removed?null:preview,classList:{add:n=>classes.add(n)},removeChild:n=>{assert.equal(n,preview);removed=true;preview.parentNode=null;}};preview.parentNode=backdrop;
 window.setTimeout=(fn,ms)=>{timers.set(++serial,{fn,ms});return serial;};window.clearTimeout=id=>timers.delete(id);
 const c=Object.assign(Object.create(Catalog.prototype),{root:{querySelector:()=>backdrop,contains:()=>connected}});
 const run=ms=>{for(const [id,t] of timers){if(t.ms===ms){timers.delete(id);t.fn();return true;}}return false;};
 return {c,main,preview,classes,timers,run,removed:()=>removed,detach:()=>connected=false,attach:()=>connected=true};
}
test('w200 appears before w1280, fades after decode; one fallback on failure retains small image',()=>{
 let h=artHarness();h.c.bindDetailBackdrop();assert.equal(h.main.src,undefined);
 h.preview.naturalWidth=200;h.preview.onload();assert.equal(h.main.src,'large.jpg');assert.ok(h.classes.has('is-preview-ready'));assert.equal(h.run(350),false);
 h.main.onload();assert.ok(h.classes.has('is-ready'));assert.equal(h.removed(),false);h.run(260);assert.equal(h.removed(),true);
 h=artHarness();h.c.bindDetailBackdrop();h.preview.naturalWidth=200;h.preview.onload();
 h.main.onerror();assert.equal(h.main.src,'medium.jpg');h.main.onerror();assert.equal(h.main.hidden,true);assert.ok(h.classes.has('is-failed')&&h.classes.has('is-preview-ready'));assert.equal(h.removed(),false);assert.equal(h.main.onerror,null);
});
test('sluggish thumbnail cannot block final request; leaving page prevents delayed work',()=>{
 let h=artHarness();h.c.bindDetailBackdrop();assert.equal(h.run(350),true);assert.equal(h.main.src,'large.jpg');
 h.preview.naturalWidth=200;h.preview.onload();assert.ok(h.classes.has('is-preview-ready'));h.main.onload();h.run(260);assert.equal(h.removed(),true);
 h=artHarness();h.c.bindDetailBackdrop();h.detach();h.run(350);assert.equal(h.main.src,undefined);
 h.attach();h.preview.complete=true;h.preview.naturalWidth=200;h.c.bindDetailBackdrop();assert.equal(h.main.src,'large.jpg');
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

test('stable focus prefetches only the small image; rapid focus cancels and opening reuses the exact node',()=>{
 const timers=new Map(),loaded=[];let serial=0;
 window.setTimeout=fn=>{timers.set(++serial,fn);return serial;};window.clearTimeout=id=>timers.delete(id);
 window.Image=function(){this.complete=false;this.naturalWidth=0;this.setAttribute=()=>{};this.removeAttribute=()=>{this.cancelled=true;};Object.defineProperty(this,'src',{set:v=>loaded.push(v)});};
 const card=(id,url)=>({classList:{contains:()=>true},getAttribute:k=>k==='data-tmdb-id'?String(id):url});
 const a=card(1,'a-w200'),b=card(2,'b-w200');
 const c=Object.assign(Object.create(Catalog.prototype),{active:true,root:{contains:()=>true}});
 c.prefetchBackdrop(a);c.prefetchBackdrop(b);assert.equal(timers.size,1);[...timers.values()][0]();timers.clear();
 assert.deepEqual(loaded,['b-w200']);const image=c.backdropPrefetchImage;
 assert.equal(c.takeBackdropPreview(b,1),null);assert.equal(c.takeBackdropPreview(b,2).image,image);assert.equal(image.cancelled,undefined);
 assert.equal(c.backdropPrefetchImage,null);
 c.prefetchBackdrop(a);c.cancelBackdropPrefetch();assert.equal(timers.size,0);
 c.prefetchBackdrop(a);[...timers.values()][0]();timers.clear();const abandoned=c.backdropPrefetchImage;c.prefetchBackdrop(b);assert.equal(abandoned.cancelled,true);c.cancelBackdropPrefetch();delete window.Image;
});

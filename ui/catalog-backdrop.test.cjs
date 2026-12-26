const test=require('node:test'),assert=require('node:assert/strict');
global.window={FlickFocusModel:require('./focus-model'),FlickSourceModel:require('./source-model')};
require('./catalog');const Catalog=window.FlickCatalog;
test('detail backdrop uses one escaped image, thumbnail fallback, or a gradient with no empty image',()=>{
 const markup=title=>Catalog.prototype.backdropMarkup.call({e:s=>String(s).replace(/"/g,'&quot;')},title);
 window.navigator={userAgent:'Android 11',deviceMemory:2};
 assert.match(markup({backdropUrl:'wide".jpg',backdropThumbnailUrl:'small.jpg'}),/can-soften.*aria-hidden="true".*src="wide&quot;\.jpg"/);
 assert.equal((markup({backdropUrl:'wide.jpg',backdropThumbnailUrl:'small.jpg'}).match(/<img/g)||[]).length,1);
 assert.match(markup({backdropThumbnailUrl:'small.jpg'}),/src="small\.jpg"/);
 assert.doesNotMatch(markup({}),/<img/);
 window.navigator={userAgent:'Android 6',deviceMemory:1};assert.doesNotMatch(markup({backdropUrl:'wide.jpg'}),/can-soften/);
 window.navigator={userAgent:'Android 11',deviceMemory:1};assert.doesNotMatch(markup({backdropUrl:'wide.jpg'}),/can-soften/);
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

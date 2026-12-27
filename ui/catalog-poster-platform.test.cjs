const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const ctx={window:{},console};vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname+'/catalog.js','utf8'),ctx);
const Catalog=ctx.window.FlickCatalog;
const css=fs.readFileSync(__dirname+'/app.css','utf8'),app=fs.readFileSync(__dirname+'/app.js','utf8');
test('poster titles use natural height with a two-line cap and top-aligned posters, without changing columns',()=>{
 assert.match(css,/\.catalog-card \.card-title, \.library-grid \.media-card \.card-title\s*\{[^}]*-webkit-line-clamp: 2[^}]*height: auto; max-height: 54px; line-height: 27px[^}]*white-space: normal[^}]*overflow: hidden/);
 const desktop=fs.readFileSync(__dirname+'/desktop-layout.css','utf8');assert.match(desktop,/card-title[^}]*height:auto; max-height:40px; line-height:20px/);
 assert.match(css,/\.catalog-card, \.library-grid \.media-card\s*\{[^}]*display: flex; flex-direction: column; align-items: stretch/);
 assert.match(css,/\.catalog-poster\s*\{[^}]*padding-bottom: 150%/);
 assert.match(css,/\.tv-home-rail > \.catalog-card\s*\{[^}]*166px/);
 assert.match(css,/\.catalog-grid\[data-focus-columns="6"\]\s*\{[^}]*repeat\(6/);
});
test('TV platform selector retains real buttons and nonfocusable continuation indicators; movie categories do not use the rail',()=>{
 const panel={innerHTML:'',querySelectorAll:()=>[]},c=Object.assign(Object.create(Catalog.prototype),{kind:'tv',view:{mode:'feed',provider:'home',query:''},root:{querySelector:()=>panel},options:{escape:String}});
 c.renderFilters();
 assert.match(panel.innerHTML,/catalog-provider-row[^>]*data-filter-row="provider"/);
 assert.match(panel.innerHTML,/catalog-provider-before" aria-hidden="true"/);
 assert.match(panel.innerHTML,/catalog-provider-after" aria-hidden="true"/);
 assert.equal((panel.innerHTML.match(/data-provider="/g)||[]).length,13);
 assert.match(panel.innerHTML,/data-provider="home" aria-pressed="true"/);
 assert.match(css,/\.catalog-provider-rail\s*\{[^}]*flex-wrap: nowrap; overflow-x: auto; overflow-y: hidden/);
 assert.match(app,/scrollRegions = \[[^\]]*'catalog-provider-rail'/);
 c.kind='movie';c.view={category:'trending'};c.renderFilters();assert.doesNotMatch(panel.innerHTML,/catalog-provider-rail/);
});
test('platform indicators update after scrolling, no overflow, focus first/last, and keep selected state separate',()=>{
 const classes={},rail={scrollLeft:0,scrollWidth:1400,clientWidth:1000,classList:{contains:x=>x==='catalog-provider-rail'}},row={querySelector:()=>rail,classList:{toggle:(name,on)=>classes[name]=on}};
 const c=Object.assign(Object.create(Catalog.prototype),{active:true,view:{provider:'home',hasMore:false},root:{querySelector:()=>row}});
 c.refreshProviderRail();assert.deepEqual(classes,{'has-before':false,'has-after':true});
 rail.scrollLeft=200;c.refreshProviderRail();assert.deepEqual(classes,{'has-before':true,'has-after':true});
 const first={getAttribute:()=> 'home',parentNode:rail},last={getAttribute:()=> 'bilibili',parentNode:rail};rail.firstElementChild=first;rail.lastElementChild=last;
 c.onFocus(last);assert.equal(rail.scrollLeft,400);assert.equal(c.view.providerScroll,400);assert.equal(c.view.provider,'home');assert.equal(classes['has-after'],false);
 c.onFocus(first);assert.equal(rail.scrollLeft,0);assert.equal(classes['has-before'],false);
 rail.scrollWidth=1000;c.refreshProviderRail();assert.deepEqual(classes,{'has-before':false,'has-after':false});
});
test('async count shrinking the rail keeps last focused platform fully revealed and updates indicators synchronously',()=>{
 const focused={},selected={},classes={},rail={scrollLeft:340,scrollWidth:1442,clientWidth:1000,firstElementChild:selected,lastElementChild:focused,querySelector:s=>s==='.is-focused'?focused:selected},row={querySelector:()=>rail,classList:{toggle:(name,on)=>classes[name]=on}},count={textContent:''},footer={querySelector:()=>null};
 const c=Object.assign(Object.create(Catalog.prototype),{kind:'tv',view:{items:[{}],total:12},root:{querySelector:s=>s==='.catalog-provider-row'?row:s==='.catalog-count'?count:s==='.catalog-list-footer'?footer:null}});
 c.listFooter();assert.equal(count.textContent,'1 部 / 12 部');assert.equal(rail.scrollLeft,442);assert.equal(c.view.providerScroll,442);assert.deepEqual(classes,{'has-before':true,'has-after':false});
});

test('poster focus shadow follows the real poster radius outside artwork for all card shapes',()=>{
 const ring=css.match(/\.catalog-card:focus \.catalog-poster,[\s\S]*?\{([^}]+)\}/);assert.ok(ring);
 for(const selector of ['catalog-tv-more-card:focus .catalog-tv-more-poster','library-grid .media-card:focus .poster'])assert.ok(ring[0].includes(selector));
 assert.match(ring[1],/box-shadow:\s*0 0 0 var\(--poster-focus-gap\) var\(--bg\), 0 0 0 var\(--poster-focus-extent\) var\(--cyan\)/);
 assert.doesNotMatch(ring[1],/inset|border-radius|border:/);
 assert.doesNotMatch(css,/\.catalog-card:focus \.catalog-poster:after/);
 assert.match(css,/\.catalog-poster\.image-missing:after \{ content: '✦'/);
});

test('desktop poster loading uses a stable visible placeholder, including cached and failed images',()=>{
 ctx.window.FlickDesktop=true;
 try {
  const bind=(initial)=>{
   const classes=new Set(['catalog-poster']);
   const parentNode={classList:{contains:n=>classes.has(n),add:n=>classes.add(n),remove:n=>classes.delete(n)}};
   const img=Object.assign({parentNode,hidden:false,complete:false,naturalWidth:0,currentSrc:''},initial);
   Catalog.prototype.imageFallbacks({querySelectorAll:()=>[img]});
   return {classes,img};
  };
  const pending=bind({});assert.ok(pending.classes.has('image-pending'));assert.equal(pending.img.hidden,false);
  pending.img.onload();assert.ok(!pending.classes.has('image-pending'));assert.equal(pending.img.hidden,false);
  const failed=bind({});failed.img.onerror();assert.ok(failed.classes.has('image-missing'));assert.ok(!failed.classes.has('image-pending'));assert.equal(failed.img.hidden,true);
  const cached=bind({complete:true,naturalWidth:240,currentSrc:'/fixture.jpg'});assert.ok(!cached.classes.has('image-pending'));assert.equal(cached.img.hidden,false);
  const cachedFailure=bind({complete:true,currentSrc:'/invalid.jpg'});assert.ok(cachedFailure.classes.has('image-missing'));
 } finally {ctx.window.FlickDesktop=false;}
});

test('only poster artwork scales; focus uses the same rounded shadow and reduced-motion retains ring without transform',()=>{
 assert.match(css,/--poster-focus-scale: 1\.02/);
 const ring=css.match(/\.catalog-card:focus \.catalog-poster,[\s\S]*?\{([^}]+)\}/);
 assert.match(ring[1],/transform: scale\(var\(--poster-focus-scale\)\)/);
 assert.match(css,/\.catalog-card\.focusable:focus,[^}]*transform: none/);
 assert.match(css,/@media \(prefers-reduced-motion: reduce\) \{\s*\.catalog-card \.catalog-poster,[\s\S]*?transition: none;[\s\S]*?transform: none;/);
});

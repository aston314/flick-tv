const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout,requestAnimationFrame:fn=>fn(),FlickFocusModel:require('./focus-model'),FlickSourceModel:require('./source-model')};
require('./catalog.js');
const Catalog=window.FlickCatalog;

function harness(kind='movie'){
 const requests=[],changes=[],focused=[],prefs={focus:'nav-movies',finished:0};
 const node=(id,attrs={})=>({hidden:false,disabled:false,value:'',style:{},getAttribute:k=>k==='data-focus'?id:attrs[k],classList:{contains:()=>false}});
 const input=node('catalog-query'),clear=node('catalog-search-clear'),submit=node('catalog-search'),scan=node('catalog-search-scan'),toggle=node('catalog-search-toggle'),retry=node('catalog-retry');
 const category=node('catalog-category-trending'),provider=node('catalog-provider-all');
 const filter={classList:{contains:c=>c==='catalog-filter-row'},querySelectorAll:()=>kind==='tv'?[provider]:[category]};
 category.parentNode=filter;provider.parentNode=filter;
 const form={hidden:true,classList:{contains:c=>c==='catalog-search'},querySelector:s=>s==='input'?input:s.includes('catalog-search-scan')?scan:clear,querySelectorAll:()=>[input,clear,submit,scan]};
 [input,clear,submit,scan].forEach(n=>n.parentNode=form);
 const grid={children:[],classList:{contains:c=>c==='catalog-grid'}},note={innerHTML:'',querySelector:()=>retry},footer={innerHTML:'',querySelector:()=>null};
 const byID={'catalog-query':input,'catalog-search-clear':clear,'catalog-search':submit,'catalog-search-scan':scan,'catalog-search-toggle':toggle,'catalog-retry':retry,'catalog-category-trending':category,'catalog-provider-all':provider};
 const root={innerHTML:'',scrollTop:0,scrollHeight:2000,clientHeight:600,addEventListener(){},contains:n=>n!==toggle,
  querySelector(s){if(s==='.catalog-search')return form;if(s==='.catalog-search input')return input;if(s==='.catalog-notice')return note;if(s==='.catalog-list-footer')return footer;if(s==='.source-filter-options')return null;if(s==='.catalog-grid')return grid;if(s==='.catalog-grid .focusable')return grid.children[0]||null;if(s.startsWith('.catalog-filter-row'))return kind==='tv'?provider:category;const m=s.match(/^\[data-focus="([^"]+)"\]$/);return m?byID[m[1]]:null;},
  querySelectorAll:s=>s==='.catalog-filter-row'?[filter]:[]};
 const c=new Catalog(root,{escape:String,currentFocus:()=>prefs.focus,sidebar:()=>{prefs.focus='nav-'+(kind==='tv'?'shows':'movies');},finishEditing:()=>prefs.finished++,searchChanged:(...args)=>changes.push(args),focus(id){const n=byID[id]||grid.children.find(n=>n.getAttribute('data-focus')===id);if(!n||n.hidden||n.parentNode===form&&form.hidden)return false;prefs.focus=id;focused.push(id);return true;},request(path,method,body,done){const r={path,done,abort(){this.aborted=true;}};requests.push(r);return r;}});
 Object.assign(c,{active:true,kind,view:{items:[],page:0,provider:kind==='tv'?'hbo':'all',category:kind==='tv'?'new':'trending',query:'',loaded:true,hasMore:false},renderFilters(){},listFooter(){},appendCards(items){grid.children=items.map(item=>node('catalog-'+this.kind+'-'+item.tmdbId));grid.children.forEach(n=>n.parentNode=grid);}});
 c.renderList();return {c,requests,changes,focused,prefs,root,input,clear,submit,scan,toggle,category,provider,form};
}
const result=(ids=[])=>({items:ids.map(tmdbId=>({tmdbId})),page:1,hasMore:false});
test('catalog search starts collapsed and explicit arrows skip hidden editors and clear control',()=>{
 const h=harness(),{c,form,toggle,input,clear,category,prefs}=h;
 assert.equal(form.hidden,true);assert.deepEqual(h.changes.at(-1),[true,false,'movie']);
 c.move(category,'up');assert.equal(prefs.focus,'catalog-search-toggle');c.move(toggle,'down');assert.equal(prefs.focus,'catalog-category-trending');
 c.toggleSearch();assert.equal(form.hidden,false);assert.equal(prefs.focus,'catalog-query');assert.equal(clear.hidden,true);
 c.move(input,'right');assert.equal(prefs.focus,'catalog-search');
 input.value='沙丘';input.oninput();c.options.focus('catalog-query');c.move(input,'right');assert.equal(prefs.focus,'catalog-search-clear');
 c.move(clear,'up');assert.equal(prefs.focus,'catalog-search-toggle');c.move(toggle,'left');assert.equal(prefs.focus,'nav-movies');
});
test('phone search shares submit logic and cannot submit into a different catalog',()=>{
 const {c,scan,submit,requests,prefs,input}=harness('tv');let apply;
 c.options.phoneInput=(kind,from,done)=>{assert.equal(kind,'tv');assert.equal(from,'catalog-search-scan');apply=done;};
 c.toggleSearch();c.move(submit,'right');assert.equal(prefs.focus,'catalog-search-scan');
 c.move(scan,'left');assert.equal(prefs.focus,'catalog-search');
 scan.onclick();apply(' 三体 ');assert.equal(input.value,' 三体 ');assert.equal(c.view.query,'三体');
 assert.equal(c.view.provider,'hbo');assert.equal(c.view.category,'new');assert.match(requests[0].path,/query=%E4%B8%89%E4%BD%93/);
 requests[0].done(null,result([42009]));assert.equal(prefs.focus,'catalog-tv-42009');
 scan.onclick();const stale=apply;c.unmount();c.mount('movie');const count=requests.length;stale('不得出现');
 assert.equal(requests.length,count);assert.notEqual(c.view.query,'不得出现');
});
test('submit searches without losing the original TV category, then clear restores it and keeps the editor reachable',()=>{
 const {c,input,form,requests,prefs,clear}=harness('tv');c.toggleSearch();input.value='  三位一体  ';input.oninput();
 form.onsubmit({preventDefault(){}});assert.equal(c.view.query,'三位一体');assert.equal(c.view.provider,'hbo');assert.equal(c.view.category,'new');assert.match(requests[0].path,/query=%E4%B8%89%E4%BD%8D%E4%B8%80%E4%BD%93/);assert.equal(prefs.focus,'catalog-search');assert.ok(prefs.finished);
 requests[0].done(null,result([294607]));assert.equal(prefs.focus,'catalog-tv-294607');
 clear.onclick();assert.equal(prefs.focus,'catalog-query');assert.equal(form.hidden,false);assert.equal(c.view.query,'');assert.equal(c.view.provider,'hbo');assert.match(requests[1].path,/category=new&query=&page=1&provider=hbo$/);
});
test('Back collapses search, cancels a pending search and cannot refocus a hidden field on a late response',()=>{
 const {c,input,form,requests,prefs,toggle}=harness();c.toggleSearch();input.value='星际';input.oninput();form.onsubmit({preventDefault(){}});
 const stale=requests[0];assert.equal(c.back(),true);assert.equal(form.hidden,true);assert.equal(prefs.focus,'catalog-search-toggle');assert.equal(stale.aborted,true);
 stale.done(null,result([157336]));assert.equal(prefs.focus,'catalog-search-toggle');assert.equal(c.view.items.length,0);
 requests[1].done(null,result([42]));assert.equal(prefs.focus,'catalog-search-toggle');assert.equal(c.view.items[0].tmdbId,42);
 c.move(toggle,'down');assert.equal(prefs.focus,'catalog-category-trending');assert.equal(c.back(),false);
});
test('empty results and errors retain reachable controls, while a late search never steals focus from navigation',()=>{
 const {c,input,form,requests,prefs}=harness();c.toggleSearch();input.value='没有结果';input.oninput();form.onsubmit({preventDefault(){}});
 requests[0].done(null,result());assert.equal(prefs.focus,'catalog-query');
 form.onsubmit({preventDefault(){}});requests[1].done(new Error('offline'));assert.equal(prefs.focus,'catalog-retry');
 form.onsubmit({preventDefault(){}});prefs.focus='nav-movies';requests[2].done(null,result([157336]));assert.equal(prefs.focus,'nav-movies');
});
test('movie/TV search and detail return retain independent drafts and expansion without extra search requests',()=>{
 const {c,input,form,prefs,root}=harness();c.toggleSearch();input.value='星际';input.oninput();c.view.query='星际';c.view.items=[{tmdbId:157336}];prefs.focus='catalog-movie-157336';c.states.movie=c.view;
 c.unmount();c.mount('tv');assert.equal(form.hidden,true);assert.equal(c.view.query,'');
 c.unmount();c.mount('movie');assert.equal(form.hidden,false);assert.equal(c.view.searchDraft,'星际');
 c.detail={tmdbId:157336};root.scrollTop=80;assert.equal(c.back(),true);assert.equal(form.hidden,false);assert.equal(c.view.query,'星际');assert.equal(prefs.focus,'catalog-movie-157336');
});

test('desktop catalog search omits phone entry and ignores attempts to open QR input',()=>{
 window.FlickDesktop=true;
 try {
  const h=harness('movie');assert.doesNotMatch(h.root.innerHTML,/扫码搜索|catalog-search-scan/);
  h.c.options.phoneInput=()=>assert.fail('desktop must never open a phone session');
  h.c.toggleSearch();h.c.scanSearch();h.input.value='合成查询';h.form.onsubmit({preventDefault(){}});
  assert.match(h.requests[0].path,/query=/);assert.equal(h.c.view.query,'合成查询');
 } finally {delete window.FlickDesktop;}
});

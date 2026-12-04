const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout,requestAnimationFrame:fn=>fn(),FlickFocusModel:require('./focus-model'),FlickSourceModel:require('./source-model')};
require('./catalog.js');const Catalog=window.FlickCatalog;
function harness(title){
 const body={innerHTML:''},focused=[];const c=Object.create(Catalog.prototype);
 Object.assign(c,{detail:title,root:{querySelector:s=>s==='.catalog-detail-body'?body:null,querySelectorAll:()=>[]},options:{focus:id=>focused.push(id)},imageFallbacks(){}});c.e=x=>String(x);return {c,body,focused};
}
test('future dates and known unreleased statuses hide movie playback without blocking released movies or series',()=>{
 const today=new Date(2026,11,4);
 assert.equal(Catalog.isMovieUpcoming({kind:'movie',date:'2026-12-05',status:'Released'},today),true);
 assert.equal(Catalog.isMovieUpcoming({kind:'movie',date:'2026-12-04',status:'Released'},today),false);
 assert.equal(Catalog.isMovieUpcoming({kind:'movie',date:'2026-11-01',status:'Post Production'},today),true);
 assert.equal(Catalog.isMovieUpcoming({kind:'movie',status:'Planned'},today),true);
 assert.equal(Catalog.isMovieUpcoming({kind:'movie',date:'bad',status:'Released'},today),false);
 assert.equal(Catalog.isMovieUpcoming({kind:'tv',date:'2030-01-01',status:'In Production'},today),false);
});
test('unreleased detail shows a readable focus target and makes no online or torrent search',()=>{
 const {c,body,focused}=harness({kind:'movie',title:'未上映',date:'2099-03-02',genres:[],status:'Planned'});
 c.renderDetail();assert.match(body.innerHTML,/尚未上映/);assert.match(body.innerHTML,/2099 年 3 月 2 日/);
 assert.doesNotMatch(body.innerHTML,/data-focus="catalog-(online|find)"/);assert.equal(focused.at(-1),'catalog-release-notice');
 c.options.request=()=>{throw Error('must not search upcoming movie')};c.cancelOnline=()=>{throw Error('must return before resolving')};
 c.findSources();c.playOnline({kind:'movie',tmdbId:1});
});
test('planned movies without a date say date pending and released movies keep both actions',()=>{
 let h=harness({kind:'movie',title:'待定',status:'In Production'});h.c.renderDetail();assert.match(h.body.innerHTML,/上映日期待定/);
 h=harness({kind:'movie',title:'已上映',date:'2000-01-01',status:'Released'});h.c.renderDetail();
 assert.match(h.body.innerHTML,/data-focus="catalog-online"/);assert.match(h.body.innerHTML,/data-focus="catalog-find"/);assert.doesNotMatch(h.body.innerHTML,/尚未上映/);
});
test('unreleased notice connects Down to cast and Up back from cast without hidden play buttons',()=>{
 const notice={getAttribute:()=> 'catalog-release-notice'},actor={getAttribute:()=> 'catalog-cast-0'};
 const row={classList:{contains:c=>c==='catalog-cast-row'},children:[actor]};actor.parentNode=row;
 const focused=[],c=Object.create(Catalog.prototype);
 Object.assign(c,{active:true,detail:{kind:'movie'},detailActionFocus:'catalog-release-notice',options:{focus:id=>focused.push(id)},root:{contains:()=>true,querySelector:s=>s==='[data-focus="catalog-release-notice"]'?notice:s==='.catalog-cast-row .focusable'?actor:null,querySelectorAll:()=>[]}});
 c.move(notice,'down');assert.equal(focused.at(-1),'catalog-cast-0');c.move(actor,'up');assert.equal(focused.at(-1),'catalog-release-notice');
});

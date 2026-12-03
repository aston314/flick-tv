const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout,requestAnimationFrame:fn=>fn(),FlickFocusModel:require('./focus-model'),FlickSourceModel:require('./source-model')};
require('./catalog.js');require('./catalog-recommendations.js');require('./catalog-collection.js');
const Catalog=window.FlickCatalog;
function harness(){
 const requests=[],prefs={focus:'catalog-cast-0'},focused=[];
 const node=id=>({getAttribute:key=>key==='data-focus'?id:null});
 const actor=node('catalog-cast-0'),action=node('catalog-online'),recommendation=node('recommended-movie-1');
 const actors={classList:{contains:c=>c==='catalog-cast-row'},children:[actor]},row={children:[]},recs={children:[recommendation]};actor.parentNode=actors;recommendation.parentNode=recs;
 const c=new Catalog({addEventListener(){},contains:()=>true,querySelector(s){if(s==='.collection-row')return row;if(s==='.recommendation-row')return recs;if(s==='.collection-row .focusable')return row.children[0]||null;if(s==='.recommendation-row .focusable')return recommendation;if(s==='.catalog-cast-row .focusable')return actors.children[0]||null;const all=[...actors.children,action,recommendation,...row.children],m=s.match(/^\[data-focus="([^"]+)"\]$/);return m?all.find(n=>n.getAttribute('data-focus')===m[1])||null:null;},querySelectorAll:()=>[]},{escape:String,currentFocus:()=>prefs.focus,focus(id){prefs.focus=id;focused.push(id);return true;},request(path,m,b,done){const r={path,done,abort(){this.aborted=true;}};requests.push(r);return r;}});
 Object.assign(c,{active:true,generation:1,detail:{kind:'movie',tmdbId:603,collection:{id:2344,name:'黑客帝国（系列）'}},detailActionFocus:'catalog-online',paintCollection(){},appendCollection(items){row.children=items.map(item=>node('collection-movie-'+item.tmdbId));row.children.forEach(n=>n.parentNode=row);}});
 return {c,requests,prefs,focused,row,actor,action,recommendation,actors};
}
const item=(tmdbId,kind='movie')=>({tmdbId,kind,title:'影片'+tmdbId});
test('collection excludes the current film and duplicate/non-movie parts without a second in-flight request',()=>{
 const {c,requests}=harness();c.loadCollection(false);c.loadCollection(false);assert.equal(requests.length,1);assert.equal(requests[0].path,'/api/catalog/collection/2344');
 requests[0].done(null,{items:[item(603),item(604),item(604),item(605),item(999,'tv')]});assert.deepEqual(c.collection.items.map(n=>n.tmdbId),[604,605]);c.loadCollection(false);assert.equal(requests.length,1);
});
test('late collection responses cannot replace another film and missing/TV collections make no request',()=>{
 const {c,requests}=harness();c.loadCollection();const state=c.collection;c.cancel();c.detail={kind:'movie',tmdbId:10};requests[0].done(null,{items:[item(604)]});assert.deepEqual(state.items,[]);assert.equal(requests[0].aborted,true);c.loadCollection();assert.equal(requests.length,1);c.detail={kind:'tv',tmdbId:603,collection:{id:2344}};c.loadCollection();assert.equal(requests.length,1);
});
test('actors, collection and recommendations form one graph and preserve the selected collection entry',()=>{
 const {c,requests,row,actor,action,recommendation,prefs,actors,focused}=harness();c.loadCollection();requests[0].done(null,{items:[item(604),item(605)]});
 c.move(actor,'down');assert.equal(prefs.focus,'collection-movie-604');c.move(row.children[0],'right');assert.equal(prefs.focus,'collection-movie-605');
 c.move(row.children[1],'down');assert.equal(prefs.focus,'recommended-movie-1');c.move(recommendation,'up');assert.equal(prefs.focus,'collection-movie-605');c.move(row.children[1],'up');assert.equal(prefs.focus,'catalog-cast-0');
 let count=focused.length;c.move(row.children[0],'left');c.move(row.children[1],'right');assert.equal(focused.length,count);
 actors.children=[];c.move(action,'down');assert.equal(prefs.focus,'collection-movie-605');c.move(row.children[1],'up');assert.equal(prefs.focus,'catalog-online');
});
test('collection failures retry explicitly and late retry success preserves user focus',()=>{
 const {c,requests,prefs}=harness();c.loadCollection();requests[0].done(new Error('offline'));c.loadCollection();assert.equal(requests.length,1);
 prefs.focus='collection-retry';c.loadCollection(true);prefs.focus='catalog-online';const before=prefs.focus;requests[1].done(null,{items:[item(604)]});assert.equal(prefs.focus,before);assert.equal(c.collection.loaded,true);
});
test('incomplete collection replies stay retryable rather than crashing the whole detail',()=>{
 const {c,requests}=harness();c.loadCollection();requests[0].done(null,null);assert.ok(c.collection.error);assert.equal(c.collection.loaded,false);
});
test('collection card notes remain escaped and do not replace movie title/year',()=>{
 const {c}=harness();const markup=c.cardMarkup({kind:'movie',tmdbId:1,title:'续集',year:'2027'},'collection-movie-1','','尚未上映');assert.match(markup,/续集/);assert.match(markup,/2027/);assert.match(markup,/catalog-card-note/);assert.match(markup,/尚未上映/);
});

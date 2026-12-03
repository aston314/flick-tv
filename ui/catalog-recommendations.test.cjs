const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout,requestAnimationFrame:fn=>fn(),FlickFocusModel:require('./focus-model'),FlickSourceModel:require('./source-model')};
require('./catalog.js');require('./catalog-recommendations.js');const Catalog=window.FlickCatalog;
function harness(){
 const requests=[],focused=[],prefs={focus:'catalog-cast-0'},row={children:[]};
 const c=new Catalog({addEventListener(){},querySelector:s=>s==='.recommendation-row'?row:null},{escape:String,currentFocus:()=>prefs.focus,focus(id){prefs.focus=id;focused.push(id);return true;},request(path,m,b,done){var r={path,done,abort(){this.aborted=true;}};requests.push(r);return r;}});
 Object.assign(c,{active:true,generation:1,detail:{kind:'movie',tmdbId:1},paintRecommendations(){},appendRecommendations(items,append){var nodes=items.map(t=>({parentNode:row,getAttribute:()=>`recommended-${t.kind}-${t.tmdbId}`}));row.children=append?row.children.concat(nodes):nodes;}});
 return {c,requests,focused,prefs,row};
}
const item=(tmdbId,kind='movie')=>({tmdbId,kind,title:'推荐'+tmdbId});
test('recommendations deduplicate pages and reject self and wrong media kinds',()=>{
 const {c,requests}=harness();c.loadRecommendations(false);c.loadRecommendations(false);assert.equal(requests.length,1);
 requests[0].done(null,{items:[item(1),item(2),item(2),item(3,'tv')],page:1,hasMore:true});
 assert.deepEqual(c.recommendations.items.map(t=>t.tmdbId),[2]);c.loadRecommendations(true);
 assert.match(requests[1].path,/movie\/1\/recommendations\?page=2$/);requests[1].done(null,{items:[item(2),item(4)],page:2,hasMore:false});
 assert.deepEqual(c.recommendations.items.map(t=>t.tmdbId),[2,4]);
});
test('recommendation requests cannot populate another detail after navigation',()=>{
 const {c,requests}=harness();c.loadRecommendations(false);c.cancel();c.detail={kind:'tv',tmdbId:1};
 requests[0].done(null,{items:[item(2)],page:1,hasMore:false});assert.deepEqual(c.recommendations.items,[]);assert.equal(requests[0].aborted,true);
});
test('recommendation row connects Up to the remembered cast and keeps Left/Down bounded',()=>{
 const {c,requests,row,focused}=harness();c.loadRecommendations(false);requests[0].done(null,{items:[item(2),item(3)],page:1,hasMore:false});
 const cast={getAttribute:()=> 'catalog-cast-4'};c.moveRecommendation(row.children[0],'right',cast);assert.equal(focused.at(-1),'recommended-movie-3');
 c.moveRecommendation(row.children[1],'up',cast);assert.equal(focused.at(-1),'catalog-cast-4');
 const count=focused.length;c.moveRecommendation(row.children[0],'left',cast);c.moveRecommendation(row.children[1],'down',cast);assert.equal(focused.length,count);
});
test('Right at the last recommendation waits for the next page without stealing later focus',()=>{
 const {c,requests,row,prefs,focused}=harness();c.loadRecommendations(false);requests[0].done(null,{items:[item(2)],page:1,hasMore:true});
 prefs.focus='recommended-movie-2';c.moveRecommendation(row.children[0],'right',null);
 requests[1].done(null,{items:[item(3)],page:2,hasMore:true});assert.equal(focused.at(-1),'recommended-movie-3');
 c.moveRecommendation(row.children[1],'right',null);prefs.focus='catalog-back';const count=focused.length;
 requests[2].done(null,{items:[item(4)],page:3,hasMore:false});assert.equal(focused.length,count);
});
test('a failed recommendation page preserves its row and retries only on request',()=>{
 const {c,requests}=harness();c.loadRecommendations(false);requests[0].done(null,{items:[item(2)],page:1,hasMore:true});
 c.loadRecommendations(true);requests[1].done(new Error('offline'));c.loadRecommendations(true);assert.equal(requests.length,2);assert.equal(c.recommendations.items.length,1);
 c.loadRecommendations(true,true);assert.match(requests[2].path,/page=2$/);
});

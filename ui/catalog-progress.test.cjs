const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout,requestAnimationFrame:fn=>fn()};require('./catalog.js');require('./catalog-progress.js');
const Catalog=window.FlickCatalog;
function harness(){
 const requests=[],nodes=[1,2,3].map(i=>({getAttribute:k=>k==='data-episode'?String(i):null,track:{hidden:true},fill:{style:{}},label:{hidden:true,textContent:''},querySelector(s){return s==='[data-episode-progress-track]'?this.track:s==='[data-episode-progress-fill]'?this.fill:this.label;}}));
 const c=new Catalog({addEventListener(){},querySelector:()=>({getAttribute:()=> '1'}),querySelectorAll:()=>nodes},{request(path,m,b,done){requests.push({path,done});return {};}});
 Object.assign(c,{active:true,detail:{kind:'tv',tmdbId:294607,imdbId:'tt37433759'},seasonGeneration:1});return {c,requests,nodes};
}
test('episode cards share persisted progress, completed labels and remove obsolete markers without replacing nodes',()=>{
 const {c,requests,nodes}=harness();c.refreshEpisodeProgress();assert.match(requests[0].path,/tv\/294607\/progress\?season=1&imdbId=tt37433759/);
 requests[0].done(null,{episodes:{1:{position:600,duration:1200,progress:.5},2:{position:1100,duration:1200,progress:.91,completed:true}}});
 assert.equal(nodes[0].fill.style.width,'50%');assert.match(nodes[0].label.textContent,/50%/);assert.equal(nodes[1].label.textContent,'已看完');assert.equal(nodes[1].fill.style.width,'100%');assert.equal(nodes[2].track.hidden,true);
 c.refreshEpisodeProgress();requests[1].done(null,{episodes:{}});assert.equal(nodes[0].track.hidden,true);assert.equal(nodes[1].label.hidden,true);
});
test('switching season or detail rejects stale progress responses',()=>{
 const {c,requests,nodes}=harness();c.refreshEpisodeProgress();c.seasonGeneration++;
 requests[0].done(null,{episodes:{1:{position:10,progress:.5}}});assert.equal(nodes[0].track.hidden,true);
 c.refreshEpisodeProgress();c.detail={kind:'movie',tmdbId:1};requests[1].done(null,{episodes:{1:{position:10,progress:.5}}});assert.equal(nodes[0].track.hidden,true);
});
test('Android detail return control never receives Up focus; browser and desktop retain it',()=>{
 const {c}=harness(),focused=[];c.options.focus=id=>focused.push(id);
 window.FlickTVApp={getPlatform:()=> 'android'};c.focusDetailBack();assert.deepEqual(focused,[]);
 window.FlickTVApp={getPlatform:()=> 'desktop'};c.focusDetailBack();assert.deepEqual(focused,['catalog-back']);
 delete window.FlickTVApp;c.focusDetailBack();assert.deepEqual(focused,['catalog-back','catalog-back']);
});

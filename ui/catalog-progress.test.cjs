const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout,requestAnimationFrame:fn=>fn()};require('./catalog.js');require('./catalog-progress.js');
const Catalog=window.FlickCatalog;
function harness(){
 const requests=[],nodes=[1,2,3].map(i=>{const attrs={'data-episode':String(i)},classes={};return {getAttribute:k=>attrs[k]||null,setAttribute:(k,v)=>{attrs[k]=v;},classList:{toggle:(k,on)=>{classes[k]=on;}},classes,track:{hidden:true},fill:{style:{}},label:{hidden:true,textContent:''},querySelector(s){return s==='[data-episode-progress-track]'?this.track:s==='[data-episode-progress-fill]'?this.fill:this.label;}};});
 const c=new Catalog({addEventListener(){},querySelector:()=>({getAttribute:()=> '1'}),querySelectorAll:()=>nodes},{request(path,m,b,done){requests.push({path,done});return {};}});
 Object.assign(c,{active:true,detail:{kind:'tv',tmdbId:294607,imdbId:'tt37433759'},seasonGeneration:1});return {c,requests,nodes};
}
test('episode cards share persisted progress, completed labels and remove obsolete markers without replacing nodes',()=>{
 const {c,requests,nodes}=harness();c.refreshEpisodeProgress();assert.match(requests[0].path,/tv\/294607\/progress\?season=1&imdbId=tt37433759/);
 requests[0].done(null,{episodes:{1:{position:600,duration:1200,progress:.5},2:{position:1100,duration:1200,progress:.91,completed:true}}});
 assert.equal(nodes[0].fill.style.width,'50%');assert.match(nodes[0].label.textContent,/50%/);assert.equal(nodes[0].classes['has-watch-progress'],true);assert.equal(nodes[0].getAttribute('aria-label'),'第 1 集，已观看 50% · 10 分钟');assert.equal(nodes[1].label.textContent,'已看完');assert.equal(nodes[1].fill.style.width,'100%');assert.equal(nodes[1].classes['is-completed'],true);assert.equal(nodes[2].track.hidden,true);
 c.refreshEpisodeProgress();requests[1].done(null,{episodes:{}});assert.equal(nodes[0].track.hidden,true);assert.equal(nodes[0].getAttribute('aria-label'),'第 1 集');assert.equal(nodes[1].label.hidden,true);assert.equal(nodes[1].classes['has-watch-progress'],false);
});
test('switching season or detail rejects stale progress responses',()=>{
 const {c,requests,nodes}=harness();c.refreshEpisodeProgress();c.seasonGeneration++;
 requests[0].done(null,{episodes:{1:{position:10,progress:.5}}});assert.equal(nodes[0].track.hidden,true);
 c.refreshEpisodeProgress();c.detail={kind:'movie',tmdbId:1};requests[1].done(null,{episodes:{1:{position:10,progress:.5}}});assert.equal(nodes[0].track.hidden,true);
});
test('the series action becomes a direct resume target with the right season and episode',()=>{
 const label={textContent:'选择剧集'},button={setAttribute(k,v){this[k]=v;},querySelector:()=>label};
 const requests=[],detail={kind:'tv',tmdbId:1396,imdbId:'tt0903747',seasons:[{season_number:1},{season_number:2},{season_number:3}]};
 const c=Object.assign(Object.create(Catalog.prototype),{active:true,detail,generation:7,root:{querySelector:()=>button},pending:[],options:{request(path,method,body,done){requests.push({path,done});return{};}}});
 c.refreshEpisodeResume();assert.equal(requests[0].path,'/api/catalog/tv/1396/progress?imdbId=tt0903747');
 requests[0].done(null,{latest:{season:3,episode:2,position:600,duration:1200,progress:.5,updatedAt:123}});
 assert.equal(label.textContent,'继续观看 · 第 3 季第 2 集');assert.equal(button['aria-label'],label.textContent);
 assert.deepEqual(c.episodeResume,{season:3,episode:2,position:600,duration:1200,progress:.5,completed:false,updatedAt:123});
});
test('completed resume target is labeled as replay and a same-season click opens that episode',()=>{
 const season={getAttribute:()=> '1'},focuses=[],clicked=[];
 const episode={getAttribute:key=>key==='data-episode'?'6':key==='data-focus'?'catalog-episode-6':null,click(){clicked.push(true);}};
 const c=Object.assign(Object.create(Catalog.prototype),{detail:{kind:'tv',seasons:[{season_number:1}]},episodeResume:{season:1,episode:6,completed:true},root:{querySelector:()=>season,querySelectorAll:()=>[episode]},options:{focus:id=>focuses.push(id)}});
 assert.equal(c.episodeResumeLabel(),'重新观看 · 第 6 集');c.openEpisodeTarget(c.episodeResume,true);
 assert.deepEqual(focuses,['catalog-episode-6']);assert.deepEqual(clicked,[true]);
});
test('a cross-season resume loads the target season and activates its episode after loading',()=>{
 const season={getAttribute:()=> '1'},focuses=[],clicked=[];
 const episode={getAttribute:key=>key==='data-episode'?'4':key==='data-focus'?'catalog-episode-4':null,click(){clicked.push(true);}};
 const c=Object.assign(Object.create(Catalog.prototype),{detail:{kind:'tv'},pendingEpisodeOpen:null,root:{querySelector:()=>season,querySelectorAll:selector=>selector==='[data-season]'?[{getAttribute:()=> '3'}]:[episode]},options:{focus:id=>focuses.push(id)},loadSeason(number,target){this.loaded=number;this.pendingEpisodeOpen=target;}});
 c.openEpisodeTarget({season:3,episode:4},true);assert.equal(c.loaded,3);assert.deepEqual(c.pendingEpisodeOpen,{season:3,episode:4,play:true});
 c.finishPendingEpisodeOpen(3);assert.equal(c.pendingEpisodeOpen,null);assert.deepEqual(focuses,['catalog-episode-4']);assert.deepEqual(clicked,[true]);
});
test('Android detail return control never receives Up focus; browser and desktop retain it',()=>{
 const {c}=harness(),focused=[];c.options.focus=id=>focused.push(id);
 window.FlickTVApp={getPlatform:()=> 'android'};c.focusDetailBack();assert.deepEqual(focused,[]);
 window.FlickTVApp={getPlatform:()=> 'desktop'};c.focusDetailBack();assert.deepEqual(focused,['catalog-back']);
 delete window.FlickTVApp;c.focusDetailBack();assert.deepEqual(focused,['catalog-back','catalog-back']);
});

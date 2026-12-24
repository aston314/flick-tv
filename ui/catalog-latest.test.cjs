const test=require('node:test'),assert=require('node:assert/strict');
global.window={};require('./catalog.js');const Catalog=window.FlickCatalog;
function localToday(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}
function harness(episodes){
 const focused=[],toasts=[],nodes=episodes.map(([number,date,disabled])=>({
  getAttribute:key=>({'data-episode':String(number),'data-focus':'catalog-episode-'+number,'data-air-date':date,'aria-disabled':disabled?'true':null})[key]||null,
  click(){throw Error('locating an episode must never start playback');}
 }));
 const c=Object.assign(Object.create(Catalog.prototype),{
  detail:{kind:'tv'},episodeListMode:'cards',seasonLoading:false,
  root:{querySelector:()=>null,querySelectorAll:selector=>selector==='.catalog-episode-grid [data-episode]'?nodes:[]},
  options:{focus:id=>focused.push(id),toast:message=>toasts.push(message),request(){throw Error('locating an episode must not request data');}}
 });
 return {c,focused,toasts};
}
test('latest episode uses the highest aired number in the current list, in either view, without playing',()=>{
 for(const mode of ['cards','compact']){
  const {c,focused,toasts}=harness([[120,localToday()],[5,'2000-01-01'],[121,'2999-01-01'],[122,''],[123,'bad'],[124,'2000-02-30'],[125,'2000-01-01',true]]);
  c.episodeListMode=mode;c.episodePlaybackMode='torrent';c.selectedEpisode={season:1,episode:5};
  c.focusLatestEpisode();
  assert.deepEqual(focused,['catalog-episode-120']);assert.equal(c.lastEpisodeFocus,'catalog-episode-120');
  assert.equal(c.episodeListMode,mode);assert.equal(c.episodePlaybackMode,'torrent');assert.deepEqual(c.selectedEpisode,{season:1,episode:5});assert.deepEqual(toasts,[]);
 }
});
test('latest episode reports empty or unconfirmed schedules without moving focus',()=>{
 for(const episodes of [[],[[1,'2999-01-01'],[2,''],[3,'2026-02-30']]]){
  const {c,focused,toasts}=harness(episodes);c.focusLatestEpisode();
  assert.deepEqual(focused,[]);assert.deepEqual(toasts,['本季暂无已播出的集数']);
 }
});
test('loading and failed season lists retain focus and never use stale episode data',()=>{
 const {c,focused,toasts}=harness([[120,'2000-01-01']]);
 c.seasonLoading=true;c.focusLatestEpisode();assert.deepEqual(toasts,['选集正在加载，请稍后再试']);
 c.seasonLoading=false;c.root.querySelector=()=>({});c.focusLatestEpisode();
 assert.deepEqual(toasts,['选集正在加载，请稍后再试','请先重新加载选集']);assert.deepEqual(focused,[]);
});

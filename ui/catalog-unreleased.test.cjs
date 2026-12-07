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

test('non-English movie details keep both online playback and torrent search actions',()=>{
 const {c,body,focused}=harness({kind:'movie',title:'千与千寻',torrentSearchAllowed:false,status:'Released'});c.renderDetail();
 assert.match(body.innerHTML,/data-focus="catalog-online"/);assert.match(body.innerHTML,/data-focus="catalog-find"/);assert.equal(focused.at(-1),'catalog-online');
});
test('TV episode list labels the selected source and only English catalogs offer both modes',()=>{
 let h=harness({kind:'tv',title:'英语剧',tmdbId:1396,torrentSearchAllowed:true,seasons:[{season_number:1,name:'第一季'}]});
 h.c.loadSeason=()=>{};h.c.renderDetail();
 assert.match(h.body.innerHTML,/data-focus="catalog-watch"[^>]*>.*?选择剧集/);
 assert.match(h.body.innerHTML,/data-episode-resume-label/);
 assert.match(h.body.innerHTML,/data-episode-playback-mode="online" aria-pressed="false"/);
 assert.match(h.body.innerHTML,/data-episode-playback-mode="torrent" aria-pressed="true"/);
 assert.match(h.body.innerHTML,/在线视频/);assert.match(h.body.innerHTML,/种子资源/);
 assert.doesNotMatch(h.body.innerHTML,/播放来源/);
 assert.ok(h.body.innerHTML.indexOf('catalog-episode-source-modes') < h.body.innerHTML.indexOf('<h3>选集</h3>'),'playback mode appears above the episode heading');
 const modes=[{attrs:{'data-episode-playback-mode':'online','aria-pressed':'false'},getAttribute(k){return this.attrs[k]||null;},setAttribute(k,v){this.attrs[k]=v;}},{attrs:{'data-episode-playback-mode':'torrent','aria-pressed':'true'},getAttribute(k){return this.attrs[k]||null;},setAttribute(k,v){this.attrs[k]=v;}}];
 h.c.root.querySelectorAll=selector=>selector==='[data-episode-playback-mode]'?modes:[];
 h.c.setEpisodePlaybackMode('online');assert.equal(modes[0].attrs['aria-pressed'],'true');assert.equal(modes[1].attrs['aria-pressed'],'false');
 const saved={episodePlaybackMode:'torrent'},persisted=[];h.c.options.preferences=()=>saved;h.c.options.persistPreferences=()=>persisted.push(saved.episodePlaybackMode);h.c.setEpisodePlaybackMode('online');
 assert.equal(saved.episodePlaybackMode,'online');assert.deepEqual(persisted,['online']);
 h=harness({kind:'tv',title:'下次打开的英语剧',tmdbId:1396,torrentSearchAllowed:true,seasons:[{season_number:1,name:'第一季'}]});
 h.c.options.preferences=()=>saved;h.c.loadSeason=()=>{};h.c.renderDetail();assert.match(h.body.innerHTML,/data-episode-playback-mode="online" aria-pressed="true"/);
 h=harness({kind:'tv',title:'非英语剧',tmdbId:93405,torrentSearchAllowed:false,seasons:[{season_number:1,name:'第一季'}]});h.c.loadSeason=()=>{};h.c.renderDetail();
 assert.match(h.body.innerHTML,/catalog-episode-source-fixed">在线视频/);
 assert.doesNotMatch(h.body.innerHTML,/播放来源/);
 assert.doesNotMatch(h.body.innerHTML,/data-episode-playback-mode="torrent"/);
 assert.doesNotMatch(h.body.innerHTML,/catalog-episode-source-fixed">在线视频 · 国内视频源/);
});
test('non-English movie torrent action starts the normal movie source search',()=>{
 const sources={innerHTML:''},close={onclick:null},online={onclick:null},started=[];
 const c=Object.assign(Object.create(Catalog.prototype),{detail:{kind:'movie',title:'千与千寻',tmdbId:129,torrentSearchAllowed:false},active:true,generation:1,sourceGeneration:0,sourceOpen:false,sourceLayer:{hidden:true,innerHTML:'',querySelector(s){return s==='[data-focus="catalog-source-close"]'?close:s==='[data-focus="catalog-source-online"]'?online:s==='.catalog-sources'?sources:null;}},options:{currentFocus:()=> 'catalog-find',focus(){}},e:String,cancelOnline(){},startMovieSources(identity){started.push(identity);}});
 c.findSources();assert.deepEqual(started,[{kind:'movie',tmdbId:129}]);
});

test('non-English TV episode clicks preserve season and episode while going directly online',()=>{
 const played=[],content={innerHTML:'',querySelectorAll:()=>[button]},button={getAttribute:k=>({'data-episode':'3','data-episode-name':'剧集三'})[k]||null};let request;
 const c=Object.create(Catalog.prototype);
 Object.assign(c,{active:true,generation:1,seasonGeneration:0,sourceGeneration:0,pending:[],detail:{kind:'tv',tmdbId:93405,torrentSearchAllowed:false},root:{querySelector:()=>content,querySelectorAll:()=>[]},cancelOnline(){},closeSources(){},imageFallbacks(){},options:{escape:String,request(p,m,b,done){request={done};return request;}},playOnline:(identity)=>played.push(identity),findSources:()=>assert.fail('must not search torrent indexes')});
 c.loadSeason(2);request.done(null,{episodes:[{episode_number:3,name:'剧集三',air_date:'2020-01-01'}]});button.onclick();
 assert.deepEqual(played,[{kind:'tv',tmdbId:93405,season:2,episode:3}]);
});
test('English TV episode follows the source mode selected above the season list',()=>{
 const played=[],seedSearch=[],content={innerHTML:'',querySelectorAll:()=>[button]},button={getAttribute:k=>({'data-episode':'4','data-episode-name':'剧集四'})[k]||null};let requestDone;
 const c=Object.create(Catalog.prototype);
 Object.assign(c,{active:true,generation:1,seasonGeneration:0,sourceGeneration:0,pending:[],detail:{kind:'tv',tmdbId:1396,torrentSearchAllowed:true},episodePlaybackMode:'online',root:{querySelector:()=>content,querySelectorAll:()=>[]},cancelOnline(){},closeSources(){},imageFallbacks(){},options:{escape:String,request(p,m,b,done){requestDone=done;return {path:p};}},playOnline:identity=>played.push(identity),findSources:()=>seedSearch.push(true)});
 c.loadSeason(1);requestDone(null,{episodes:[{episode_number:4,name:'剧集四',air_date:'2000-01-01'}]});button.onclick();
 assert.deepEqual(played,[{kind:'tv',tmdbId:1396,season:1,episode:4}]);assert.deepEqual(seedSearch,[]);
});
test('unreleased notice connects Down to cast and Up back from cast without hidden play buttons',()=>{
 const notice={getAttribute:()=> 'catalog-release-notice'},actor={getAttribute:()=> 'catalog-cast-0'};
 const row={classList:{contains:c=>c==='catalog-cast-row'},children:[actor]};actor.parentNode=row;
 const focused=[],c=Object.create(Catalog.prototype);
 Object.assign(c,{active:true,detail:{kind:'movie'},detailActionFocus:'catalog-release-notice',options:{focus:id=>focused.push(id)},root:{contains:()=>true,querySelector:s=>s==='[data-focus="catalog-release-notice"]'?notice:s==='.catalog-cast-row .focusable'?actor:null,querySelectorAll:()=>[]}});
 c.move(notice,'down');assert.equal(focused.at(-1),'catalog-cast-0');c.move(actor,'up');assert.equal(focused.at(-1),'catalog-release-notice');
});

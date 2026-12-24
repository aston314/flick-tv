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
test('TV details keep online and torrent choices for every language and remember the mode',()=>{
 let h=harness({kind:'tv',title:'英语剧',tmdbId:1396,regionalOnlineSources:false,seasons:[{season_number:1,name:'第一季'}]});
 h.c.loadSeason=()=>{};h.c.renderDetail();
 assert.match(h.body.innerHTML,/data-focus="catalog-watch"[^>]*>.*?选择剧集/);
 assert.match(h.body.innerHTML,/data-episode-playback-mode="online" aria-pressed="false"/);
 assert.match(h.body.innerHTML,/data-episode-playback-mode="torrent" aria-pressed="true"/);
 assert.match(h.body.innerHTML,/在线视频/);assert.match(h.body.innerHTML,/种子资源/);
 assert.ok(h.body.innerHTML.indexOf('<h3>选集</h3>') < h.body.innerHTML.indexOf('catalog-episode-source-modes'));
 assert.ok(h.body.innerHTML.indexOf('catalog-episode-source-modes') < h.body.innerHTML.indexOf('catalog-episode-view-modes'));
 assert.match(h.body.innerHTML,/在线视频[^]*?种子资源/);
 assert.match(h.body.innerHTML,/<h3>选集<\/h3><div class="catalog-episode-controls">[\s\S]*catalog-episode-source-modes[\s\S]*catalog-episode-view-modes/);
 assert.doesNotMatch(h.body.innerHTML,/catalog-episode-controls-divider/);
 assert.match(h.body.innerHTML,/data-focus="catalog-episode-view-compact"[^]*?data-focus="catalog-episode-latest"[^>]*aria-label="定位最新已播集"/);
 const latest=h.body.innerHTML.match(/<button[^>]*data-focus="catalog-episode-latest"[^>]*>/)[0];
 assert.doesNotMatch(latest,/aria-pressed|data-episode-view-mode/);
 const modes=[{attrs:{'data-episode-playback-mode':'online','aria-pressed':'false'},getAttribute(k){return this.attrs[k]||null;},setAttribute(k,v){this.attrs[k]=v;}},{attrs:{'data-episode-playback-mode':'torrent','aria-pressed':'true'},getAttribute(k){return this.attrs[k]||null;},setAttribute(k,v){this.attrs[k]=v;}}];
 h.c.root.querySelectorAll=selector=>selector==='[data-episode-playback-mode]'?modes:[];
 const saved={episodePlaybackMode:'torrent'},persisted=[];h.c.options.preferences=()=>saved;h.c.options.persistPreferences=()=>persisted.push(saved.episodePlaybackMode);
 h.c.setEpisodePlaybackMode('online');assert.equal(modes[0].attrs['aria-pressed'],'true');assert.equal(modes[1].attrs['aria-pressed'],'false');assert.equal(saved.episodePlaybackMode,'online');assert.deepEqual(persisted,['online']);
 h=harness({kind:'tv',title:'非英语剧',tmdbId:93405,regionalOnlineSources:true,seasons:[{season_number:1,name:'第一季'}]});h.c.options.preferences=()=>saved;h.c.loadSeason=()=>{};h.c.renderDetail();
 assert.match(h.body.innerHTML,/data-episode-playback-mode="online" aria-pressed="true"/);
 assert.match(h.body.innerHTML,/data-episode-playback-mode="torrent" aria-pressed="false"/);
 assert.doesNotMatch(h.body.innerHTML,/国内视频源/);
});
test('a library playback source overrides the global episode mode only for this detail entry',()=>{
 const h=harness({kind:'tv',title:'在线播放过的剧',tmdbId:1396,seasons:[{season_number:1,name:'第一季'}]});
 const saved={episodePlaybackMode:'torrent'};
 h.c.initialEpisodePlaybackMode='online';h.c.options.preferences=()=>saved;h.c.loadSeason=()=>{};h.c.renderDetail();
 assert.match(h.body.innerHTML,/data-episode-playback-mode="online" aria-pressed="true"/);
 assert.match(h.body.innerHTML,/data-episode-playback-mode="torrent" aria-pressed="false"/);
 assert.equal(saved.episodePlaybackMode,'torrent','opening from history must not overwrite the global preference');
});
test('TV episode view toggles keep card layout by default and remember compact mode',()=>{
 const h=harness({kind:'tv',title:'长篇剧集',tmdbId:93405,seasons:[{season_number:1,name:'第一季'}]});
 const attrs=[
  {'data-episode-view-mode':'cards','aria-pressed':'true'},
  {'data-episode-view-mode':'compact','aria-pressed':'false'}
 ];
 const buttons=attrs.map(values=>({onclick:null,getAttribute:key=>values[key]||null,setAttribute:(key,value)=>{values[key]=value;}}));
 const gridClasses={},grid={classList:{toggle:(name,on)=>{gridClasses[name]=on;}}},content={mode:'cards',setAttribute:(key,value)=>{if(key==='data-episode-list-mode')content.mode=value;},querySelector:()=>grid};
 h.c.root.querySelector=selector=>selector==='.catalog-detail-body'?h.body:selector==='.catalog-episode-content'?content:null;
 h.c.root.querySelectorAll=selector=>selector==='[data-episode-view-mode]'?buttons:[];
 h.c.options.focus=()=>{};
 const saved={episodePlaybackMode:'torrent',episodeListMode:'cards'},persisted=[];
 h.c.options.preferences=()=>saved;h.c.options.persistPreferences=()=>persisted.push(saved.episodeListMode);
 h.c.loadSeason=()=>{};h.c.renderDetail();
 assert.match(h.body.innerHTML,/aria-label="海报列表"[^>]*aria-pressed="true"/);
 assert.match(h.body.innerHTML,/aria-label="集数列表"[^>]*aria-pressed="false"/);
 buttons[1].onclick();
 assert.equal(saved.episodeListMode,'compact');assert.deepEqual(persisted,['compact']);
 assert.equal(buttons[0].getAttribute('aria-pressed'),'false');assert.equal(buttons[1].getAttribute('aria-pressed'),'true');
 assert.equal(content.mode,'compact');assert.equal(gridClasses['is-compact'],true);
 const next=harness({kind:'tv',title:'另一部长篇剧集',tmdbId:1396,seasons:[{season_number:1,name:'第一季'}]});
 next.c.options.preferences=()=>saved;next.c.loadSeason=()=>{};next.c.renderDetail();
 assert.match(next.body.innerHTML,/aria-label="海报列表"[^>]*aria-pressed="false"/);
 assert.match(next.body.innerHTML,/aria-label="集数列表"[^>]*aria-pressed="true"/);
});
test('non-English TV episodes follow the selected online or torrent mode',()=>{
 const content={innerHTML:'',querySelectorAll:()=>[button]},button={getAttribute:k=>({'data-episode':'3','data-episode-name':'剧集三'})[k]||null};let request;
 const calls=[];
 const c=Object.create(Catalog.prototype);
 Object.assign(c,{active:true,generation:1,seasonGeneration:0,sourceGeneration:0,pending:[],detail:{kind:'tv',tmdbId:93405,regionalOnlineSources:true},episodePlaybackMode:'torrent',root:{querySelector:()=>content,querySelectorAll:()=>[]},cancelOnline(){},closeSources(){},imageFallbacks(){},options:{escape:String,request(p,m,b,done){request={done};return {path:p};}},playOnline:(identity)=>calls.push(['online',identity]),findSources:()=>calls.push(['torrent'])});
 c.loadSeason(2);request.done(null,{episodes:[{episode_number:3,name:'剧集三',air_date:'2020-01-01'}]});button.onclick();
 assert.deepEqual(calls,[['torrent']]);
 c.episodePlaybackMode='online';button.onclick();assert.deepEqual(calls[1],['online',{kind:'tv',tmdbId:93405,season:2,episode:3}]);
});
test('regional online source dialog still offers switching to torrent resources',()=>{
 const source=Catalog.prototype.onlineSourceMarkup || '';
 const {readFileSync}=require('node:fs'),text=readFileSync(require('node:path').join(__dirname,'catalog.js'),'utf8');
 assert.match(text,/catalog-source-torrents[\s\S]{0,160}种子资源/);
 assert.doesNotMatch(text,/t\.torrentSearchAllowed!==false\?this\.button\('catalog-source-torrents'/);
 assert.doesNotMatch(text,/<span class="catalog-source-mode">(?:在线视频|种子资源)<\/span>/);
});
test('unreleased notice connects Down to cast and Up back from cast without hidden play buttons',()=>{
 const notice={getAttribute:()=> 'catalog-release-notice'},actor={getAttribute:()=> 'catalog-cast-0'};
 const row={classList:{contains:c=>c==='catalog-cast-row'},children:[actor]};actor.parentNode=row;
 const focused=[],c=Object.create(Catalog.prototype);
 Object.assign(c,{active:true,detail:{kind:'movie'},detailActionFocus:'catalog-release-notice',options:{focus:id=>focused.push(id)},root:{contains:()=>true,querySelector:s=>s==='[data-focus="catalog-release-notice"]'?notice:s==='.catalog-cast-row .focusable'?actor:null,querySelectorAll:()=>[]}});
 c.move(notice,'down');assert.equal(focused.at(-1),'catalog-cast-0');c.move(actor,'up');assert.equal(focused.at(-1),'catalog-release-notice');
});

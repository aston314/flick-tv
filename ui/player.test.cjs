const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('./player-model.js');
const S = require('./subtitles.js');
global.window = { FlickPlayerModel: M, setTimeout(fn,ms){const t=setTimeout(fn,ms);t.unref();return t;},clearTimeout };
function lookupIdentity(body){const {budgetMs,refresh,...value}=body;return value;}
global.document = {};
require('./player.js');
const Player = window.FlickPlayer;

test('metadata, audio time and cache-ready cannot release the first-frame cover', () => {
  const s = M.create();
  for (const [event, value] of [['duration', 900], ['time', 1], ['playing'], ['cache-ready']]) M.reduce(s, event, value);
  assert.equal(s.phase, 'preparing');
  assert.equal(s.firstFrame, false);
  M.reduce(s, 'first-frame');
  assert.equal(s.phase, 'playing');
});
test('buffering preserves pause intent and only resumes when data is available', () => {
  const s = M.create(); M.reduce(s, 'first-frame'); M.reduce(s, 'buffering');
  M.reduce(s, 'time', 2); assert.equal(s.phase, 'buffering');
  M.reduce(s, 'paused'); M.reduce(s, 'cache-ready'); M.reduce(s, 'stalled');
  assert.equal(s.phase, 'paused');
  M.reduce(s, 'playing'); assert.equal(s.phase, 'playing');
});
test('failed opens cannot be mistaken for a completed episode', () => {
  const s = M.create(); M.reduce(s, 'ended'); assert.equal(s.phase, 'preparing');
  M.reduce(s, 'failed', 'unsupported'); assert.equal(s.phase, 'failed');
  assert.equal(M.next([{id:'1'},{id:'2'}], '1').id, '2');
  assert.equal(M.next([{id:'1'},{id:'2'}], '2'), null);
  assert.equal(M.resume(899.8, 900, false), 0);
  assert.equal(M.resume(500, 900, true), 0);
  assert.equal(M.resume(500, 900, false), 500);
});
test('online episode queues sort a season, keep the current source and never auto-play unaired episodes', () => {
  const current = { id:'online-tv-42-s1-e2', source:'current.m3u8', position:120, duration:900, subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:2,episodeName:'Current'}, onlinePlayback:{providerId:'ffzy',lineId:'2'} };
  const built = M.episodeQueue(current, 1, [
    {episode_number:4,name:'Four',air_date:'2026-12-01'},
    {episode_number:3,name:'Future',air_date:'2026-12-10'},
    {episode_number:2,name:'Current',air_date:'2026-11-01'},
    {episode_number:1,name:'One',air_date:'2026-10-01'}
  ], new Date(2026,11,6,12));
  assert.deepEqual(built.choices.map(item=>item.onlineEpisodeNumber),[1,2,3,4]);
  assert.deepEqual(built.queue.map(item=>item.onlineEpisodeNumber),[1,2,4]);
  assert.equal(built.choices[1].source,'current.m3u8');
  assert.equal(built.choices[1].position,120);
  assert.equal(built.choices[2].upcoming,true);
  assert.equal(M.next(built.queue,current.id).onlineEpisodeNumber,4);
  assert.equal(built.queue.onlineEpisodeQueue,true);
  assert.equal(M.cleanEpisodeName('第 2 集',2),'');
  assert.equal(M.cleanEpisodeName('S01E02',2),'');
  assert.equal(M.cleanEpisodeName('真正的集名',2),'真正的集名');
});
test('torrent episode files are ordered by season and episode numbers instead of title strings',()=>{
  const current={id:'hash:4',torrentId:'hash',index:4,title:'Show.S01E02.1080p.mkv',season:1,episode:2,subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:2}};
  const built=M.torrentEpisodeQueue(current,[
    {id:'hash:10',torrentId:'hash',index:10,title:'Show.S01E10.1080p.mkv',season:1,episode:10,subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:10}},
    current,
    {id:'hash:1',torrentId:'hash',index:1,title:'Show.S01E01.1080p.mkv',season:1,episode:1,subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:1}}
  ],1);
  assert.deepEqual(built.map(item=>item.episode),[1,2,10]);
  assert.equal(M.next(built,current.id).episode,10);
  assert.equal(built.torrentEpisodeQueue,true);
  assert.deepEqual(M.torrentEpisodeInfo({relative_path:'Show/Season 2/03 - Episode.mkv'},2),{season:2,episode:3});
});
test('torrent file names override a stale inherited episode identity from the selected magnet',()=>{
  const current={id:'hash:4',torrentId:'hash',index:4,title:'Show.S01E04.mkv',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:4}};
  const inherited={id:'hash:2',torrentId:'hash',index:2,title:'Show.S01E02.mkv',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:4}};
  const built=M.torrentEpisodeQueue(current,[current,inherited],1);
  assert.deepEqual(built.map(item=>item.episode),[2,4]);
  assert.equal(inherited.subtitleContext.episode,2);
});
test('torrent episode picker merges actual season-pack files with missing episodes as magnet targets',()=>{
  const current={id:'hash:1',torrentId:'hash',index:1,title:'Show.S01E01.mkv',season:1,episode:1,torrentRelease:{title:'Show.S01E01.1080p-GROUP'},subtitleContext:{kind:'tv',tmdbId:42,displayTitle:'测试剧',season:1,episode:1}};
  const local=[current,{id:'hash:3',torrentId:'hash',index:3,title:'Show.S01E03.mkv',season:1,episode:3,subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:3}}];
  const built=M.torrentEpisodeCatalogQueue(current,1,[
    {episode_number:1,name:'第一集',air_date:'2026-01-01'},
    {episode_number:2,name:'第二集',air_date:'2026-01-08'},
    {episode_number:3,name:'第三集',air_date:'2026-01-15'}
  ],local,new Date(2026,11,8));
  assert.deepEqual(built.choices.map(item=>item.onlineEpisodeNumber),[1,2,3]);
  assert.deepEqual(built.queue.map(item=>item.onlineEpisodeNumber),[1,2,3]);
  assert.equal(built.choices[0],current);
  assert.equal(built.choices[1].torrentEpisodeTarget,true);
  assert.equal(built.choices[1].torrentId,undefined);
  assert.equal(built.choices[2],local[1]);
});
test('torrent episode menu renders selectable seasons and episodes without an online playback route',()=>{
  const current={id:'hash:1',torrentId:'hash',title:'Show.S01E01.mkv',subtitleContext:{kind:'tv',tmdbId:42,displayTitle:'测试剧',season:1,episode:1}};
  const queue=M.torrentEpisodeQueue(current,[current],1);
  const player=Object.assign(Object.create(Player.prototype),{
    item:current,queue,episodeMenuSeason:1,torrentSeasons:[{season_number:1,episode_count:8},{season_number:2,episode_count:6}],
    episodeMenuChoices:[current,{id:'torrent-tv-42-s1-e2',title:'测试剧 · S01E02',onlineEpisodeNumber:2,torrentEpisodeSeason:1,torrentEpisodeNumber:2,torrentEpisodeTarget:true,subtitleContext:{season:1,episode:2}}],
    episodeMenuLoading:false,episodeMenuError:'',model:{position:0,duration:0,phase:'playing'},options:{escape:String}
  });
  assert.equal(player.isEpisodePlayback(),true);
  const html=player.episodeMenuBody();
  assert.match(html,/data-episode-season="2"/);
  assert.match(html,/data-episode-choice="1"/);
  assert.match(html,/第 1 季/);
});
test('torrent season choices load the same per-episode resume history used by online playback',()=>{
  const requests=[];
  const current={id:'hash:1',torrentId:'hash',index:1,title:'Show.S01E01.mkv',season:1,episode:1,subtitleContext:{kind:'tv',tmdbId:42,imdbId:'tt1234567',season:1,episode:1}};
  const queue=M.torrentEpisodeQueue(current,[current],1);
  const player=Object.assign(Object.create(Player.prototype),{
    item:current,queue,session:6,episodeMenuSeason:1,episodeQueueCache:{},episodeMenuChoices:[current],episodeMenuQueue:queue,
    episodeMenuLoading:false,episodeMenuError:'',episodeListRevision:0,episodeResolveRevision:0,
    options:{request(path,method,body,done){const request={path,method,body,done,abort(){this.aborted=true;}};requests.push(request);return request;}},
    updateNextButton(){},advanceAfterEpisodeLoad(){},checkEpisodeTrim(){return false;}
  });
  player.loadEpisodeSeason(1,false,true);
  assert.equal(requests[0].path,'/api/catalog/tv/42/season/1');
  requests[0].done(null,{episodes:[{episode_number:1,air_date:'2026-01-01'},{episode_number:2,name:'第二集',air_date:'2026-01-08'}]});
  assert.equal(requests[1].path,'/api/catalog/tv/42/progress?season=1&imdbId=tt1234567');
  requests[1].done(null,{episodes:{'2':{position:300,duration:900,completed:false}}});
  assert.equal(player.episodeQueueCache[1].progressLoaded,true);
  assert.equal(player.episodeMenuChoices[1].position,300);
  assert.equal(player.episodeMenuChoices[1].duration,900);
});
test('torrent next-episode candidates require the exact episode and prefer matching release group and quality',()=>{
  const ranked=M.rankTorrentEpisode({filename:'Show.S01E01.1080p.WEB-DL-RlsGroup.mkv'},[
    {season:1,episode:2,magnet:'wrong',filename:'Show.S01E03.1080p-RlsGroup'},
    {season:1,episode:2,magnet:'720',filename:'Show.S01E02.720p-Other',seeders:50},
    {season:1,episode:2,magnet:'same',filename:'Show.S01E02.1080p-RlsGroup',seeders:1},
    {season:1,episode:2,magnet:'pack',filename:'Show.S01.PACK.1080p-RlsGroup',pack:true}
  ],1,2);
  assert.deepEqual(ranked.map(item=>item.magnet),['same','720']);
});
test('torrent autoplay discovers the next aired episode and verifies the magnet file before switching',()=>{
  const requests=[],opened=[],messages=[];
  const item={id:'hash-a:0',torrentId:'hash-a',index:0,title:'Show.S01E01.1080p-GROUP.mkv',season:1,episode:1,torrentRelease:{filename:'Show.S01E01.1080p-GROUP.mkv'},subtitleContext:{kind:'tv',tmdbId:42,displayTitle:'测试剧',season:1,episode:1}};
  const queue=M.torrentEpisodeQueue(item,[item],1);
  const player=Object.assign(Object.create(Player.prototype),{
    item,queue,session:3,episodeResolveRevision:0,episodeResolvePending:false,model:{phase:'ended',paused:false},render(){},open(next,nextQueue){opened.push({next,nextQueue});},
    options:{request(path,method,body,done){const request={path,method,body,done,abort(){this.aborted=true;}};requests.push(request);return request;},toast:message=>messages.push(message)}
  });
  assert.equal(player.advanceTorrentEpisode(true),true);
  assert.equal(requests[0].path,'/api/catalog/tv/42/season/1');
  requests[0].done(null,{episodes:[{episode_number:1,air_date:'2026-01-01'},{episode_number:2,name:'第二集',air_date:'2026-01-08'}]});
  assert.equal(requests[1].path,'/api/catalog/tv/42/progress?season=1');
  requests[1].done(null,{episodes:{'2':{position:240,duration:900,completed:false}}});
  assert.equal(requests[2].path,'/api/catalog/sources');
  requests[2].done(null,{items:[{season:1,episode:2,magnet:'magnet:next',filename:'Show.S01E02.1080p-GROUP',quality:'1080p',seeders:3}]});
  assert.equal(requests[3].path,'/api/torrent/resolve');
  requests[3].done(null,{files:[{index:4,relative_path:'Show.S01E02.1080p-GROUP.mkv',length:1000}]});
  assert.equal(requests[4].path,'/api/torrent/start');
  assert.deepEqual(requests[4].body.files,[4]);
  requests[4].done(null,{infohash:'hash-b'});
  assert.equal(requests[5].path,'/api/library');
  requests[5].done(null,{items:[{id:'hash-b:4',torrentId:'hash-b',index:4,title:'Show.S01E02.1080p-GROUP.mkv'}]});
  assert.equal(opened.length,1);
  assert.equal(opened[0].next.subtitleContext.episode,2);
  assert.equal(opened[0].next.subtitleContext.episodeName,'第二集');
  assert.equal(opened[0].next.position,240);
  assert.equal(opened[0].next.duration,900);
  assert.equal(opened[0].next.torrentRelease.filename,'Show.S01E02.1080p-GROUP');
  assert.equal(opened[0].nextQueue.torrentEpisodeQueue,true);
  assert.deepEqual(messages,[]);
});
test('automatic season advance skips future seasons and starts at the first unplayed episode',()=>{
  const today=new Date(2026,11,6,12);
  const seasons=[{season_number:2,episode_count:8,air_date:'2026-11-01'},{season_number:3,episode_count:8,air_date:'2027-01-01'},{season_number:4,episode_count:0,air_date:'2025-01-01'}];
  assert.equal(M.nextEpisodeSeason(seasons,1,today),2);
  assert.equal(M.nextEpisodeSeason(seasons,2,today),null);
  assert.equal(M.firstUnwatchedEpisode([{id:'one',completed:true},{id:'two',position:120},{id:'three'}]).id,'two');
  assert.equal(M.firstUnwatchedEpisode([{id:'future',upcoming:true}]),null);
});
test('online episode language comparison accepts labels and rejects a real language change',()=>{
  assert.equal(M.sameLanguage({lang_bcp47:'zh-Hans',language:'普通话'},{lang_bcp47:'zh',language:'国语'}),true);
  assert.equal(M.sameLanguage({lang_bcp47:'en',language:'English'},{lang_bcp47:'hi',language:'Hindi'}),false);
  assert.equal(M.sameLanguage({lang_bcp47:'en'},{language:''}),false);
  assert.equal(M.sameLanguage({language:''},{lang_bcp47:'en'}),false);
  assert.equal(M.sameLanguage({language:''},{language:''}),true);
  assert.equal(M.languageKey('粤语'),'yue');
});
test('TV trim settings are keyed by TMDB series, normalized, and rendered as timeline ranges',()=>{
  const preferences={episodeTrims:{'1396':{introEndSeconds:90,outroStartSeconds:1620,skipIntro:true,skipOutro:true},'93405':{introEndSeconds:30,skipIntro:true}}};
  assert.equal(M.isTMDBSeries({kind:'tv',tmdbId:1396}),true);
  assert.equal(M.isTMDBSeries({kind:'movie',tmdbId:1396}),false);
  assert.equal(M.isTMDBSeries({kind:'tv',tmdbId:0}),false);
  assert.deepEqual(M.episodeTrim(preferences,1396),{introEndSeconds:90,outroStartSeconds:1620,skipIntro:true,skipOutro:true});
  assert.deepEqual(M.episodeTrim(preferences,93405),{introEndSeconds:30,outroStartSeconds:0,skipIntro:true,skipOutro:false});
  assert.deepEqual(M.episodeTrimMarkers(M.episodeTrim(preferences,1396),1800),{intro:{left:0,width:5},outro:{left:90,width:10}});
  assert.deepEqual(M.episodeTrimMarkers({introEndSeconds:90,outroStartSeconds:1620,skipIntro:false,skipOutro:true},1800),{intro:null,outro:{left:90,width:10}});
  assert.deepEqual(M.episodeTrimMarkers({introEndSeconds:100,outroStartSeconds:90,skipIntro:true,skipOutro:true},1800),{intro:null,outro:null});
});
test('automatic intro skip only applies to a fresh start; outro skip needs a next episode and an armed point',()=>{
  const trim={introEndSeconds:90,outroStartSeconds:1620,skipIntro:true,skipOutro:true};
  assert.equal(M.episodeIntroSkipTarget(trim,0,1800,{pending:true,resumed:false,firstFrame:true,phase:'playing'}),90);
  assert.equal(M.episodeIntroSkipTarget(trim,30,1800,{pending:true,resumed:true,firstFrame:true,phase:'playing'}),null);
  assert.equal(M.episodeIntroSkipTarget(trim,0,1800,{pending:true,resumed:false,firstFrame:false,phase:'preparing'}),null);
  assert.equal(M.shouldSkipEpisodeOutro(trim,1618,1622,1800,{playing:true,hasNext:true}),true);
  assert.equal(M.shouldSkipEpisodeOutro(trim,1621,1622,1800,{playing:true,hasNext:true}),false);
  assert.equal(M.shouldSkipEpisodeOutro(trim,1618,1622,1800,{playing:true,hasNext:true,armed:true}),true);
  assert.equal(M.shouldSkipEpisodeOutro(trim,1618,1622,1800,{playing:true,hasNext:false,armed:true}),false);
  assert.equal(M.shouldSkipEpisodeOutro(trim,1618,1622,1800,{playing:true,hasNext:true,scrubbing:true}),false);
});
test('TMDB trim saves are isolated by series id and redraw only configured active ranges',()=>{
  const preferences={episodeTrims:{'93405':{introEndSeconds:20,outroStartSeconds:0,skipIntro:true,skipOutro:false}}};let saves=0;
  const intro={style:{}},outro={style:{}};
  const player=Object.assign(Object.create(Player.prototype),{item:{subtitleContext:{kind:'tv',tmdbId:1396}},trimSeriesId:'1396',trimSettings:{},model:{duration:1800},
    prefs:()=>preferences,options:{persistPreferences(){saves++;}},root:{querySelector(s){return s==='[data-trim-intro]'?intro:s==='[data-trim-outro]'?outro:null;}}});
  assert.equal(player.saveEpisodeTrim({introEndSeconds:90,outroStartSeconds:1620,skipIntro:true,skipOutro:true},'introEndSeconds'),true);
  assert.equal(preferences.episodeTrims['1396'].introEndSeconds,90);assert.equal(preferences.episodeTrims['93405'].introEndSeconds,20);
  assert.equal(intro.style.display,'block');assert.equal(intro.style.width,'5%');assert.equal(outro.style.left,'90%');assert.equal(outro.style.width,'10%');assert.equal(saves,1);
  player.item={subtitleContext:{kind:'movie',tmdbId:1396}};assert.equal(player.saveEpisodeTrim({introEndSeconds:0},'introEndSeconds'),false);
});
test('runtime TV trim skips the fresh intro and advances only at a configured outro with a next item',()=>{
  const introSeeks=[],outroSaves=[],outroAdvances=[];
  const intro=Object.assign(Object.create(Player.prototype),{item:{subtitleContext:{kind:'tv',tmdbId:1396}},trimSeriesId:'1396',trimSettings:{introEndSeconds:90,outroStartSeconds:1620,skipIntro:true,skipOutro:true},trimIntroPending:true,trimIntroHandled:false,model:{firstFrame:true,phase:'playing',position:0,duration:1800},episodeTrimSettings(){return this.trimSettings;},seek:seconds=>introSeeks.push(seconds)});
  assert.equal(intro.checkEpisodeTrim(0),true);assert.deepEqual(introSeeks,[90]);assert.equal(intro.trimIntroPending,false);
  const current={id:'episode-1',subtitleContext:{kind:'tv',tmdbId:1396}};
  const next={id:'episode-2'};
  const outro=Object.assign(Object.create(Player.prototype),{item:current,queue:[current,next],trimSeriesId:'1396',trimSettings:{introEndSeconds:90,outroStartSeconds:1620,skipIntro:false,skipOutro:true},trimOutroArmed:true,trimOutroHandled:false,repeat:false,model:{firstFrame:true,phase:'playing',position:1621,duration:1800},episodeTrimSettings(){return this.trimSettings;},save(done){outroSaves.push(done);},advanceEpisode(automatic){outroAdvances.push({automatic});return true;}});
  assert.equal(outro.checkEpisodeTrim(1619),true);assert.deepEqual(outroSaves,[true]);assert.equal(outroAdvances[0].automatic,true);
  outro.queue=[current];outro.trimOutroHandled=false;assert.equal(outro.checkEpisodeTrim(1619),false);
});
test('episode lookup 404 does not retry or replace playback and manual switching resumes the current episode',()=>{
 const original={setTimeout:window.setTimeout,clearTimeout:window.clearTimeout},timers=[];
 window.setTimeout=(fn,ms)=>{const t={fn,ms};timers.push(t);return t;};window.clearTimeout=t=>{t.cleared=true;};
 try{
  const requests=[],messages=[],opened=[],current={id:'current',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:1}};let resumes=0;
  const target={id:'next',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:2},onlinePlayback:{providerId:'cinejoy',lineId:'cinejoy-nebula',lineName:'Nebula'}};
  const player=Object.assign(Object.create(Player.prototype),{item:current,session:1,model:{phase:'playing',paused:false},render(){},pause(){this.model.phase='paused';},toggle(){resumes++;this.model.phase='playing';},open(item){opened.push(item);},options:{request(path,method,body,done){requests.push({done});return {abort(){}};},toast:msg=>messages.push(msg)}});
  player.resolveOnlineEpisode(target,[current,target],false);
  requests[0].done(Object.assign(Error('HTTP 404'),{status:502,upstreamStatus:404,code:'no_resource'}));
  assert.equal(requests.length,1);assert.equal(opened.length,0);assert.equal(resumes,1);assert.equal(player.item,current);assert.equal(player.episodeResolvePending,false);
  assert.match(messages[0],/当前视频源暂无对应资源/);assert.equal(timers.filter(t=>!t.cleared).length,0);
 }finally{window.setTimeout=original.setTimeout;window.clearTimeout=original.clearTimeout;}
});
test('same-site episode resolution carries the chosen candidate and line, then opens only a matching-language result',()=>{
  const requests=[], opened=[], messages=[];
  const current={id:'online-tv-42-s1-e1',source:'e1.m3u8',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:1},onlinePlayback:{providerId:'ffzy',providerName:'非凡',candidateId:'87',lineId:'2',lineName:'线路三',languageCode:'zh',language:'普通话'}};
  const queue=M.episodeQueue(current,1,[{episode_number:1,name:'一',air_date:'2026-10-01'},{episode_number:2,name:'二',air_date:'2026-10-08'}],new Date(2026,11,6));
  const player=Object.assign(Object.create(Player.prototype),{item:current,queue:queue.queue,session:7,model:{phase:'paused',paused:true},episodeResolvePending:false,
    render(){},open(item,nextQueue){opened.push({item,nextQueue});},options:{request(path,method,body,done){const req={path,method,body,done,abort(){this.aborted=true;}};requests.push(req);return req;},toast:message=>messages.push(message)}});
  player.resolveOnlineEpisode(queue.queue[1],queue.queue,false);
  assert.equal(requests[0].path,'/api/player/online');
  assert.deepEqual(lookupIdentity(requests[0].body),{kind:'tv',tmdbId:42,season:1,episode:2,provider:'ffzy',vodId:'87',lineId:'2',lineName:'线路三'});
  requests[0].done(null,{provider:'非凡',providerId:'ffzy',candidateId:'87',lineId:'2',items:[{source:'e2.m3u8',headers:{Referer:'https://source.example/'},format:'hls',player:'media3',lineId:'2',lineName:'线路三',language:'国语',lang_bcp47:'zh'}]});
  assert.equal(opened.length,1);assert.equal(opened[0].item.source,'e2.m3u8');assert.equal(opened[0].item.subtitleContext.episode,2);
  assert.equal(opened[0].nextQueue.onlineEpisodeQueue,true);assert.equal(opened[0].nextQueue[1].source,'e2.m3u8');
  assert.deepEqual(messages,[]);
});
test('online episode resolver refuses another line or language and ignores stale replies',()=>{
  function setup(){
    const requests=[],opened=[],messages=[];
    const current={id:'online-tv-42-s1-e1',source:'e1.m3u8',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:1},onlinePlayback:{providerId:'hexa',candidateId:'',lineId:'delta',languageCode:'en',language:'English'}};
    const queue=M.episodeQueue(current,1,[{episode_number:1},{episode_number:2}],new Date(2026,11,6));
    const player=Object.assign(Object.create(Player.prototype),{item:current,queue:queue.queue,session:3,model:{phase:'ended',paused:false},render(){},open(item){opened.push(item);},options:{request(path,method,body,done){const request={path,method,body,done,abort(){this.aborted=true;}};requests.push(request);return request;},toast:message=>messages.push(message)}});
    return{player,requests,opened,messages,target:queue.queue[1]};
  }
  let state=setup();state.player.resolveOnlineEpisode(state.target,state.player.queue,true);
  state.requests[0].done(null,{providerId:'hexa',lineId:'alpha',items:[{source:'wrong-line.m3u8',lineId:'alpha',language:'English',lang_bcp47:'en'}]});
  assert.equal(state.opened.length,0);assert.match(state.messages[0],/其他线路/);
  state=setup();state.player.resolveOnlineEpisode(state.target,state.player.queue,true);
  state.requests[0].done(null,{providerId:'hexa',lineId:'delta',items:[{source:'wrong-language.m3u8',lineId:'delta',language:'Hindi',lang_bcp47:'hi'}]});
  assert.equal(state.opened.length,0);assert.match(state.messages[0],/音频语言/);
  state=setup();state.player.resolveOnlineEpisode(state.target,state.player.queue,true);state.player.session++;
  state.requests[0].done(null,{providerId:'hexa',lineId:'delta',items:[{source:'late.m3u8',lineId:'delta',language:'English',lang_bcp47:'en'}]});
  assert.equal(state.opened.length,0);
});
test('Cinejoy episode timeout retries once on the same line and cancellation stops queued or late work',async()=>{
  function setup(){
    const requests=[],opened=[],messages=[];
    const current={id:'online-tv-42-s1-e1',source:'e1.m3u8',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:1},onlinePlayback:{providerId:'cinejoy',providerName:'Cinejoy',lineId:'cinejoy-nebula',lineName:'Nebula'}};
    const queue=M.episodeQueue(current,1,[{episode_number:1},{episode_number:2}],new Date(2026,11,6));
    const player=Object.assign(Object.create(Player.prototype),{item:current,queue:queue.queue,session:3,model:{phase:'ended',paused:false},render(){},open(item){opened.push(item);},options:{request(path,method,body,done){const request={body,done,abort(){this.aborted=true;}};requests.push(request);return request;},toast:message=>messages.push(message)}});
    return{player,requests,opened,messages,target:queue.queue[1]};
  }
  const timeout=()=>Object.assign(Error('请求超时：Cinejoy，请重试'),{status:502});
  const ready={providerId:'cinejoy',provider:'Cinejoy',lineId:'cinejoy-nebula',items:[{source:'e2.m3u8',lineId:'cinejoy-nebula',lineName:'Nebula',format:'hls'}]};
  let h=setup();h.player.resolveOnlineEpisode(h.target,h.player.queue,true);h.requests[0].done(timeout());
  assert.equal(h.player.episodeResolvePending,true);assert.deepEqual(h.messages,[]);
  await new Promise(resolve=>setTimeout(resolve,350));
  assert.equal(h.requests.length,2);assert.deepEqual(lookupIdentity(h.requests[1].body),lookupIdentity(h.requests[0].body));assert.ok(h.requests[1].body.budgetMs<30000);assert.equal(h.requests[1].body.refresh,true);
  h.requests[1].done(null,ready);assert.equal(h.opened.length,1);assert.equal(h.opened[0].onlinePlayback.lineId,'cinejoy-nebula');
  h=setup();h.player.resolveOnlineEpisode(h.target,h.player.queue,true);h.requests[0].done(timeout());h.player.cancelEpisodeResolve();
  await new Promise(resolve=>setTimeout(resolve,350));assert.equal(h.requests.length,1);assert.equal(h.player.episodeResolvePending,false);
  h=setup();h.player.resolveOnlineEpisode(h.target,h.player.queue,true);h.requests[0].done(timeout());
  await new Promise(resolve=>setTimeout(resolve,350));h.player.cancelEpisodeResolve();
  assert.equal(h.requests[1].aborted,true);h.requests[1].done(null,ready);assert.equal(h.opened.length,0);
  h=setup();h.player.resolveOnlineEpisode(h.target,h.player.queue,true);h.requests[0].done(timeout());
  await new Promise(resolve=>setTimeout(resolve,350));h.requests[1].done(timeout());
  await new Promise(resolve=>setTimeout(resolve,350));assert.equal(h.requests.length,2);assert.equal(h.messages.length,1);assert.equal(h.player.episodeResolvePending,false);
});
test('Cinejoy manual episode failure resumes the paused current episode and does not retry a missing line',()=>{
  const requests=[],messages=[],current={id:'current'};
  const target={id:'next',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:2},onlinePlayback:{providerId:'cinejoy',lineId:'cinejoy-nebula'}};
  let resumes=0;
  const player=Object.assign(Object.create(Player.prototype),{item:current,session:1,model:{phase:'playing',paused:false},render(){},pause(){this.model.phase='paused';this.model.paused=true;},toggle(){resumes++;},options:{request(path,method,body,done){const r={done,abort(){}};requests.push(r);return r;},toast:message=>messages.push(message)}});
  player.resolveOnlineEpisode(target,[target],false);assert.equal(player.model.phase,'paused');
  requests[0].done(Object.assign(Error('该线路暂不可用，请选择其他线路'),{status:502}));
  assert.equal(resumes,1);assert.equal(messages.length,1);assert.equal(requests.length,1);assert.equal(player.episodeResolvePending,false);
});
test('episode lookup keeps one total deadline, resumes on failure and rejects a late playback URL',()=>{
 const original={setTimeout:window.setTimeout,clearTimeout:window.clearTimeout,now:Date.now},timers=[];let now=1000;
 window.setTimeout=(fn,ms)=>{const timer={fn,ms};timers.push(timer);return timer;};window.clearTimeout=t=>{t.cleared=true;};Date.now=()=>now;
 try{
  const requests=[],opened=[],messages=[],current={id:'current'},target={id:'next',subtitleContext:{kind:'tv',tmdbId:42,season:2,episode:3},onlinePlayback:{providerId:'hexa',lineId:'hexa-0',lineName:'alpha'}};
  let resumes=0;
  const player=Object.assign(Object.create(Player.prototype),{item:current,session:1,model:{phase:'playing',paused:false},render(){},pause(){this.model.phase='paused';this.model.paused=true;},toggle(){resumes++;},open(item){opened.push(item);},options:{request(path,method,body,done){const request={body,done,abort(){this.aborted=true;}};requests.push(request);return request;},toast:message=>messages.push(message)}});
  player.resolveOnlineEpisode(target,[target],false);assert.equal(requests[0].body.budgetMs,30000);
  now+=1000;requests[0].done(Object.assign(Error('connection'),{code:'connection'}));
  now+=300;timers.find(t=>t.ms===300).fn();assert.equal(requests[1].body.budgetMs,28700);assert.equal(requests[1].body.lineId,'hexa-0');
  now=31500;timers.find(t=>t.ms===30500).fn();assert.equal(requests[1].aborted,true);assert.equal(player.episodeResolvePending,false);assert.equal(resumes,1);assert.equal(messages.length,1);
  requests[1].done(null,{lineId:'hexa-0',items:[{source:'late.m3u8',lineId:'hexa-0'}]});assert.equal(opened.length,0);assert.equal(requests.length,2);
 }finally{window.setTimeout=original.setTimeout;window.clearTimeout=original.clearTimeout;Date.now=original.now;}
});
test('a virtual online episode can resolve before a player item has been opened',()=>{
  const requests=[],opened=[];
  const item={id:'online-tv-42-s1-e1',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:1},onlinePlayback:{providerId:'ffzy',candidateId:'1',lineId:'0',lineName:'主线',languageCode:'zh'}};
  const player=Object.assign(Object.create(Player.prototype),{model:{phase:'preparing',paused:false},render(){},open(item){opened.push(item);},options:{request(path,method,body,done){requests.push({body,done});return {abort(){}};}}});
  player.resolveOnlineEpisode(item,[item],false);assert.equal(requests[0].body.vodId,'1');
  requests[0].done(null,{providerId:'ffzy',candidateId:'1',lineId:'0',items:[{source:'first.m3u8',lineName:'主线',lineId:'0',lang_bcp47:'zh'}]});
  assert.equal(opened.length,1);assert.equal(opened[0].onlinePlayback.candidateSeason,1);
});
test('domestic cross-season playback resolves the new version and matches the original line by name',()=>{
  function setup(){
    const requests=[],opened=[],messages=[];
    const current={id:'online-tv-42-s1-e1',source:'e1.m3u8',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:1},onlinePlayback:{providerId:'ffzy',providerGroup:'regional',candidateId:'87',candidateSeason:1,lineId:'2',lineName:'主线',languageCode:'zh'}};
    const queue=M.episodeQueue(current,2,[{episode_number:1},{episode_number:2}],new Date(2026,11,6));
    const player=Object.assign(Object.create(Player.prototype),{item:current,queue:queue.queue,session:3,model:{phase:'ended',paused:false},render(){},open(item,queue){opened.push({item,queue});},options:{request(path,method,body,done){const request={body,done,abort(){}};requests.push(request);return request;},toast:message=>messages.push(message)}});
    return{player,requests,opened,messages,target:queue.queue[0]};
  }
  let h=setup();h.player.resolveOnlineEpisode(h.target,h.player.queue,true);
  assert.deepEqual(lookupIdentity(h.requests[0].body),{kind:'tv',tmdbId:42,season:2,episode:1,provider:'ffzy',vodId:'',lineId:'',lineName:'主线'});
  h.requests[0].done(null,{providerId:'ffzy',candidateId:'99',lineId:'0',items:[{source:'s2e1.m3u8',lineId:'0',lineName:'主线',lang_bcp47:'zh',format:'hls'}]});
  assert.equal(h.opened.length,1);const next=h.opened[0];
  assert.equal(next.item.onlinePlayback.candidateId,'99');assert.equal(next.item.onlinePlayback.candidateSeason,2);
  assert.equal(next.queue[1].onlinePlayback.candidateId,'99');assert.equal(next.queue[1].onlinePlayback.lineId,'0');
  h.player.item=next.item;h.player.resolveOnlineEpisode(next.queue[1],next.queue,true);
  assert.equal(h.requests[1].body.vodId,'99');assert.equal(h.requests[1].body.lineId,'0');
  h=setup();h.player.resolveOnlineEpisode(h.target,h.player.queue,true);
  h.requests[0].done(null,{providerId:'ffzy',candidates:[{candidateId:'99'},{candidateId:'100'}]});
  assert.equal(h.opened.length,0);assert.match(h.messages[0],/确认播放版本/);
  h=setup();h.player.resolveOnlineEpisode(h.target,h.player.queue,true);
  h.requests[0].done(null,{providerId:'ffzy',candidateId:'99',lineId:'2',items:[{source:'wrong.m3u8',lineName:'其他线路',lang_bcp47:'zh'}]});
  assert.equal(h.opened.length,0);assert.match(h.messages[0],/线路与当前选择不一致/);
});
test('season loading fills only the active season queue and retrieves per-episode resume progress',()=>{
  const requests=[],nextButton={disabled:true};
  const current={id:'online-tv-42-s2-e1',source:'current.m3u8',subtitleContext:{kind:'tv',tmdbId:42,imdbId:'tt1234567',season:2,episode:1},onlinePlayback:{providerId:'yzzy',lineId:'1'}};
  const player=Object.assign(Object.create(Player.prototype),{item:current,session:9,queue:[current],episodeQueueCache:{},episodeListRevision:0,episodeResolveRevision:0,
    checkEpisodeTrim(){return false;},options:{request(path,method,body,done){const request={path,method,body,done,abort(){this.aborted=true;}};requests.push(request);return request;}},
    root:{querySelector(selector){return selector==='[data-player-action="next"]'?nextButton:null;}}});
  player.loadEpisodeSeason(2,false);
  assert.equal(requests[0].path,'/api/catalog/tv/42/season/2');
  requests[0].done(null,{episodes:[{episode_number:2,name:'第二集',air_date:'2026-01-02'},{episode_number:1,name:'第一集',air_date:'2026-01-01'}]});
  assert.deepEqual(player.queue.map(item=>item.onlineEpisodeNumber),[1,2]);assert.equal(nextButton.disabled,false);
  assert.equal(requests[1].path,'/api/catalog/tv/42/progress?season=2&imdbId=tt1234567');
  requests[1].done(null,{episodes:{'2':{position:450,duration:900,completed:false}}});
  assert.equal(player.queue[1].position,450);assert.equal(player.episodeMenuChoices[1].duration,900);
});
test('a late season-list response resumes autoplay after the current episode ends',()=>{
  const item={id:'online-tv-42-s1-e1',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:1}};
  const queue=[item,{id:'online-tv-42-s1-e2',onlinePlayback:{providerId:'vidrock',lineId:'Nova'}}];
  let selected=null;
  const player=Object.assign(Object.create(Player.prototype),{item,queue,model:{phase:'ended'},episodeAdvancePending:{season:1,automatic:true,ended:true},episodeQueueCache:{1:{queue,progressLoaded:true}},
    prefs:()=>({autoNext:true}),selectQueueItem:(next,items,automatic)=>{selected={next,items,automatic};}});
  player.advanceAfterEpisodeLoad(1,item);
  assert.equal(selected.next.id,'online-tv-42-s1-e2');assert.equal(selected.items,queue);assert.equal(selected.automatic,true);
  assert.equal(player.episodeAdvancePending,null);
});
test('season-boundary autoplay waits for confirmed progress and preserves the selected source route',()=>{
  const current={id:'online-tv-42-s1-e8',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:8},onlinePlayback:{providerId:'hexa',lineId:'delta',languageCode:'en'}};
  const first={id:'online-tv-42-s2-e1',onlineEpisodeNumber:1,completed:true,onlinePlayback:current.onlinePlayback};
  const resume={id:'online-tv-42-s2-e2',onlineEpisodeNumber:2,position:240,completed:false,onlinePlayback:current.onlinePlayback};
  let selected;
  const player=Object.assign(Object.create(Player.prototype),{item:current,model:{phase:'ended'},episodeAdvancePending:{season:2,automatic:true,ended:true},
    episodeQueueCache:{2:{queue:[first,resume],progressLoaded:false}},prefs:()=>({autoNext:true}),nextEpisodeSeason:()=>null,
    selectQueueItem:(item,queue,automatic)=>{selected={item,queue,automatic};}});
  player.advanceAfterEpisodeLoad(2,current);assert.equal(selected,undefined);
  player.episodeQueueCache[2].progressLoaded=true;player.advanceAfterEpisodeLoad(2,current);
  assert.equal(selected.item,resume);assert.equal(selected.item.position,240);assert.equal(selected.item.onlinePlayback.lineId,'delta');assert.equal(selected.automatic,true);
  assert.equal(player.episodeAdvancePending,null);
});
test('movie episode picker contains exactly the selected movie',()=>{
  const player=Object.assign(Object.create(Player.prototype),{item:{id:'online-movie-603',title:'星际穿越',subtitleContext:{kind:'movie',displayTitle:'星际穿越'},onlinePlayback:{}},
    episodeMenuChoices:[],episodeMenuLoading:false,episodeMenuError:'',episodeMenuSeason:0,model:{position:0,duration:0},options:{escape:String}});
  const html=player.episodeMenuBody();
  assert.equal((html.match(/data-episode-choice=/g)||[]).length,1);assert.match(html,/星际穿越/);assert.match(html,/正在播放/);
});
test('saving a finished online episode updates the local season picker before the next progress read',()=>{
  const current={id:'online-tv-42-s1-e1',title:'剧集',subtitleContext:{kind:'tv',season:1,episode:1}};
  const queued={id:current.id},choice={id:current.id};let saved;
  const player=Object.assign(Object.create(Player.prototype),{item:current,queue:[queued],episodeMenuChoices:[choice],model:{firstFrame:true,duration:600,position:600,phase:'ended'},
    options:{save:value=>{saved=value;}}});
  player.save(true);
  for(const entry of [current,queued,choice]){assert.equal(entry.completed,true);assert.equal(entry.position,600);assert.equal(entry.duration,600);}
  assert.equal(saved.completed,true);
});
test('actual video dimensions format as a resolution and stay absent until known', () => {
  assert.equal(M.formatResolution(1920, 1080), '1920 × 1080');
  assert.equal(M.formatResolution(3840, 2160), '3840 × 2160');
  assert.equal(M.formatResolution(0, 1080), '');
  assert.equal(M.formatResolution(NaN, 1080), '');
  assert.equal(M.videoSubheading('TMDB · 2026', ''), 'TMDB · 2026');
  assert.equal(M.videoSubheading('TMDB · 2026', '1920 × 1080'), 'TMDB · 2026 · 视频 1920 × 1080');
});
test('native video-size events update the player subheading from decoded dimensions', () => {
  const heading = { textContent: '' };
  const player = Object.create(Player.prototype);
  Object.assign(player, {
    item: { meta: 'TMDB · 2026' },
    root: { querySelector: selector => selector === '[data-player-subheading]' ? heading : null },
    overlay: { resize() {}, videoAspect: 0 }
  });
  player.event('video-size', JSON.stringify({ width: 1920, height: 1080 }));
  assert.equal(heading.textContent, 'TMDB · 2026 · 视频 1920 × 1080');
  assert.equal(player.overlay.videoAspect, 1920 / 1080);
});
test('WebVTT cue settings do not erase end times; overlaps survive seeking backwards', () => {
  const cues = S.parse('WEBVTT\n\nA\n00:01.000 --> 00:05.000 align:start position:20%\nLong\n\nB\n00:02.500 --> 00:03.000\nShort','vtt');
  const data = S.index(cues);
  assert.equal(S.active(data, 2.7), 'Long\nShort');
  assert.equal(S.active(data, 4), 'Long');
  assert.equal(S.active(data, 2.7), 'Long\nShort');
  assert.equal(S.active(data, 5), '');
});
test('ASS event Format controls parsing and dialogue keeps commas', () => {
  const cues = S.parse('[Script Info]\nTitle: test\n[Events]\nFormat: Start, End, Style, Text\nDialogue: 0:00:01.00,0:00:02.50,Default,{\\i1}Hello, world\\N中文','ass');
  assert.deepEqual(cues, [{start:1,end:2.5,text:'Hello, world\n中文'}]);
});
test('MicroDVD uses the file FPS and invalid cues are rejected', () => {
  assert.deepEqual(S.parse('{1}{1}30\n{30}{60}Hello|World','sub'), [{start:1,end:2,text:'Hello\nWorld'}]);
  assert.deepEqual(S.parse('1\n00:99:00,000 --> 00:00:06,000\ninvalid','srt'), []);
  const srt = S.parse('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<script>bad()</script><b>你好</b>','srt');
  assert.equal(srt[0].text, 'bad()你好');
  assert.equal(S.time('1:02:03.04'), 3723.04);
});
test('live embedded subtitle text is rendered and can be cleared', () => {
  const element = {
    querySelector(selector) {
      if (selector === '[data-subtitle-primary]') return this.primary;
      if (selector === '[data-subtitle-secondary]') return this.secondary;
      if (selector === 'canvas') return this.canvas;
      return null;
    },
    classList: { toggle() {} },
    style: {},
    clientWidth: 1280,
    clientHeight: 720,
    primary: { textContent: '' },
    secondary: { textContent: '' },
    canvas: { hidden: true, style: {} }
  };
  const overlay = new S.Overlay(element);
  overlay.set('00:00:01,000 --> 00:00:02,000\nexternal', 'srt', false);
  overlay.update(1.5);
  overlay.setLiveText('embedded', 'translated');
  assert.equal(element.primary.textContent, 'embedded');
  assert.equal(element.secondary.textContent, 'translated');
  overlay.clearLiveText();
  assert.equal(element.primary.textContent, 'external');
  assert.equal(element.secondary.textContent, '');
});

test('history only confirms playback after a real first frame and includes its TMDB identity',()=>{
 const saved=[],player=Object.create(Player.prototype);
 Object.assign(player,{item:{id:'resource:0',title:'影片',subtitleContext:{kind:'movie',tmdbId:42,score:8.4}},model:M.create(),options:{save:entry=>saved.push(entry)}});
 M.reduce(player.model,'duration',100);M.reduce(player.model,'time',15);player.save();assert.equal(saved.length,0);
 M.reduce(player.model,'first-frame');player.save();assert.equal(saved.length,1);assert.equal(saved[0].started,true);assert.equal(saved[0].subtitleContext.score,8.4);
});

test('confirmed playback saves a compact source snapshot for the exact resource',()=>{
 window.FlickMediaPresentation=require('./media-presentation.js');
 try {
  for(const item of [
   {id:'hash:2',title:'Film',torrentId:'hash',filename:'Film.1080p.WEB-DL.x264-NTb.mkv',sizeBytes:2*1073741824},
   {id:'online-movie-42',title:'Film',onlinePlayback:{providerName:'Hexa',lineName:'Alpha'},source:'https://private.test/token'}
  ]){
   const saves=[],player=Object.assign(Object.create(Player.prototype),{item,model:{firstFrame:true,duration:100,position:20,phase:'playing'},options:{save:entry=>saves.push(entry)}});
   player.save();assert.equal(saves.length,1);assert.deepEqual(saves[0].playbackSource,window.FlickMediaPresentation.playbackSource(item));
   assert.equal(saves[0].playbackSource,item.playbackSource);assert.doesNotMatch(JSON.stringify(saves[0].playbackSource),/https|token|magnet/);
  }
 } finally {delete window.FlickMediaPresentation;}
});

test('episode trim menu exposes absolute time, grouped actions, SVG mark icons and fixed footer', () => {
  const p=Object.assign(Object.create(Player.prototype),{menu:'episode-trim',android:true,model:{duration:1304},episodeTrimSettings:()=>({introEndSeconds:135,outroStartSeconds:0,skipIntro:true,skipOutro:false})});
  const body=p.episodeTrimMenuBody(),html=p.menuHTML('跳过片头片尾',body);
  assert.match(body,/episode-trim-value">02:15/);
  assert.match(body,/episode-trim-value">未设置/);
  assert.ok(body.indexOf('data-focus="episode-trim-outro-toggle"')<body.indexOf('data-focus="episode-trim-mark-intro"'));
  assert.match(body,/data-trim-field="introEndSeconds"/);assert.match(body,/data-trim-field="outroStartSeconds"/);
  assert.match(body,/data-focus="episode-trim-mark-intro"[\s\S]*?M4 12h14/);
  assert.match(body,/data-focus="episode-trim-mark-outro"[\s\S]*?M20 12H6/);
  assert.match(html,/<div class="menu-body episode-trim-scroll">[\s\S]*?<\/div><p class="episode-trim-footer">有下一集时自动切换，最后一集正常播完。<\/p>$/);
  p.model.duration=0;assert.match(p.episodeTrimMenuBody(),/data-focus="episode-trim-mark-intro"[^>]*disabled/);
});

test('smart skip requests only after a first frame; stale episode responses cannot paint or seek',()=>{
 const requests=[],seeks=[],p=Object.assign(Object.create(Player.prototype),{
  item:{subtitleContext:{kind:'tv',imdbId:'tt0012345',season:1,episode:1}},trimSeriesId:'42',
  session:1,model:{firstFrame:false,duration:1800,position:30,phase:'playing'},
  smartSkipState:{consumed:{},key:'',ranges:null},paintSmartSkip(){},seek(x){seeks.push(x)},
  options:{preferences:()=>({}),request(path,method,body,done){const r={path,done,abort(){this.aborted=true}};requests.push(r);return r;}}
 });
 p.updateSmartSkip();assert.equal(requests.length,0);
 p.model.firstFrame=true;p.updateSmartSkip();assert.equal(requests.length,1);
 p.model.duration=1801;p.updateSmartSkip();assert.equal(requests.length,1);
 p.cancelSmartSkip();assert.equal(requests[0].aborted,true);
 p.session=2;p.item.subtitleContext.episode=2;p.smartSkipState={consumed:{},key:'',ranges:null};
 p.updateSmartSkip();assert.equal(requests.length,2);
 requests[0].done(null,{intro:{start:10,end:100}});
 assert.equal(p.smartSkipActive(),null);
 requests[1].done(null,{intro:{start:10,end:90}});
 assert.deepEqual(p.smartSkipActive(),{kind:'intro',end:90,verified:false});
 assert.deepEqual(seeks,[]);
 assert.equal(p.applySmartSkip(),true);
 assert.deepEqual(seeks,[90]);
 assert.equal(p.applySmartSkip(),false);
});

test('smart automatic uses the existing seek path exactly once without suggestions and respects player state',()=>{
 const prefs={smartAutoSkip:true},seeks=[];
 const item={subtitleContext:{kind:'tv',imdbId:'tt0012345',season:1,episode:2}};
 const identity=require('./smart-skip.js').identity(item.subtitleContext,1800);
 const player=Object.assign(Object.create(Player.prototype),{item,trimSeriesId:'42',model:{firstFrame:true,phase:'playing',duration:1800,position:12},smartSkipState:{identity,ranges:{intro:{start:10,end:90,verified:true},outro:{start:1650,end:1800,verified:true}},consumed:{}},option:{},options:{preferences:()=>prefs},seek:(target,automatic)=>seeks.push([target,automatic])});
 assert.equal(player.smartSkipActive(),null,'auto mode hides prompt');
 player.scrub={};assert.equal(player.checkSmartAutoSkip(),false);player.scrub=null;
 player.seekPending={};assert.equal(player.checkSmartAutoSkip(),false);player.seekPending=null;
 player.menu='episode-trim';assert.equal(player.checkSmartAutoSkip(),false);player.menu='';
 assert.equal(player.checkSmartAutoSkip(),true);assert.deepEqual(seeks,[[90,true]]);
 assert.equal(player.checkSmartAutoSkip(),false);
 player.model.position=1651;assert.equal(player.checkSmartAutoSkip(),true);assert.deepEqual(seeks,[[90,true],[1799,true]]);
 assert.equal(player.checkSmartAutoSkip(),false);
});

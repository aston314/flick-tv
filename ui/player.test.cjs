const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('./player-model.js');
const S = require('./subtitles.js');
global.window = { FlickPlayerModel: M };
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
test('same-site episode resolution carries the chosen candidate and line, then opens only a matching-language result',()=>{
  const requests=[], opened=[], messages=[];
  const current={id:'online-tv-42-s1-e1',source:'e1.m3u8',subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:1},onlinePlayback:{providerId:'ffzy',providerName:'非凡',candidateId:'87',lineId:'2',lineName:'线路三',languageCode:'zh',language:'普通话'}};
  const queue=M.episodeQueue(current,1,[{episode_number:1,name:'一',air_date:'2026-10-01'},{episode_number:2,name:'二',air_date:'2026-10-08'}],new Date(2026,11,6));
  const player=Object.assign(Object.create(Player.prototype),{item:current,queue:queue.queue,session:7,model:{phase:'paused',paused:true},episodeResolvePending:false,
    render(){},open(item,nextQueue){opened.push({item,nextQueue});},options:{request(path,method,body,done){const req={path,method,body,done,abort(){this.aborted=true;}};requests.push(req);return req;},toast:message=>messages.push(message)}});
  player.resolveOnlineEpisode(queue.queue[1],queue.queue,false);
  assert.equal(requests[0].path,'/api/player/online');
  assert.deepEqual(requests[0].body,{kind:'tv',tmdbId:42,season:1,episode:2,provider:'ffzy',vodId:'87',lineId:'2'});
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

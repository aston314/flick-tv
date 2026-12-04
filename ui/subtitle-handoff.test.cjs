const test=require('node:test'),assert=require('node:assert/strict');
const Subs=require('./subtitles.js'),{Controller}=require('./translation.js');
global.window={FlickPlayerModel:require('./player-model.js'),FlickSubtitles:Subs,FlickSubtitleLanguage:require('./subtitle-language.js')};
global.document={};require('./player.js');const Player=window.FlickPlayer;
const native={id:1,sourceId:3,type:'sub',language:'en-us',lang_bcp47:'en-US',title:'American English [SDH]',codec:'subrip',image:false,selected:true};
const cached={id:3,uid:'111',language:'en-US',lang_bcp47:'en-US',title:'American English [SDH]',codec:'S_TEXT/UTF8',supported:true};
const cues=Array.from({length:6},(_,i)=>({start:10+i*5,end:14+i*5,text:'We should leave this place together before the others come back. '+i}));

function setup() {
 let now=1000;
 const calls=[],commands=[],primary={textContent:''},secondary={textContent:''},canvas={hidden:true,style:{}},text={style:{}};
 const overlay=new Subs.Overlay({querySelector:s=>s==='canvas'?canvas:s==='.subtitle-text'?text:s.includes('primary')?primary:secondary,classList:{toggle(){}},style:{}});
 const p=Object.assign(Object.create(Player.prototype),{
  native:true,item:{id:'film',torrentId:'a'.repeat(40),index:0},session:7,model:{position:12},subtitleOwner:'owner',menu:'',
  passiveTracks:[],journalTracks:[],subtitleTracks:[],nativeSubtitleTracks:[],rawNativeSubtitles:[],
  nativeSubtitleSelection:null,cachedSubtitleTrack:null,externalSubtitleActive:false,subtitleChosen:false,
  passiveRevision:-1,passivePollAt:0,autoSubtitleMetadataReady:false,subtitleName:'',overlay,
  options:{preferences:()=>({subtitleSize:28}),request(path,method,body,done){const r={path,method,body,done,aborted:false};calls.push(r);return{abort(){r.aborted=true;}};}},
  command:(...args)=>commands.push(args),refreshQualityMenu(){}
 });
 p.translator=new Controller({
  now:()=>now,
  request:p.options.request,update:(cues,mode)=>overlay.setTranslations(cues,mode),
  original:(cues,track)=>{if(p.cachedSubtitleTrack===track.id){overlay.setEmbedded(cues,track);overlay.update(p.model.position);}}
 });
 p.translator.configure('bilingual','zh');
 return {p,calls,commands,primary,secondary,advance(ms=1200){now+=ms;p.translator.tick(p.model.position);}};
}
function tracks(s) {
 s.p.event('tracks',JSON.stringify([native]));
 s.calls.find(c=>c.path==='/api/subtitles/tracks').done(null,{tracks:[native]});
}
function passive(s,body) {
 s.p.pollEmbedded(true);
 const r=s.calls.filter(c=>c.path.startsWith('/api/subtitles/embedded?')).at(-1);
 r.done(null,{documentId:'hash:0:session',revision:3,state:'ready',tracks:[cached],cues:[],...body});
 return r;
}

test('automatic native-first playback hands off to TorrServer, checks one row and translates an ahead batch',()=>{
 const s=setup();tracks(s);
 assert.equal(s.p.translator.document,'embedded:1');
 s.p.overlay.update(s.p.model.position);
 s.p.event('subtitle-cue',JSON.stringify({trackId:1,start:10,end:14,text:cues[0].text}));
 assert.equal(s.primary.textContent,cues[0].text);
 const first=passive(s);
 assert.match(first.path,/&track=0&/);
 assert.equal(s.p.cachedSubtitleTrack,3);
 assert.equal(s.p.nativeSubtitleSelection,null);
 assert.equal(s.p.autoSubtitleSelection.kind,'cached');
 assert.deepEqual(s.p.subtitleTracks.filter(t=>t.selected).map(t=>t.id),[3]);
 assert.equal(s.p.translator.document,'torrent:'+'a'.repeat(40)+':0:3');
 assert.equal(s.primary.textContent,cues[0].text,'handoff must not hide the current original');
 assert.equal(s.p.translator.cues[0].fallback,true);
 const restore=s.calls.find(c=>c.path==='/api/subtitles/translation-cache');
 restore.done(null,{tracks:[cached],cues:[]});
 const current=passive(s,{cues});
 assert.match(current.path,/&track=3&/);
 assert.equal(s.p.translator.cues.length,6);
 assert.ok(s.p.translator.cues.every(c=>!c.fallback));
 assert.equal(s.primary.textContent,cues[0].text);
 const translations=s.calls.filter(c=>c.path==='/api/subtitles/translate');
 assert.equal(translations.length,1);
 assert.equal(translations[0].body.cache.track.id,3);
 assert.equal(translations[0].body.cues.length,6);
 translations[0].done(null,{cues:translations[0].body.cues.map(c=>({id:c.id,text:'我们一起离开这里。'}))});
 assert.equal(s.secondary.textContent,'我们一起离开这里。');
 // Repeated native metadata must not restart translation or change selection.
 tracks(s);
 assert.equal(s.p.cachedSubtitleTrack,3);
 assert.equal(s.p.translator.cues.length,6);
 assert.deepEqual(s.p.subtitleTracks.filter(t=>t.selected).map(t=>t.id),[3]);
});

test('same-track handoff retains completed translations while cached timing replaces MPV timing',()=>{
 const s=setup();tracks(s);s.p.overlay.update(s.p.model.position);
 s.p.event('subtitle-cue',JSON.stringify({trackId:1,...cues[0]}));
 s.advance();
 const first=s.calls.find(c=>c.path==='/api/subtitles/translate');
 first.done(null,{cues:first.body.cues.map(c=>({id:c.id,text:'现在一起离开。'}))});
 assert.equal(s.secondary.textContent,'现在一起离开。');
 passive(s);
 assert.equal(s.primary.textContent,cues[0].text);
 assert.equal(s.secondary.textContent,'现在一起离开。');
 s.calls.find(c=>c.path==='/api/subtitles/translation-cache').done(null,{tracks:[cached],cues:[]});
 passive(s,{cues:[{...cues[0],start:10.01,end:14.01}]});
 assert.equal(s.p.translator.cues.length,1);
 assert.equal(s.p.translator.cues[0].fallback,undefined);
 assert.equal(s.secondary.textContent,'现在一起离开。');
 assert.equal(s.calls.filter(c=>c.path==='/api/subtitles/translate').length,1);
});

test('cached-first playback also selects the container track despite MPV having a smaller ID',()=>{
 const s=setup();
 passive(s);
 const document=s.p.translator.document;
 tracks(s);
 assert.equal(s.p.cachedSubtitleTrack,3);
 assert.equal(s.p.translator.document,document);
 assert.deepEqual(s.p.subtitleTracks.filter(t=>t.selected).map(t=>t.id),[3]);
 assert.equal(s.calls.filter(c=>c.path==='/api/subtitles/translation-cache').length,1);
});

test('native callbacks remain gap-only when cached originals already cover the same times',()=>{
 const s=setup();tracks(s);passive(s);
 s.calls.find(c=>c.path==='/api/subtitles/translation-cache').done(null,{tracks:[cached],cues:[]});
 passive(s,{cues});
 const generation=s.p.translator.generation;
 s.p.event('subtitle-buffer',JSON.stringify({trackId:1,token:s.p.fallbackToken,cues:[cues[0]]}));
 assert.equal(s.p.translator.cues.length,6);
 assert.ok(s.p.translator.cues.every(c=>!c.fallback));
 assert.equal(s.p.translator.generation,generation);
 assert.equal(s.calls.filter(c=>c.path==='/api/subtitles/translate').length,1);
 assert.equal(s.primary.textContent,cues[0].text);
 s.p.selectEmbeddedSubtitle('off',true);
 s.p.event('subtitle-cue',JSON.stringify({trackId:1,token:'stale',...cues[0]}));
 assert.equal(s.p.translator.cues.length,0);
 assert.equal(s.primary.textContent,'');
});

test('native first cue stays visible while TorrServer takes over translation with an ahead batch',()=>{
 const s=setup();tracks(s);
 s.p.overlay.update(12);
 s.p.event('subtitle-cue',JSON.stringify({trackId:1,...cues[0]}));
 s.p.event('subtitle-buffer',JSON.stringify({trackId:1,cues:[cues[0]]}));
 assert.equal(s.primary.textContent,cues[0].text);
 assert.equal(s.calls.filter(c=>c.path==='/api/subtitles/translate').length,0);
 s.advance(1000);
 assert.equal(s.calls.filter(c=>c.path==='/api/subtitles/translate').length,0);
 passive(s);
 s.calls.find(c=>c.path==='/api/subtitles/translation-cache').done(null,{tracks:[cached],cues:[]});
 passive(s,{cues});
 const requests=s.calls.filter(c=>c.path==='/api/subtitles/translate');
 assert.equal(requests.length,1);assert.equal(requests[0].body.cues.length,6);
 assert.ok(requests[0].body.cues.every(c=>!c.fallback));
 assert.equal(s.primary.textContent,cues[0].text);
});

test('unsupported containers release native translation from the cache handoff wait',()=>{
 const s=setup();tracks(s);
 s.p.event('subtitle-buffer',JSON.stringify({trackId:1,cues}));
 assert.equal(s.calls.filter(c=>c.path==='/api/subtitles/translate').length,0);
 passive(s,{state:'unsupported-container',tracks:[]});
 s.p.translator.tick(12);
 const requests=s.calls.filter(c=>c.path==='/api/subtitles/translate');
 assert.equal(requests.length,1);assert.equal(requests[0].body.cues.length,6);
});

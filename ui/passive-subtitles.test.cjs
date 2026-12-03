const test=require('node:test');
const assert=require('node:assert/strict');
global.window={FlickPlayerModel:require('./player-model.js'),FlickSubtitles:require('./subtitles.js'),FlickSubtitleLanguage:require('./subtitle-language.js')};
global.document={};require('./player.js');const Player=window.FlickPlayer;

function setup() {
 const requests=[],commands=[],resets=[],batches=[];
 const player=Object.assign(Object.create(Player.prototype),{
  item:{id:'film',torrentId:'a'.repeat(40),index:1},session:7,model:{position:1},passivePollAt:0,passiveTracks:[],
  nativeSubtitleTracks:[{id:9,image:false,language:'eng',codec:'subrip',selected:true},{id:10,image:true,language:'jpn'}],
  options:{preferences:()=>({subtitleSize:28}),request:(path,method,body,done)=>{const r={path,method,done,aborted:false};requests.push(r);return{abort(){r.aborted=true;}};}},
  command:(...args)=>commands.push(args),translator:{reset:(...args)=>resets.push(args),append:c=>batches.push(c),tick(){}},
  overlay:{delay:0,clear(){},configure(){},clearLiveText(){},update(){}},showMenu(){},
 });
 return {player,requests,commands,resets,batches};
}
const response={documentId:'hash:file:generation',revision:3,state:'ready',tracks:[{id:2,language:'eng',codec:'S_TEXT/UTF8',supported:true}],cues:[]};

test('torrent text subtitles use cache track identities and only the independent endpoint',()=>{
 const s=setup();s.player.pollEmbedded(true);assert.match(s.requests[0].path,/^\/api\/subtitles\/embedded\?hash=/);
 s.requests[0].done(null,response);assert.equal(s.player.cachedSubtitleTrack,2);
 assert.deepEqual(s.commands,[['subtitle',{id:-1,image:false}]]);
 assert.equal(s.resets[0][0],'torrent:'+'a'.repeat(40)+':1:2');assert.equal(s.resets[0][4].track.id,2);assert.equal(s.player.subtitleTracks[0].cached,true);
 assert.equal(s.player.subtitleTracks.length,2);assert.equal(s.player.subtitleTracks[1].image,true);
 s.player.pollEmbedded(true);assert.match(s.requests[1].path,/&track=2&position=1/);
 const cues=[{id:'2:100',start:1,end:3,text:'one'},{id:'2:200',start:1,end:4,text:'overlap'}];
 s.requests[1].done(null,{...response,cues});assert.deepEqual(s.player.overlay.original.cues,cues);assert.deepEqual(s.batches.at(-1),cues);
});

test('outstanding cache requests cannot overwrite a new player or manually selected PGS',()=>{
 const s=setup();s.player.pollEmbedded(true);const old=s.requests[0];s.player.session++;
 old.done(null,response);assert.equal(s.player.passiveDocument,undefined);
 const p=setup();p.player.passiveTracks=response.tracks;p.player.cachedSubtitleTrack=2;p.player.passiveDocument=response.documentId;
 p.player.pollEmbedded(true);p.player.cachedSubtitleTrack=null;p.player.subtitleChosen=true;p.player.externalSubtitleActive=false;
 p.requests[0].done(null,{...response,cues:[{start:1,end:2,text:'must not leak'}]});assert.equal(p.batches.length,0);
});

test('engine cache generation does not reset the stable translation identity',()=>{
 const s=setup();s.player.passiveTracks=response.tracks;s.player.cachedSubtitleTrack=2;s.player.passiveDocument='old';s.player.subtitleChosen=true;
 s.player.pollEmbedded(true);s.requests[0].done(null,{...response,cues:[{start:1,end:2,text:'new'}]});
 assert.equal(s.resets.length,0);assert.equal(s.batches.at(-1)[0].text,'new');
});

test('unchanged revisions do not clear originals or append the same subtitle batch',()=>{
 const s=setup();s.player.passiveTracks=response.tracks;s.player.cachedSubtitleTrack=2;s.player.passiveDocument=response.documentId;s.player.passiveRevision=3;s.player.subtitleChosen=true;
 s.player.overlay.original={cues:[{start:1,end:2,text:'keep'}]};s.player.pollEmbedded(true);
 assert.match(s.requests[0].path,/&revision=3$/);s.requests[0].done(null,{...response,unchanged:true});
 assert.equal(s.player.overlay.original.cues[0].text,'keep');assert.equal(s.batches.length,0);
});

test('cache ASS reconstruction preserves native timing, authored styles and commas',()=>{
 const S=window.FlickSubtitles;
 const track={codec:'S_TEXT/ASS',private:'[Script Info]\nPlayResY: 720\n[V4+ Styles]\nStyle: Default,Arial,28,&H00FF0000\n[Events]\nFormat: ignored'};
 const cues=[{start:61.125,end:63.75,text:'Hello\nworld, again',ass:'7,2,Default,,0,0,0,,Hello\\Nworld, again'}];
 const ass=S.embeddedASS(cues,track);assert.match(ass,/&H00FF0000/);assert.match(ass,/Dialogue: 2,0:01:01.13,0:01:03.75,Default,,0,0,0,,Hello\\Nworld, again/);
 const parsed=S.parse(ass,'ass');assert.equal(parsed[0].text,'Hello\nworld, again');
});

test('a recent persisted track can restore before the live torrent header arrives',()=>{
 const s=setup();s.player.nativeSubtitleTracks=[];s.player.restoreCachedTracks();
 s.requests[0].done(null,{tracks:response.tracks,lastTrackId:2,cues:[]});
 assert.equal(s.player.cachedSubtitleTrack,2);assert.equal(s.player.passiveTracks.length,0);assert.equal(s.player.journalTracks.length,1);assert.equal(s.resets[0][4].hash,'a'.repeat(40));
});

test('language refresh keeps the focused container track and menu scroll position',()=>{
 const Player=window.FlickPlayer;let focused='';
 const body={scrollTop:137};
 const panel={querySelector:selector=>selector==='.menu-body'?body:null};
 const p=Object.assign(Object.create(Player.prototype),{
  menu:'subtitles',nativeSubtitleTracks:[{id:1,sourceId:3}],passiveTracks:[{id:3}],
  root:{querySelector:()=>panel},options:{focus:id=>{focused=id;}},
  showMenu(name,refreshing){assert.equal(name,'subtitles');assert.equal(refreshing,true);},
 });
 global.document.activeElement={getAttribute:name=>name==='data-focus'?'embedded-subtitle-1':null};
 p.refreshSubtitleMenu();
 assert.equal(focused,'cached-subtitle-3');assert.equal(body.scrollTop,137);
});

test('journal discovery follows language priority but never overrides a manual subtitle-off choice',()=>{
 const automatic=setup();automatic.player.nativeSubtitleTracks=[{id:10,image:true,selected:true,language:'eng'}];
 automatic.player.restoreCachedTracks();automatic.requests[0].done(null,{tracks:response.tracks,lastTrackId:2,cues:[]});
 assert.equal(automatic.player.cachedSubtitleTrack,2);assert.equal(automatic.resets.length,1);
 const manual=setup();manual.player.subtitleChosen=true;manual.player.nativeSubtitleTracks=[{id:10,image:true,selected:true,language:'eng'}];
 manual.player.restoreCachedTracks();manual.requests[0].done(null,{tracks:response.tracks,lastTrackId:2,cues:[]});
 assert.equal(manual.player.cachedSubtitleTrack,undefined);assert.equal(manual.resets.length,0);
});

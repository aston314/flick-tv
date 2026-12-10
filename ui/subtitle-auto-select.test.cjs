const test=require('node:test');
const assert=require('node:assert/strict');
const Language=require('./subtitle-language.js');
global.window={FlickPlayerModel:require('./player-model.js'),FlickSubtitles:require('./subtitles.js'),FlickSubtitleLanguage:Language};
global.document={};
require('./player.js');
const Player=window.FlickPlayer;

test('automatic subtitle language priority is simplified Chinese, traditional Chinese, then English',()=>{
 const english={id:1,lang_bcp47:'en'};
 const traditional={id:2,lang_bcp47:'zh-Hant'};
 const simplified={id:3,lang_bcp47:'zh-Hans'};
 assert.equal(Language.preferred([english,traditional,simplified]),simplified);
 assert.equal(Language.preferred([english,traditional]),traditional);
 assert.equal(Language.preferred([english]),english);
 assert.equal(Language.preferred([{id:4,lang_bcp47:'fr'}]),null);
});

test('generic Chinese tracks use title hints and text tracks win ties over image subtitles',()=>{
 const simple={id:1,language:'chi',title:'CHS / 简体'};
 const traditional={id:2,language:'zho',title:'CHT / 繁体'};
 const english={id:3,language:'eng'};
 assert.equal(Language.preferred([traditional,english,simple]),simple);
 assert.equal(Language.preferred([{id:6,language:'zht'}]).id,6);
 const image={id:4,lang_bcp47:'zh-Hans',image:true};
 const text={id:5,lang_bcp47:'zh-Hans',image:false};
 assert.equal(Language.preferred([image,text]),text);
});

function setup(tracks) {
 const commands=[];
 const player=Object.assign(Object.create(Player.prototype),{
  item:{id:'film',torrentId:'a'.repeat(40),index:0},session:1,
  nativeSubtitleTracks:tracks||[],rawNativeSubtitles:[],subtitleTracks:tracks||[],
  passiveTracks:[],journalTracks:[],subtitleChosen:false,
  nativeSubtitleSelection:null,cachedSubtitleTrack:null,externalSubtitleActive:false,
  autoSubtitleMetadataReady:true,passiveState:'ready',model:{position:0},
  options:{preferences:()=>({subtitleSize:28})},
  command:(...args)=>commands.push(args),
  translator:{reset(){}},
  overlay:{clear(){},configure(){},update(){},visible:true},
  mergeSubtitleTracks(){},trackLabel:t=>t.lang_bcp47||t.language,
  subtitlePollAt:0
 });
 return {player,commands};
}

test('player automatic track selection uses the remembered language and keeps manual choices',()=>{
 const {player}=setup([{id:1,language:'chi',title:'简体'},{id:2,language:'eng'},{id:3,language:'jpn'}]);
 const prefs={subtitleSize:28,subtitleLanguages:'eng'};player.options.preferences=()=>prefs;
 player.autoSelectPreferredSubtitle();assert.equal(player.nativeSubtitleSelection,2);
 prefs.subtitleLanguages='jpn';player.autoSelectPreferredSubtitle();assert.equal(player.nativeSubtitleSelection,3);
 player.selectEmbeddedSubtitle(1,true);prefs.subtitleLanguages='eng';player.autoSelectPreferredSubtitle();assert.equal(player.nativeSubtitleSelection,1);
});

test('auto selection chooses the best track from native and cache inventories only once',()=>{
 const {player,commands}=setup([
  {id:1,lang_bcp47:'en',selected:true},
  {id:2,lang_bcp47:'zh-Hant'}
 ]);
 player.passiveTracks=[{id:4,lang_bcp47:'zh-Hans',language:'zh-Hans',supported:true}];
 player.autoSelectPreferredSubtitle();
 assert.equal(player.cachedSubtitleTrack,4);
 assert.deepEqual(commands,[['subtitle',{id:-1,image:false}]]);
 player.autoSelectPreferredSubtitle();
 assert.equal(commands.length,1);
});

test('a later better Chinese track can replace an earlier automatic English choice',()=>{
 const {player,commands}=setup([{id:1,lang_bcp47:'en'}]);
 player.autoSelectPreferredSubtitle();
 assert.equal(player.nativeSubtitleSelection,1);
 player.passiveTracks=[{id:4,lang_bcp47:'zh-Hans',supported:true}];
 player.autoSelectPreferredSubtitle();
 assert.equal(player.cachedSubtitleTrack,4);
 assert.deepEqual(commands[0],['subtitle',{id:1,image:false}]);
 assert.deepEqual(commands[1],['subtitle',{id:-1,image:false}]);
});

test('a manual track choice or manual subtitle-off is never replaced by metadata refresh',()=>{
 const {player,commands}=setup([{id:1,lang_bcp47:'en'},{id:2,lang_bcp47:'zh-Hans'}]);
 player.selectEmbeddedSubtitle(1,true);
 const count=commands.length;
 player.nativeSubtitleTracks=[{id:2,lang_bcp47:'zh-Hans'}];
 player.autoSelectPreferredSubtitle();
 assert.equal(player.nativeSubtitleSelection,1);
 assert.equal(commands.length,count);

 player.selectEmbeddedSubtitle('off',true);
 const offCount=commands.length;
 player.passiveTracks=[{id:4,lang_bcp47:'zh-Hans',supported:true}];
 player.autoSelectPreferredSubtitle();
 assert.equal(player.nativeSubtitleSelection,-1);
 assert.equal(commands.length,offCount);
});

test('when available track metadata has no Chinese or English track, auto selection turns subtitles off',()=>{
 const {player,commands}=setup([{id:1,lang_bcp47:'fr',selected:true}]);
 player.autoSelectPreferredSubtitle();
 assert.equal(player.nativeSubtitleSelection,-1);
 assert.deepEqual(commands,[['subtitle',{id:-1,image:false}]]);
});

test('native and container track numbers cannot make the same English subtitle stay on MPV',()=>{
 const native={id:1,sourceId:3,lang_bcp47:'en-US',language:'en-us',codec:'subrip',title:'English SDH'};
 const cached={id:3,lang_bcp47:'en-US',language:'en-US',codec:'S_TEXT/UTF8',title:'English SDH',supported:true};
 const {player}=setup([native]);
 player.rawNativeSubtitles=[native];
 player.autoSelectPreferredSubtitle();
 assert.equal(player.nativeSubtitleSelection,1);
 player.passiveTracks=[cached];
 player.autoSelectPreferredSubtitle();
 assert.equal(player.cachedSubtitleTrack,3);
 assert.equal(player.autoSubtitleSelection.kind,'cached');
});

test('equal subtitle preferences use cached text even when its container ID is larger',()=>{
 const native={id:1,sourceId:3,lang_bcp47:'en',codec:'subrip'};
 const {player}=setup([native]);
 player.rawNativeSubtitles=[native];
 player.passiveTracks=[{id:3,lang_bcp47:'en',codec:'S_TEXT/UTF8',supported:true}];
 player.autoSelectPreferredSubtitle();
 assert.equal(player.cachedSubtitleTrack,3);
});

test('an exact same-track match uses cached text even before its language/default metadata is normalized',()=>{
 const native={id:1,sourceId:3,lang_bcp47:'en',codec:'subrip',default:true};
 const {player}=setup([native]);
 player.rawNativeSubtitles=[native];
 player.autoSelectPreferredSubtitle();
 player.passiveTracks=[{id:3,language:'und',codec:'S_TEXT/UTF8',supported:true}];
 player.autoSelectPreferredSubtitle();
 assert.equal(player.cachedSubtitleTrack,3);
 assert.equal(player.autoSubtitleSelection.kind,'cached');
});

test('a manual native choice adopts the same cached track without changing the chosen language',()=>{
 const native={id:1,sourceId:3,lang_bcp47:'en',codec:'subrip'};
 const {player}=setup([native]);
 player.rawNativeSubtitles=[native];
 player.selectEmbeddedSubtitle(1,true);
 player.passiveTracks=[
  {id:3,lang_bcp47:'en',codec:'S_TEXT/UTF8',supported:true},
  {id:4,lang_bcp47:'zh-Hans',codec:'S_TEXT/UTF8',supported:true}
 ];
 player.autoSelectPreferredSubtitle();
 assert.equal(player.cachedSubtitleTrack,3);
 assert.equal(player.subtitleChosen,true);
 assert.equal(player.autoSubtitleSelection,null);
 player.autoSelectPreferredSubtitle();
 assert.equal(player.cachedSubtitleTrack,3);
});

test('merged cached rows retain the selected native track checkmark during metadata handoff',()=>{
 const native={id:1,sourceId:3,lang_bcp47:'en',codec:'subrip',selected:true};
 const {player}=setup([native]);
 player.rawNativeSubtitles=[native];
 player.nativeSubtitleSelection=1;
 player.passiveTracks=[{id:3,lang_bcp47:'en',codec:'S_TEXT/UTF8',supported:true}];
 player.mergeSubtitleTracks=Player.prototype.mergeSubtitleTracks;
 player.mergeSubtitleTracks();
 assert.equal(player.subtitleTracks.length,1);
 assert.equal(player.subtitleTracks[0].id,3);
 assert.equal(player.subtitleTracks[0].selected,true);
 player.nativeSubtitleSelection=-1;
 player.mergeSubtitleTracks();
 assert.equal(player.subtitleTracks[0].selected,false);
});

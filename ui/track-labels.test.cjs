const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const Labels=require('./track-labels.js');
const french={track_id:7,id:7,lang_bcp47:'fr',lang_name:'法语',lang_native:'français',lang_english:'French',display_title:'',codec_name:'PGS',is_forced:true,sort_priority:4};

test('language labels follow interface locale while retaining flags and stable identity',()=>{
 assert.equal(Labels.label(french,'zh-Hans'),'法语 [强制] [PGS]');
 assert.equal(Labels.label(french,'en'),'French [Forced] [PGS]');
 assert.equal(Labels.label(french,'ja'),'フランス語 [強制] [PGS]');
 assert.equal(Labels.label({...french,lang_bcp47:'und',lang_raw:'und'},'en'),'und [Forced] [PGS]');
 assert.equal(Labels.label({...french,lang_bcp47:'und',lang_raw:'und',display_title:'导演评论'},'zh-Hans'),'导演评论 [强制] [PGS]');
 assert.equal(Labels.label({id:12,lang_bcp47:'und',lang_raw:'',title:'',codec_name:'SRT'},'zh-Hans'),'字幕轨道 12 [SRT]');
 assert.equal(Labels.label({id:12,track_id:12,lang_bcp47:'und',lang_raw:'und',sample_state:'waiting',duplicate_index:1,codec_name:'SRT'},'zh-Hans'),'字幕轨道 12 [SRT]');
 assert.equal(Labels.label({id:12,track_id:12,lang_bcp47:'en',lang_raw:'und',language_source:'content',sample_state:'identified',sample_line:'We should leave now.',codec_name:'SRT'},'zh-Hans'),'英语（识别） [SRT]');
 assert.equal(Labels.preview({sample_state:'waiting'},'zh-Hans'),'等待字幕内容');
 assert.equal(Labels.preview({sample_line:'This is a subtitle preview that is longer than twenty-five characters.'},'en'),'Subtitle preview: This is a subtitle previe…');
 assert.equal(Labels.label({...french,lang_bcp47:'zh-Hans',duplicate_index:2,display_title:'特效双语',codec_name:'ASS',is_forced:false},'zh-Hant'),'簡體中文 · 特效双语 #2 [ASS]');
 const ordered=Labels.ordered([french,{...french,id:9,track_id:9,sort_priority:0}]);assert.deepEqual(ordered.map(t=>t.id),[9,7]);assert.equal(french.id,7);
});

test('old WebViews without Intl.DisplayNames use server-provided locale names',()=>{
 const context={module:{exports:{}},Intl:{},document:{documentElement:{lang:'ja'}}};vm.createContext(context);vm.runInContext(fs.readFileSync(require.resolve('./track-labels.js'),'utf8'),context);
 const labels=context.module.exports;
 assert.equal(labels.label({...french,lang_name:'フランス語'},'ja'),'フランス語 [強制] [PGS]');
 assert.equal(labels.label({...french,lang_bcp47:'bad!'},'ja'),'法语 [強制] [PGS]');
 context.Intl={DisplayNames:function(){throw new Error('unsupported locale');}};
 assert.equal(labels.label(french,'fr'),'法语 [Forcés] [PGS]');
});

test('label code runs on ES5-era WebViews without modern collections',()=>{
 const context={window:{Intl:{},document:{documentElement:{lang:'zh-CN'}}},Map:undefined,Set:undefined,Promise:undefined,Intl:undefined};vm.createContext(context);
 vm.runInContext(fs.readFileSync(require.resolve('./track-labels.js'),'utf8'),context);
 assert.equal(context.window.FlickTrackLabels.label(french,'zh-CN'),'法语 [强制] [PGS]');
});

test('native label callbacks ignore previous sessions and retain source IDs',()=>{
 global.window={FlickPlayerModel:require('./player-model.js'),FlickTrackLabels:Labels};global.document={documentElement:{lang:'zh-CN'}};require('./player.js');
 const Player=window.FlickPlayer;let callback,aborted=0;
 const p=Object.assign(Object.create(Player.prototype),{session:1,item:{id:'film',torrentId:'hash'},rawNativeSubtitles:[{id:7,language:'fre',image:true}],passiveTracks:[],options:{request:(path,method,body,done)=>{assert.equal(path,'/api/subtitles/tracks');assert.equal(body.locale,'zh-CN');callback=done;return{abort(){aborted++;}};}},refreshSubtitleMenu(){}});
 p.normalizeNativeTracks();p.session=2;callback(null,{tracks:[french]});assert.equal(p.nativeSubtitleTracks,undefined);
 p.normalizeNativeTracks();callback(null,{tracks:[{...french,image:true,selected:true}]});assert.equal(p.subtitleTracks[0].id,7);assert.equal(p.subtitleTracks[0].image,true);assert.equal(aborted,1);
});

test('a metadata refresh cannot restore a subtitle the user has turned off',()=>{
 const Player=window.FlickPlayer;
 const p=Object.assign(Object.create(Player.prototype),{item:{id:'film',torrentId:'hash'},options:{},nativeSubtitleSelection:-1,passiveTracks:[],nativeSubtitleTracks:[{...french,image:true,selected:true}]});
 p.mergeSubtitleTracks();assert.equal(p.subtitleTracks[0].selected,false);assert.equal(p.nativeSubtitleTracks[0].selected,true);
 p.nativeSubtitleSelection=7;p.mergeSubtitleTracks();assert.equal(p.subtitleTracks[0].selected,true);
 p.externalSubtitleActive=true;p.mergeSubtitleTracks();assert.equal(p.subtitleTracks[0].selected,false);
});

test('a late formatter response cannot restore tracks after the adapter reports none',()=>{
 const Player=window.FlickPlayer;let done,aborted=0;
 const p=Object.assign(Object.create(Player.prototype),{item:{id:'film'},session:1,rawNativeSubtitles:[{id:7}],options:{request:(path,method,body,callback)=>{done=callback;return{abort(){aborted++;}};}}});
 p.normalizeNativeTracks();p.rawNativeSubtitles=[];p.nativeSubtitleTracks=[];p.normalizeNativeTracks();
 done(null,{tracks:[french]});assert.deepEqual(p.nativeSubtitleTracks,[]);assert.equal(p.trackRequest,null);assert.equal(aborted,1);
});

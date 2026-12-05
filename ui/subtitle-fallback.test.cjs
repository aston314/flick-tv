const test=require('node:test'),assert=require('node:assert/strict');
const Subs=require('./subtitles.js'),{Controller}=require('./translation.js');
global.window={FlickPlayerModel:require('./player-model.js'),FlickSubtitles:Subs,FlickSubtitleLanguage:require('./subtitle-language.js')};
global.document={};require('./player.js');const Player=window.FlickPlayer;
const track={id:3,language:'en',title:'English',codec:'S_TEXT/UTF8',supported:true};
function setup(mode='off') {
 let now=1000;
 const calls=[],commands=[],primary={textContent:''},secondary={textContent:''},canvas={hidden:true,style:{}},text={style:{}};
 const overlay=new Subs.Overlay({querySelector:s=>s==='canvas'?canvas:s==='.subtitle-text'?text:s.includes('primary')?primary:secondary,classList:{toggle(){}},style:{}});
 const player=Object.assign(Object.create(Player.prototype),{native:true,item:{id:'film',torrentId:'a'.repeat(40),index:0},session:7,subtitleOwner:'owner',model:{position:12},passiveTracks:[track],journalTracks:[],nativeSubtitleTracks:[],rawNativeSubtitles:[{id:1,sourceId:3,type:'sub',language:'eng',title:'English',codec:'subrip'}],overlay,options:{preferences:()=>({subtitleSize:28})},command:(...args)=>commands.push(args)});
 player.translator=new Controller({now:()=>now,request:(path,method,body,done)=>{const call={path,body,done,aborted:false};calls.push(call);return {abort(){call.aborted=true;}};},update:(cues,mode)=>overlay.setTranslations(cues,mode)});
 player.translator.configure(mode,'zh');player.selectCachedSubtitle(3);calls[0].done(null,{cues:[],tracks:[track]});return {player,overlay,primary,secondary,canvas,calls,commands,advance(ms=1200){now+=ms;player.translator.tick(player.model.position);}};
}
function live(s,text='We should leave now, come with me.',start=10,end=14,token=s.player.fallbackToken) {s.player.event('subtitle-cue',JSON.stringify({trackId:1,token,start,end,text}));}

test('reselecting the current cache track preserves its fallback token, visible original and in-flight translation',()=>{
 const s=setup('bilingual');live(s);s.advance();
 const request=s.calls[1],token=s.player.fallbackToken,document=s.player.translator.document;
 s.player.selectCachedSubtitle(3,true);
 assert.equal(s.commands.length,1);assert.equal(s.player.fallbackToken,token);assert.equal(s.player.translator.document,document);
 assert.equal(request.aborted,false);assert.equal(s.calls.length,2);assert.equal(s.primary.textContent,'We should leave now, come with me.');
 assert.equal(s.player.subtitleChosen,true);assert.equal(s.player.autoSubtitleSelection,null);
 s.overlay.visible=false;s.overlay.update(12);assert.equal(s.primary.textContent,'');
 s.player.selectCachedSubtitle(3,true);assert.equal(s.overlay.visible,true);assert.equal(s.primary.textContent,'We should leave now, come with me.');assert.equal(s.commands.length,1);
 request.done(null,{cues:request.body.cues.map(c=>({id:c.id,text:'我们走吧。'}))});assert.equal(s.secondary.textContent,'我们走吧。');
 s.player.passiveTracks.push({...track,id:4,language:'zh-Hans'});
 s.player.rawNativeSubtitles.push({id:2,sourceId:4,codec:'subrip'});
 s.player.selectCachedSubtitle(4,true);assert.equal(s.commands.length,2);assert.notEqual(s.player.fallbackToken,token);assert.equal(s.primary.textContent,'');
 live(s,'Wrong old selection',10,14,token);assert.equal(s.primary.textContent,'');
});

test('missing passive cues display MPV originals with translation disabled, pending, or failed',()=>{
 for(const mode of ['off','bilingual','translated']) {
  const s=setup(mode);assert.deepEqual(s.commands[0],['subtitle',{id:1,image:false,token:s.player.fallbackToken}]);
  live(s);assert.equal(s.primary.textContent,'We should leave now, come with me.');assert.equal(s.secondary.textContent,'');
  assert.equal(s.player.translator.document,'torrent:'+'a'.repeat(40)+':0:3');
  if(mode==='off')assert.equal(s.calls.length,1);
  else {assert.equal(s.calls.length,1,'native originals must not immediately start a single-cue request');s.advance();assert.equal(s.calls[1].path,'/api/subtitles/translate');s.calls[1].done(new Error('offline'));assert.equal(s.primary.textContent,'We should leave now, come with me.');}
 }
});

test('authoritative timing corrections reuse an in-flight translation for identical fallback text',()=>{
 const s=setup('bilingual');live(s);s.advance();const old=s.calls[1];
 s.player.translator.append([{start:10.01,end:14.01,text:'We should leave now, come with me.'}]);
 s.overlay.setEmbedded(s.player.translator.cues,track);s.overlay.update(12);
 assert.equal(old.aborted,false);assert.equal(s.player.translator.cues.length,1);assert.equal(s.player.translator.cues[0].fallback,undefined);
 old.done(null,{cues:old.body.cues.map(c=>({id:c.id,text:'继续前进'}))});assert.equal(s.secondary.textContent,'继续前进');
 live(s);assert.equal(s.player.translator.cues.length,1);
});

test('overlapping fallback text is not reused when the passive cue has different words',()=>{
 const s=setup('bilingual');live(s);s.advance();const old=s.calls[1];
 s.player.translator.append([{start:10.01,end:14.01,text:'We should go now.'}]);
 assert.equal(old.aborted,true);assert.equal(s.player.translator.cues.length,1);
 assert.equal(s.player.translator.cues[0].text,'We should go now.');
});

test('same-language SDH tracks match container identity, and ambiguous old adapters are never guessed',()=>{
 const s=setup();s.player.rawNativeSubtitles.push({id:2,sourceId:4,language:'en',title:'English',codec:'subrip'});
 assert.equal(s.player.nativeForCachedSubtitle(track).id,1);
 s.player.rawNativeSubtitles.forEach(t=>delete t.sourceId);assert.equal(s.player.nativeForCachedSubtitle(track),null);
 const partial={...track,title:'Special'};s.player.rawNativeSubtitles[1].title='Special';assert.equal(s.player.nativeForCachedSubtitle(partial).id,2);
});

test('fallback buffers are accepted before translation is enabled and cannot refill after track switch, seek, or off',()=>{
 const s=setup(),token=s.player.fallbackToken;
 s.player.event('subtitle-buffer',JSON.stringify({trackId:1,token,cues:[{start:10,end:14,text:'First line'}]}));assert.equal(s.primary.textContent,'First line');
 s.player.fallbackToken='new-selection';live(s,'Wrong old track',10,14,token);assert.equal(s.primary.textContent,'First line');
 s.player.model.position=100;s.player.overlay.update(100);live(s,'Old seek position',10,14);assert.equal(s.primary.textContent,'');
 live(s,'Current line',99,103);assert.equal(s.primary.textContent,'Current line');
 s.player.cachedSubtitleTrack=null;s.player.externalSubtitleActive=false;s.player.nativeSubtitleSelection=-1;live(s,'Must stay off',99,103);assert.equal(s.primary.textContent,'Current line');
 assert.ok(s.calls.every(c=>c.path==='/api/subtitles/translation-cache')); // disk archive only
});

test('partially overlapping cached cues take priority without deleting the fallback tail',()=>{
 const s=setup();live(s,'Long MPV line',10,14);
 s.player.translator.append([{start:10,end:12,text:'Go line'}]);s.overlay.setEmbedded(s.player.translator.cues,track);
 s.overlay.update(11);assert.equal(s.primary.textContent,'Go line');
 s.overlay.update(13);assert.equal(s.primary.textContent,'Long MPV line');
});

test('ASS originals fall back to text while the renderer initializes, and plain gap cues remain visible',()=>{
 const s=setup(),original=[{start:10,end:14,text:'Authored ASS',ass:'1,0,Default,,0,0,0,,Authored ASS'}];
 s.overlay.setEmbedded(original,{codec:'S_TEXT/ASS'});s.overlay.renderer={setCurrentTime(){}};s.overlay.assReady=false;s.overlay.update(12);assert.equal(s.primary.textContent,'Authored ASS');
 s.overlay.assReady=true;s.overlay.update(12);assert.equal(s.primary.textContent,'');assert.equal(s.canvas.style.visibility,'visible');
 s.overlay.setEmbedded(original.concat([{start:20,end:24,text:'MPV fills this gap'}]),{codec:'S_TEXT/ASS'});s.overlay.update(22);assert.equal(s.primary.textContent,'MPV fills this gap');assert.equal(s.canvas.style.visibility,'hidden');
});

test('cached ahead translation proceeds while native future cues wait as gap fillers',()=>{
 const s=setup('bilingual');
 const future={start:40,end:44,text:'Only the native decoder has this future sentence yet.'};
 s.player.event('subtitle-buffer',JSON.stringify({trackId:1,token:s.player.fallbackToken,cues:[future]}));
 s.advance(5000);
 assert.equal(s.calls.length,1,'far ahead native cues must not displace cache batches');
 const ahead=Array.from({length:6},(_,i)=>({start:15+i*3,end:17+i*3,text:'We should leave this place together before the others come back. '+i}));
 s.player.translator.append(ahead);s.player.translator.tick(12);
 assert.equal(s.calls[1].body.cues.length,6);assert.ok(s.calls[1].body.cues.every(c=>!c.fallback));
 s.calls[1].done(null,{cues:s.calls[1].body.cues.map(c=>({id:c.id,text:'我们一起走吧。'}))});
 s.player.model.position=36;s.player.translator.tick(36);
 assert.equal(s.calls[2].body.cues.length,1);assert.equal(s.calls[2].body.cues[0].fallback,true);
});

test('repeated native polls cannot restart the bounded grace period or leak observation keys',()=>{
 const s=setup('bilingual');live(s);s.advance(1000);live(s);
 assert.equal(s.calls.length,1);s.advance(200);
 assert.equal(s.calls.length,2,'a real current gap must eventually translate');
 s.player.translator.append([{start:10.01,end:14.01,text:'We should leave now, come with me.'}]);
 assert.deepEqual(s.player.translator.fallbackSeen,{});
 s.player.translator.close();assert.deepEqual(s.player.translator.fallbackSeen,{});
});

const test = require('node:test');
const assert = require('node:assert/strict');
const {Controller,normalized} = require('./translation.js');
const Subs = require('./subtitles.js');

function setup(cues, rolling=false, source='eng', target='zh', mode='bilingual') {
  const calls=[],updates=[];
  const controller=new Controller({request:(path,method,body,done)=>{
    const call={path,body,done,aborted:false};calls.push(call);return {abort(){call.aborted=true;}};
  },update:(cues,mode)=>updates.push({cues,mode})});
  controller.reset('subtitle:test',cues,source,rolling);
  controller.configure(mode,target);
  return {controller,calls,updates};
}
const cues = Array.from({length:30},(_,i)=>({start:i*4,end:i*4+3,text:'Line '+i}));
function succeed(call) {call.done(null,{cues:call.body.cues.map(c=>({id:c.id,text:'译文 '+c.text}))});}

test('eight cues share one request with IDs and no timestamps; results retain exact timing',()=>{
  const {controller,calls,updates}=setup(cues);
  assert.equal(calls.length,1);assert.equal(calls[0].body.cues.length,8);
  assert.deepEqual(Object.keys(calls[0].body.cues[0]),['id','text']);
  controller.tick(2);assert.equal(calls.length,1);
  succeed(calls[0]);
  assert.deepEqual(updates.at(-1).cues[5],{start:20,end:23,text:'译文 Line 5'});
  controller.tick(2);assert.equal(calls.length,2);assert.equal(calls[1].body.cues[0].text,'Line 8');
});

test('a downloaded subtitle keeps JSON translations while scrubbing without dispatching or publishing',()=>{
  const {controller,calls,updates}=setup(cues);
  const request=calls[0],first=request.body.cues[0];
  const before=updates.length;
  controller.suspend();controller.tick(20);
  assert.equal(calls.length,1);
  assert.equal(request.aborted,false);
  succeed(request);
  assert.equal(controller.results[first.id],'译文 '+first.text);
  assert.equal(updates.length,before);
  controller.resume(20);
  assert.ok(updates.at(-1).cues.some(c=>c.text==='译文 '+first.text));
  assert.equal(controller.suspended,false);
});

test('seeking cancels irrelevant work and prioritizes the new position; stale results are ignored',()=>{
  const {controller,calls,updates}=setup(cues);
  controller.seek(80);assert.equal(calls[0].aborted,true);assert.equal(calls[1].body.cues[0].text,'Line 20');
  const count=updates.length;succeed(calls[0]);assert.equal(updates.length,count);
  succeed(calls[1]);assert.equal(updates.at(-1).cues[0].start,80);
  controller.seek(0);assert.equal(calls[2].body.cues[0].text,'Line 0');
});

test('changing track, target, disabling and closing cancel requests and cannot leak old translations',()=>{
  const {controller,calls,updates}=setup(cues);
  controller.reset('other',cues,'jpn');succeed(calls[0]);assert.equal(updates.at(-1).cues.length,0);
  controller.tick(0);controller.configure('bilingual','en');assert.equal(calls[1].aborted,true);
  succeed(calls[1]);assert.equal(updates.at(-1).cues.length,0);
  controller.configure('off','en');assert.equal(calls[2].aborted,true);
  controller.configure('bilingual','en');controller.close();assert.equal(calls[3].aborted,true);
  succeed(calls[3]);assert.equal(controller.document,'');assert.deepEqual(controller.results,{});
});

test('malformed mappings never publish partial results; 429 respects backoff without a retry storm',()=>{
  const {controller,calls,updates}=setup(cues);
  calls[0].done(null,{cues:[{id:'wrong',text:'wrong'}]});assert.equal(updates.at(-1).cues.length,0);
  controller.tick(0);assert.equal(calls.length,2,'imminent failed cues receive one expedited retry');
  calls[1].done(Object.assign(new Error('busy'),{status:429,retryAfter:120}));
  assert.ok(controller.retryAt>Date.now()+119000);assert.match(controller.status(),/服务繁忙/);
  controller.tick(0);assert.equal(calls.length,2);
  controller.retry();assert.equal(calls.length,2,'manual retry cannot bypass shared rate limits');
});

test('rolling embedded cues deduplicate by time/text and remain bounded; bitmap sources issue no request',()=>{
  const {controller,calls}=setup([],true);assert.equal(calls.length,0);
  controller.append(cues.slice(0,10));controller.append(cues.slice(2,8));assert.equal(controller.cues.length,10);
  controller.tick(0);assert.equal(calls.length,1);
  controller.reset('',[]);controller.tick(0);assert.equal(calls.length,1);
  controller.reset('large',[],'auto',true);
  controller.append(Array.from({length:4000},(_,i)=>({start:i,end:i+1,text:'cue '+i})));assert.equal(controller.cues.length,3000);
  const same=normalized([{start:1,end:2,text:'hi'}]);assert.equal(same[0].id,normalized([{start:1,end:2,text:'hi'}])[0].id);
});

const chinese=['我们现在就出发，大家一起去寻找新的家园。','这是一个很美丽的地方，我们明天一起去看看。','如果没有遇到你，我不会知道这个世界有多精彩。'];
const traditional=['我們現在就出發，大家一起去尋找新的家園。','這是一個很美麗的地方，我們明天一起去看看。','如果沒有遇到你，我不會知道這個世界有多精彩。'];
const english=['Hello everyone, welcome to our beautiful home.','The journey begins when everyone is finally ready.','We should remember this wonderful evening together for the rest of our lives.'];
function timed(lines,offset=0) {return lines.map((text,i)=>({start:offset+i*4,end:offset+i*4+3,text}));}

test('Chinese aliases and both scripts skip all API calls and keep user mode enabled',()=>{
  for(const source of ['ZH','zh-TW','zh_Hant','cmn','chi','zho','zht']) for(const target of ['zh','zh-TW']) {
    const {controller,calls,updates}=setup(timed(traditional),false,source,target,'translated');
    assert.equal(calls.length,0,source+' -> '+target);assert.equal(controller.mode,'translated');
    assert.equal(updates.at(-1).mode,'off');assert.deepEqual(updates.at(-1).cues,[]);
    assert.match(controller.status(),/当前字幕已是中文，无需翻译/);
    controller.tick(1);assert.equal(calls.length,0);
  }
  for(const source of ['en','eng','en-US','EN_gb']) {
    const {calls,controller}=setup(timed(english),false,source,'en');
    assert.equal(calls.length,0);assert.match(controller.status(),/英语，无需翻译/);
  }
});

test('unknown downloaded scripts use bounded natural-order samples, not playback queue order',()=>{
  for(const lines of [chinese,traditional]) {
    const {calls,controller}=setup(timed(lines),false,'auto');
    assert.equal(calls.length,0);assert.equal(controller.inspector.dominant,'zh');
  }
  const lines=timed(chinese).concat(timed(english,100));
  const {controller,calls}=setup(lines,false,'auto');assert.equal(calls.length,1);
  assert.equal(controller.sameLanguage,true,'current Chinese window stays original while future English prefetches');
  controller.seek(100);assert.equal(calls.length,1);assert.deepEqual(calls[0].body.cues.map(c=>c.text),english);
  controller.seek(0);assert.equal(calls[0].aborted,true);assert.equal(calls.length,2);
  assert.deepEqual(calls[1].body.cues.map(c=>c.text),english,'returning to a Chinese scene may prefetch later foreign dialogue');
});

test('Japanese Han/kana and short unknown cues never silently become Chinese',()=>{
  for(const [source,lines] of [
    ['jpn',['今日はいい天気ですね。一緒に出かけましょう。','明日はみんなで映画を見に行きます。']],
    ['jpn',['東京都新宿区西新宿二丁目八番一号']],
    ['auto',['你好','Hello','谢谢']]
  ]) {
    const {calls}=setup(timed(lines),false,source);assert.equal(calls.length,1);assert.equal(calls[0].body.cues.length,lines.length);
  }
  const {calls}=setup(timed(['今日はいい天気ですね。一緒に出かけましょう。']),false,'chi');
  assert.equal(calls.length,1);assert.equal(calls[0].body.sourceLanguage,'auto');
});

test('mixed and existing bilingual cues only send foreign text, even with incorrect metadata',()=>{
  const bilingual=chinese[0]+'\n'+english[0];
  const {calls}=setup(timed([...chinese,bilingual,...english]),false,'chi');
  assert.equal(calls.length,1);assert.deepEqual(calls[0].body.cues.map(c=>c.text),english);
  assert.equal(calls[0].body.sourceLanguage,'auto');
  const minority=setup(timed([...english,chinese[0]]),false,'eng');
  assert.deepEqual(minority.calls[0].body.cues.map(c=>c.text),english);
});

test('rolling detection cancels unnecessary requests; new foreign cues still translate',()=>{
  const short='这是我们共同的美好家园';
  const {controller,calls,updates}=setup(timed([short]),true,'auto');assert.equal(calls.length,1);
  controller.append(timed(chinese,4));assert.equal(calls[0].aborted,true);assert.equal(controller.sameLanguage,true);
  const count=updates.length;succeed(calls[0]);assert.equal(updates.length,count);
  controller.append(timed([english[0]],20));controller.tick(0);
  assert.equal(calls.length,2);assert.deepEqual(calls[1].body.cues.map(c=>c.text),[english[0]]);
});

test('unknown short rolling dialogue needs multiple independent groups before skipping',()=>{
  const lines=['你为什么来这里','我也不知道啊','我们赶紧离开吧','他们已经发现了','我去那边看看','你先在这等我','一定要小心点','我明白你的意思','回家以后再说吧'];
  const {controller,calls}=setup(timed(lines.slice(0,1)),true,'auto');assert.equal(calls.length,1);
  controller.append(timed(lines.slice(1),4));assert.equal(controller.inspector.dominant,'zh');
  assert.equal(controller.sameLanguage,true);assert.equal(calls[0].aborted,true);
});

test('subtitle and target switches reevaluate without losing mode or accepting stale translations',()=>{
  const {controller,calls,updates}=setup(timed(chinese),true,'zho');assert.equal(calls.length,0);
  controller.reset('foreign',timed(english),'eng',true);controller.tick(0);assert.equal(calls.length,1);
  controller.configure('bilingual','en');assert.equal(calls[0].aborted,true);assert.equal(controller.sameLanguage,true);
  const count=updates.length;succeed(calls[0]);assert.equal(updates.length,count);
  controller.configure('bilingual','zh');assert.equal(calls.length,2);
  controller.reset('Chinese again',timed(traditional),'zht');assert.equal(calls[1].aborted,true);
  assert.equal(controller.mode,'bilingual');assert.equal(controller.sameLanguage,true);
  assert.equal(updates.at(-1).mode,'off');
});

test('language samples ignore duplicate credits and a minority does not pass a floor threshold',()=>{
  const Language=require('./subtitle-language.js');
  const inspector=new Language.Inspector('auto');
  inspector.sample(timed(['字幕由测试字幕组翻译制作，仅供学习交流。',...english.slice(0,2),chinese[0]]));
  assert.equal(inspector.dominant,'');
  inspector.sample(timed(Array(30).fill(chinese[0])));assert.equal(inspector.dominant,'');
  assert.equal(Language.family('yue'),'yue');assert.equal(Language.family('zh-HK'),'zh');
});

test('bundled browser scripts run without modern collection globals or array includes',()=>{
  const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
  const sandbox={window:{},Symbol:undefined,Map:undefined,Set:undefined};vm.createContext(sandbox);
  vm.runInContext('Array.prototype.includes=undefined;',sandbox);
  for(const name of ['vendor/franc/franc.js','subtitle-language.js','translation.js']) vm.runInContext(fs.readFileSync(path.join(__dirname,name),'utf8'),sandbox);
  const controller=new sandbox.window.FlickTranslation.Controller({update(){},request(){assert.fail('same language must stay offline');}});
  controller.reset('legacy',timed(traditional),'zht');controller.configure('translated','zh');
  assert.equal(controller.sameLanguage,true);
});

function overlay(){
  const primary={textContent:''},secondary={textContent:''},canvas={hidden:true,style:{}};
  const o=new Subs.Overlay({querySelector:s=>s==='canvas'?canvas:s.includes('primary')?primary:secondary,classList:{toggle(){}},style:{} });
  return {o,primary,secondary,canvas};
}
test('same-language bilingual and translated-only both retain one original caption without a blank layer',()=>{
  for(const mode of ['bilingual','translated']) {
    const {o,primary,secondary}=overlay();o.set('1\n00:00:01,000 --> 00:00:05,000\n'+traditional[0],'srt');o.update(2);
    const controller=new Controller({request(){assert.fail('same-language must stay offline');},update:(cues,mode)=>o.setTranslations(cues,mode)});
    controller.reset('Chinese',timed(traditional),'zht');controller.configure(mode,'zh');
    assert.equal(primary.textContent,traditional[0]);assert.equal(secondary.textContent,'');assert.equal(o.mode,'off');
  }
});
test('live original text survives translation updates and translated-only falls back until ready',()=>{
  const {o,primary,secondary}=overlay();o.setLiveText('Original');o.update(3);
  o.setTranslations([{start:1,end:5,text:'译文'}],'bilingual');assert.equal(primary.textContent,'Original');assert.equal(secondary.textContent,'译文');
  o.setTranslations([{start:1,end:5,text:'译文'}],'translated');assert.equal(primary.textContent,'译文');assert.equal(secondary.textContent,'');
  o.update(6);assert.equal(primary.textContent,'Original');
  o.setTranslations([],'off');assert.equal(primary.textContent,'Original');assert.equal(o.liveActive,true);
});
test('seeking cannot pair an old native cue with a translation at the new time',()=>{
  const {o,primary,secondary}=overlay();o.setLiveText('Old native cue','',18,21);o.update(19);
  o.setTranslations([{start:1,end:4,text:'新位置译文'}],'bilingual');o.update(2);
  assert.equal(primary.textContent,'');assert.equal(secondary.textContent,'新位置译文');
  o.setLiveText('New native cue','',1,4);assert.equal(primary.textContent,'New native cue');
});
test('downloaded ASS/SRT timed overlays apply the same delay to originals and translations',()=>{
  const {o,primary,secondary}=overlay();o.set('1\n00:00:01,000 --> 00:00:03,000\nHello\n','srt');
  o.setTranslations([{start:1,end:3,text:'你好'}],'bilingual');o.delay=2;o.update(2.5);
  assert.equal(primary.textContent,'');assert.equal(secondary.textContent,'');
  o.update(3.5);assert.equal(primary.textContent,'Hello');assert.equal(secondary.textContent,'你好');
  o.visible=false;o.update(4);assert.equal(primary.textContent,'');assert.equal(secondary.textContent,'');
});
test('ASS layout rebuild preserves authored color/events and reserves space for bilingual captions',()=>{
  const source='[V4+ Styles]\nFormat: Name, Fontsize, PrimaryColour, Alignment, MarginV\nStyle: Default,42,&H0000FFFF,2,40\n[Events]\nDialogue: 0,0:00:00.00,0:00:06.00,Default,,0,0,0,,{\\i1}A journey begins.{\\i0}';
  const layout=Subs.layoutASS(source,245,1.5);
  assert.match(layout,/Default,63,&H0000FFFF,2,245/);assert.equal(layout.split('[Events]')[1],source.split('[Events]')[1]);
  const {o}=overlay();let resets=0;o.element.clientHeight=720;o.element.clientWidth=1280;
  o.renderer={setTrack(){resets++;},setCurrentTime(){}};o.assReady=true;o.assSource=source;o.assApplied=source;o.playResY=720;
  o.mode='bilingual';o.layoutStyles();o.layoutStyles();assert.equal(resets,1);
  o.mode='off';o.layoutStyles();assert.equal(resets,2);
});
test('swapping bilingual order preserves cue identity and keeps ASS and DOM captions apart',()=>{
  const {o,primary,secondary}=overlay();const classes={};o.element.classList.toggle=(name,value)=>classes[name]=value;
  o.text={style:{}};o.set('1\n00:00:01,000 --> 00:00:05,000\nOriginal','srt');o.update(2);
  o.setTranslations([{start:1,end:5,text:'译文'}],'bilingual');o.setOrder('translation-first');
  assert.equal(classes['translation-first'],true);assert.equal(primary.textContent,'Original');assert.equal(secondary.textContent,'译文');
  o.renderer={setCurrentTime(){}};o.assReady=true;o.update(2);assert.equal(o.text.style.paddingBottom,'50.4px');
  o.setOrder('original-first');assert.equal(classes['translation-first'],false);assert.equal(o.text.style.paddingBottom,'0px');
  o.setOrder('translation-first');o.setTranslations([{start:1,end:5,text:'译文'}],'translated');assert.equal(o.text.style.paddingBottom,'0px');assert.equal(primary.textContent,'译文');
});

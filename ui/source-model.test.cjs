const test=require('node:test');
const assert=require('node:assert/strict');
const S=require('./source-model.js');
test('media tags use explicit filename tokens in picture/audio order and keep only the specific HDR variant',()=>{
 assert.deepEqual(S.mediaTags({filename:'Film.2160p.DV.HDR10+.DDP5.1.Atmos.HEVC.WEB-DL'}),['DV','HDR10+','Atmos','DDP5.1']);
 assert.deepEqual(S.mediaTags({title:'Film.DoVi.HDR10.DDP.7.1.ATMOS'}),['DV','HDR10','Atmos','DDP7.1']);
 assert.deepEqual(S.mediaTags({filename:'Film.Dolby.Vision.HDR10Plus.HDR10.HDR.Atmos.Atmos.DDP5.1.DDP5.1'}),['DV','HDR10+','Atmos','DDP5.1']);
 assert.deepEqual(S.mediaTags({filename:'Film.HDR.DDP-2-0'}),['HDR','DDP2.0']);
});
test('media tags skip language tokens, partial words and unlabelled channel or quality metadata',()=>{
 for(const filename of ['Film.DVD.DVDRip.HDTV.Atmospheric.DDP51','Film.iT.iTA-ENG.HEVC.WEB-DL','Film.5.1.2160p','Film.HDR10+Extra']){
  assert.deepEqual(S.mediaTags({filename,audio:'5.1',quality:'2160p'}),[],filename);
 }
 assert.deepEqual(S.mediaTags({filename:'Film.1080p',title:'A provider description mentioning HDR'}),[],'a real filename takes precedence over provider descriptions');
 assert.deepEqual(S.mediaTags({}),[]);assert.deepEqual(S.mediaTags(null),[]);
});
test('movie results group by descending quality then seeders',()=>{
 const rows=[{quality:'720p',seeders:20},{quality:'2160p',seeders:1},{quality:'1080p',seeders:3},{quality:'1080p',seeders:8}];
 const groups=S.group(rows,'movie',{});assert.deepEqual(groups.map(g=>g.label),['2160p','1080p','720p']);assert.equal(groups[1].items[0].seeders,8);
});
test('episode selection retains matching season packs and filters releases',()=>{
 const rows=[{season:1,episode:2,quality:'1080p',codec:'HEVC'},{season:1,episode:3,quality:'1080p'},{season:1,episode:0,pack:true,quality:'1080p',codec:'HEVC'},{season:2,episode:2,quality:'1080p'}];
 const groups=S.group(rows,'tv',{season:'1',episode:'2',codec:'HEVC'});assert.equal(groups.length,2);assert.equal(groups[0].items[0].episode,2);assert.equal(groups[1].items[0].pack,true);
});
test('merged provider badges remain filterable and quality options are ordered',()=>{
 const rows=[{quality:'720p',provider:'YTS',providers:['YTS','1337x']},{quality:'2160p',provider:'1337x'}];
 assert.equal(S.group(rows,'movie',{provider:'1337x'}).length,2);assert.deepEqual(S.options(rows,'quality'),['2160p','720p']);
});
test('source identity accepts canonical, uppercase, encoded and base32 magnets',()=>{
 const hex='08ada5a7a6183aae1e09d831df6748d566095a10';
 assert.equal(S.hash({hash:hex.toUpperCase()}),hex);
 assert.equal(S.hash({magnet:'magnet:?xt=urn%3Abtih%3A'+hex}),hex);
 assert.equal(S.hash({hash:'BCW2LJ5GDA5K4HQJ3AY56Z2I2VTASWQQ'}),hex);
 assert.equal(S.hash({magnet:'magnet:?xt=not-a-hash'}),'');
});
test('progress stays with exact resource and episode, while season packs identify the latest watched episode',()=>{
 const a='a'.repeat(40),b='b'.repeat(40),entries={};
 entries[a]=[{season:2,episode:4,progress:.9,position:2700,updatedAt:1},{season:2,episode:5,progress:.4,position:1200,updatedAt:2}];
 const item={hash:a,season:2,episode:5};
 assert.deepEqual(S.playback(item,entries,'tv'),{percent:40,label:'已观看 40% · 20 分钟'});
 assert.equal(S.playback({...item,hash:b},entries,'tv'),null);
 assert.equal(S.playback({...item,episode:6},entries,'tv'),null);
 assert.match(S.playback({hash:a,season:2,pack:true},entries,'tv').label,/第 5 集/);
 assert.equal(S.playback({hash:a,season:2,pack:true},entries,'tv',{season:2,episode:4}).percent,90);
 assert.equal(S.playback({hash:a,episode:4},entries,'tv',{season:0,episode:4}),null);
 entries[b]=[{completed:true,progress:.93,position:2800,updatedAt:1}];
 assert.deepEqual(S.playback({hash:b},entries,'movie'),{percent:100,label:'已看完'});
});
test('resume shortcuts use all fetched results, exact resource progress and current episode, sorted by recent playback',()=>{
 const a='a'.repeat(40),b='b'.repeat(40),c='c'.repeat(40);
 const items=[
  {hash:a,quality:'1080p',size:'2 GB',season:2,episode:4},
  {hash:b,quality:'2160p',size:'8 GB',season:2,episode:4},
  {hash:c,quality:'720p',size:'1 GB',season:2,episode:5},
  {hash:a,quality:'720p',size:'2 GB',season:2,episode:4}
 ];
 const entries={
  [a]:[{season:2,episode:4,position:600,duration:1200,progress:.5,updatedAt:30}],
  [b]:[{season:2,episode:4,position:300,duration:1200,progress:.25,updatedAt:50}],
  [c]:[{season:2,episode:4,position:900,duration:1200,progress:.75,updatedAt:90}]
 };
 const resume=S.resumeCandidates(items,entries,'tv',{season:2,episode:4});
 assert.deepEqual(resume.map(x=>x.hash),[b,a]);
 assert.deepEqual(resume.map(x=>x.progress),[25,50]);
 assert.equal(resume[0].item.quality,'2160p');
 assert.equal(S.resumeCandidates(items,entries,'tv',{season:3,episode:4}).length,0);
});

test('whole-series packs are a separate whole-show group, never shown as an exact episode',()=>{
 const items=[{hash:'a'.repeat(40),season:1,episode:2},{hash:'b'.repeat(40),season:1,pack:true},{hash:'c'.repeat(40),pack:true,seriesPack:true}];
 const m=require('./source-model.js');
 assert.equal(m.group(items,'tv',{season:'1',episode:'2',order:'asc'}).flatMap(g=>g.items).length,2);
 assert.equal(m.group(items,'tv',{season:'all',episode:'all',order:'asc'}).at(-1).label,'多季 / 全剧合集');
 assert.deepEqual(m.options(items,'season'),['1']);
 assert.equal(m.group(items,'tv',{season:'all',episode:'2',order:'asc'}).some(g=>g.seriesPack),false);
});

test('provider presentation shows concise distinct states and does not mistake an empty result for an outage',()=>{
 const m=require('./source-model.js');
 assert.deepEqual(m.providerPresentation({loading:true,revision:1}),{tone:'loading',label:'正在搜索',detail:''});
 assert.deepEqual(m.providerPresentation({loading:true,revision:2}),{tone:'loading',label:'重新搜索中',detail:''});
 assert.deepEqual(m.providerPresentation({items:[],error:'搜索超时，请重试此来源',code:'timeout'}),{tone:'error',label:'搜索超时',detail:''});
 assert.equal(m.providerPresentation({items:[{}],error:'连接失败，请重试此来源',code:'connection'}).label,'连接失败 · 保留上次结果');
 assert.equal(m.providerPresentation({items:[],error:'服务返回 HTTP 503'}).label,'服务异常 · HTTP 503');
 assert.equal(m.providerPresentation({items:[],error:'响应中断',code:'incomplete'}).label,'响应不完整');
 assert.equal(m.providerPresentation({items:[],error:'未知问题'}).detail,'未知问题');
 assert.deepEqual(m.providerPresentation({items:[],error:null}),{tone:'empty',label:'无匹配结果',detail:''});
 assert.deepEqual(m.providerPresentation({items:[{},{}],partial:true,message:'部分分页未加载'}),{tone:'partial',label:'2 个 · 部分结果',detail:'部分分页未加载'});
 assert.equal(m.providerPresentation({items:[{},{}]}).label,'2 个资源');
});

test('empty torrent panel distinguishes loading, complete outage, partial outage and genuine no-match',()=>{
 const m=require('./source-model.js');
 assert.equal(m.emptySearchPresentation({loading:true,providers:[{status:'loading'}]}).tone,'loading');
 assert.equal(m.emptySearchPresentation({providers:[{status:'error'},{status:'error'}]}).title,'种子来源暂不可用');
 assert.equal(m.emptySearchPresentation({providers:[{status:'ok'},{status:'error'}]}).title,'部分来源暂不可用');
 assert.equal(m.emptySearchPresentation({providers:[{status:'partial'}]}).tone,'partial');
 assert.equal(m.emptySearchPresentation({providers:[{status:'ok'}],items:[{}]}).title,'当前筛选没有结果');
 assert.equal(m.emptySearchPresentation({providers:[{status:'ok'}],items:[]}).title,'没有找到匹配的种子');
});

test('camera release warnings are independent of original resolution and ordinary quality filters',()=>{
 const M=require('./source-model');
 const originals=[
  {hash:'a'.repeat(40),quality:'1080p',sourceCapture:'HDCAM',seeders:3,provider:'Custom'},
  {hash:'b'.repeat(40),quality:'1080p',sourceCapture:'',release:'WEB-DL',seeders:25,provider:'YTS'},
  {hash:'c'.repeat(40),quality:'480p',sourceCapture:'',seeders:1,provider:'API Bay'},
  {hash:'d'.repeat(40),quality:'1080p',sourceCapture:'TC',seeders:4,provider:'Torrentio'},
  {hash:'e'.repeat(40),quality:'720p',sourceCapture:'DVDSCR',seeders:2,provider:'API Bay'}
 ];
 assert.equal(M.captureLabel(originals[0]).label,'枪版');
 assert.equal(M.captureLabel(originals[1]),null);
 assert.equal(M.captureLabel(originals[2]),null,'480p already has its existing resolution label');
 assert.equal(M.captureLabel(originals[3]).label,'TC转制');
 assert.equal(M.captureLabel(originals[4]).label,'DVDSCR审片版');
 assert.equal(M.captureLabel({quality:'其他',sourceCapture:'unknown'}),null);
 assert.equal(M.captureLabel({quality:'1080p',sourceCapture:'TS'}),null,'bare TS is ambiguous');
 assert.equal(M.captureLabel({quality:'1080p',sourceCapture:'TELESYNC'}).label,'枪版');
 const rows=M.group(originals,'movie',{});
 assert.equal(rows[0].quality,'1080p');
 assert.deepEqual(rows[0].items.map(row=>row.hash),[originals[1].hash,originals[3].hash,originals[0].hash]);
 assert.deepEqual(M.options(originals,'release'),M.options(originals.map(x=>({...x,sourceCapture:''})),'release'));
});
test('same-hash capture conflicts are suppressed without rewriting observed counts',()=>{
 const M=require('./source-model'),hash='f'.repeat(40);
 const cam={hash,sourceCapture:'HDCAM',quality:'1080p',provider:'Custom',seeders:5,counts:{basis:'observed',seeders:5,peers:2},peers:2};
 const digital={hash,release:'WEB-DL',quality:'1080p',provider:'Other',seeders:90};
 const merged=M.merge([[cam],[digital]],'movie')[0];
 assert.equal(M.captureLabel(merged),null);assert.equal(merged.seeders,5);assert.equal(merged.peers,2);
 assert.equal(merged.counts,cam.counts);
});

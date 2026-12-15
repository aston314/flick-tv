const test=require('node:test'),assert=require('node:assert/strict');
global.window={FlickPlayerModel:require('./player-model.js')};global.document={documentElement:{classList:{remove(){}}}};require('./player.js');const Player=window.FlickPlayer;

test('repeated episode switches abort requests and drop all subtitle/media references',()=>{
 let aborted=0,closed=0,cleared=0;const requests=[];
 const p=Object.assign(Object.create(Player.prototype),{session:0,menuGeneration:0,native:false,root:{hidden:false,classList:{remove(){}},innerHTML:''},options:{request:(path,method,body,done)=>{requests.push({path,method});done();},closed(){},focus(){}},clearScrub(){},save(){}});
 for(let i=0;i<40;i++) {
  p.item={id:'episode-'+i,torrentId:'hash-'+i};p.passiveDocument='hash-file-generation';p.subtitleOwner='owner-'+i;
  p.passiveRequest={abort(){aborted++;}};p.trackRequest={abort(){aborted++;}};p.journalRequest={abort(){aborted++;}};
  p.translator={close(){closed++;}};p.overlay={clear(){cleared++;}};
  p.nativeTracksSnapshot='previous tracks';p.chaptersSnapshot='previous chapters';
  for(const key of ['passiveTracks','journalTracks','passiveUnsupported','rawNativeSubtitles','nativeSubtitleTracks','subtitleTracks','downloadedSubtitles','audioTracks','chapters'])p[key]=[{text:'old episode'}];
  p.close(true,{torrentId:'hash-'+(i+1)});
  assert.equal(p.item,null);assert.equal(p.translator,null);assert.equal(p.overlay,null);assert.equal(p.passiveRequest,null);assert.equal(p.trackRequest,null);assert.equal(p.journalRequest,null);assert.equal(p.subtitleOwner,'');
  assert.equal(p.nativeTracksSnapshot,null);assert.equal(p.chaptersSnapshot,null);
  for(const key of ['passiveTracks','journalTracks','passiveUnsupported','rawNativeSubtitles','nativeSubtitleTracks','subtitleTracks','downloadedSubtitles','audioTracks','chapters'])assert.deepEqual(p[key],[]);
 }
 assert.equal(aborted,120);assert.equal(closed,40);assert.equal(cleared,40);
 assert.equal(requests.filter(r=>r.path.endsWith('/release')).length,40);
 assert.equal(requests.filter(r=>r.method==='DELETE'&&r.path.includes('&owner=owner-')).length,40);
});

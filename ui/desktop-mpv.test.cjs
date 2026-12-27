const test=require('node:test'),assert=require('node:assert/strict');
const {useNative,Coordinator}=require('./desktop-mpv.js');
test('desktop native route is torrent-only; Android bridge remains unchanged',()=>{
 const android={openSourceSession(){}};
 assert.equal(useNative(true,{torrentId:'a'},android),true);
 assert.equal(useNative(true,{onlinePlayback:{}},android),false);
 assert.equal(useNative(false,{onlinePlayback:{}},android),true);
 assert.equal(useNative(false,{torrentId:'a'},null),false);
});
test('desktop bridge serializes open, subtitle, close and next session',async()=>{
 const calls=[],events=[],release=[];
 let complete;
 const host={
  DesktopMPVOpen(source,id,at){calls.push(['open',source,id,at]);if(id==='1')return new Promise(r=>complete=r);},
  DesktopMPVCommand(id,name,value){calls.push(['command',id,name,value]);},
  DesktopMPVClose(id,hash){calls.push(['close',id,hash]);}
 };
 const c=new Coordinator(host,(...args)=>events.push(args),h=>release.push(h));
 const a=c.bridge(1),b=c.bridge(2);
 a.openSourceSession('/api/torrent/media/a?index=2','test','1',20);
 a.playerCommand('subtitle','{"id":2,"image":false}');
 a.closeSourceAndRelease('a');
 b.openSourceSession('/api/torrent/media/b?index=1','test','2',0);
 await Promise.resolve();assert.equal(calls.length,1);complete();
 await c.tail;
 assert.deepEqual(calls.map(c=>[c[0],c[0]==='open'?c[2]:c[1]]),[['open','1'],['command','1'],['close','1'],['open','2']]);
 assert.deepEqual(events,[]);assert.deepEqual(release,[]);
});
test('missing native library reports failure and releases unowned preparation',async()=>{
 const events=[],released=[];
 const c=new Coordinator(null,(...e)=>events.push(e),h=>released.push(h));
 const b=c.bridge(3);
 b.openSourceSession('/api/torrent/media/hash?index=0','test','3',0);
 b.closeSourceAndRelease('hash');await c.tail;
 assert.equal(events[0][0],'failed');assert.equal(events[0][2],'3');assert.deepEqual(released,['hash']);
});

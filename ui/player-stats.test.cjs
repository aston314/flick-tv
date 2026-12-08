const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('./player-model.js');
global.window = { FlickPlayerModel: Model };
global.document = {};
require('./player.js');
const Player = window.FlickPlayer;

function harness() {
  const calls = [], commands = [], node = { textContent: '', hidden: true, tone: '',
    getAttribute() { return this.tone; }, setAttribute(k,v) { this.tone=v; } };
  const p = Object.assign(Object.create(Player.prototype), {
    root: { querySelector: () => node }, item: { torrentId: 'hash', index: 2 }, session: 1,
    model: Object.assign(Model.create(), { position: 10, phase: 'playing', firstFrame: true }),
    native: true, options: { request(path, method, body, done) {
      const call = { path, method, done, aborted: false, abort() { this.aborted=true; } };
      calls.push(call); return call;
    } }, command(...args) { commands.push(args); }
  });
  return {p,calls,commands,node};
}

test('torrent telemetry samples at most once a second with one bounded request', () => {
  const {p,calls,commands,node} = harness(), now = Date.now();
  p.pollStreamStats(now); p.pollStreamStats(now+250); p.pollStreamStats(now+999);
  assert.equal(calls.length,1); assert.equal(commands.length,1);
  assert.equal(calls[0].path,'/api/torrent/hash/stats?index=2');
  assert.equal(calls[0].timeout,2000);
  p.pollStreamStats(now+1000);
  assert.equal(calls.length,1,'a slow request must not create overlapping polls');
  calls[0].done(null,{torrentId:'hash',fileIndex:2,downloadBytesPerSecond:6800000});
  p.event('buffer-status',JSON.stringify({positionSeconds:10,bufferSeconds:95}));
  assert.equal(node.textContent,' · 下载 6.8 MB/s · 缓冲 01:35');
  assert.equal(node.tone,'good');
});

test('full player cache stays green at zero download; unknown or expired telemetry is not invented', () => {
  const {p,node} = harness(), now=Date.now();
  p.streamStats={speed:0,speedAt:now,buffer:35,bufferAt:now};
  p.paintStreamStats(); assert.equal(node.tone,'good'); assert.match(node.textContent,/0 B\/s/);
  p.model.phase='buffering';p.paintStreamStats();assert.equal(node.tone,'stalled');
  p.model.phase='playing';p.streamStats.buffer=3;p.paintStreamStats();assert.equal(node.tone,'low');
  p.streamStats.buffer=null;p.paintStreamStats();assert.match(node.textContent,/缓冲 —$/);assert.equal(node.tone,'');
  p.streamStats.speedAt=now-4000;p.paintStreamStats();assert.equal(node.hidden,true);
});

test('pause, scrubbing, hidden controls and close cancel telemetry and discard late source responses', () => {
  for (const stop of ['pause','scrub','hidden','close','seek']) {
    const {p,calls,node}=harness(),now=Date.now();p.pollStreamStats(now);
    if(stop==='pause')p.model.paused=true;
    if(stop==='scrub')p.scrub={position:100};
    if(stop==='hidden')p.hiddenControls=true;
    if(stop==='seek')p.seekPending={position:100};
    if(stop==='close'){p.resetStreamStats();p.item=null;p.session++;}
    p.pollStreamStats(now+1000);
    assert.equal(calls[0].aborted,true,stop);
    calls[0].done(null,{torrentId:'hash',fileIndex:2,downloadBytesPerSecond:5000000});
    assert.equal(p.streamStats,null,stop);assert.equal(node.hidden,true,stop);
  }
  const {p,calls}=harness();p.pollStreamStats(Date.now());p.session++;
  calls[0].done(null,{torrentId:'hash',fileIndex:2,downloadBytesPerSecond:5000000});
  assert.equal(p.streamStats.speed,null);
});

test('browser buffering counts only the range containing the playhead and old seek snapshots are ignored', () => {
  const {p,node}=harness(),now=Date.now();
  p.native=false;p.video={readyState:3,currentTime:10,buffered:{length:2,start:i=>[0,100][i],end:i=>[40,150][i]}};
  p.pollStreamStats(now);
  assert.equal(p.streamStats.buffer,30);
  p.event('buffer-status',JSON.stringify({positionSeconds:90,bufferSeconds:60}));
  assert.equal(p.streamStats.buffer,30);
  p.video.currentTime=80;p.pollStreamStats(now+1000);
  assert.equal(p.streamStats.buffer,0,'a disconnected buffered region is not forward buffer');
  p.streamStats.bufferAt=Date.now()-4000;p.streamStats.speed=null;p.paintStreamStats();
  assert.equal(node.hidden,true);
});

test('torrent metadata names the file size and leaves other source names alone', () => {
  assert.equal(Model.videoSubheading('Torrent · 1832.0 MB','1920 × 1080'),'大小 1832.0 MB · 视频 1920 × 1080');
  assert.equal(Model.videoSubheading('Hexa · Alpha','1920 × 1080'),'Hexa · Alpha · 视频 1920 × 1080');
});

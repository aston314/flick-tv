const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('./player-model.js');
const S = require('./subtitles.js');
global.window = { FlickPlayerModel: M };
global.document = {};
require('./player.js');
const Player = window.FlickPlayer;

test('metadata, audio time and cache-ready cannot release the first-frame cover', () => {
  const s = M.create();
  for (const [event, value] of [['duration', 900], ['time', 1], ['playing'], ['cache-ready']]) M.reduce(s, event, value);
  assert.equal(s.phase, 'preparing');
  assert.equal(s.firstFrame, false);
  M.reduce(s, 'first-frame');
  assert.equal(s.phase, 'playing');
});
test('buffering preserves pause intent and only resumes when data is available', () => {
  const s = M.create(); M.reduce(s, 'first-frame'); M.reduce(s, 'buffering');
  M.reduce(s, 'time', 2); assert.equal(s.phase, 'buffering');
  M.reduce(s, 'paused'); M.reduce(s, 'cache-ready'); M.reduce(s, 'stalled');
  assert.equal(s.phase, 'paused');
  M.reduce(s, 'playing'); assert.equal(s.phase, 'playing');
});
test('failed opens cannot be mistaken for a completed episode', () => {
  const s = M.create(); M.reduce(s, 'ended'); assert.equal(s.phase, 'preparing');
  M.reduce(s, 'failed', 'unsupported'); assert.equal(s.phase, 'failed');
  assert.equal(M.next([{id:'1'},{id:'2'}], '1').id, '2');
  assert.equal(M.next([{id:'1'},{id:'2'}], '2'), null);
  assert.equal(M.resume(899.8, 900, false), 0);
  assert.equal(M.resume(500, 900, true), 0);
  assert.equal(M.resume(500, 900, false), 500);
});
test('actual video dimensions format as a resolution and stay absent until known', () => {
  assert.equal(M.formatResolution(1920, 1080), '1920 × 1080');
  assert.equal(M.formatResolution(3840, 2160), '3840 × 2160');
  assert.equal(M.formatResolution(0, 1080), '');
  assert.equal(M.formatResolution(NaN, 1080), '');
  assert.equal(M.videoSubheading('TMDB · 2026', ''), 'TMDB · 2026');
  assert.equal(M.videoSubheading('TMDB · 2026', '1920 × 1080'), 'TMDB · 2026 · 视频 1920 × 1080');
});
test('native video-size events update the player subheading from decoded dimensions', () => {
  const heading = { textContent: '' };
  const player = Object.create(Player.prototype);
  Object.assign(player, {
    item: { meta: 'TMDB · 2026' },
    root: { querySelector: selector => selector === '[data-player-subheading]' ? heading : null },
    overlay: { resize() {}, videoAspect: 0 }
  });
  player.event('video-size', JSON.stringify({ width: 1920, height: 1080 }));
  assert.equal(heading.textContent, 'TMDB · 2026 · 视频 1920 × 1080');
  assert.equal(player.overlay.videoAspect, 1920 / 1080);
});
test('WebVTT cue settings do not erase end times; overlaps survive seeking backwards', () => {
  const cues = S.parse('WEBVTT\n\nA\n00:01.000 --> 00:05.000 align:start position:20%\nLong\n\nB\n00:02.500 --> 00:03.000\nShort','vtt');
  const data = S.index(cues);
  assert.equal(S.active(data, 2.7), 'Long\nShort');
  assert.equal(S.active(data, 4), 'Long');
  assert.equal(S.active(data, 2.7), 'Long\nShort');
  assert.equal(S.active(data, 5), '');
});
test('ASS event Format controls parsing and dialogue keeps commas', () => {
  const cues = S.parse('[Script Info]\nTitle: test\n[Events]\nFormat: Start, End, Style, Text\nDialogue: 0:00:01.00,0:00:02.50,Default,{\\i1}Hello, world\\N中文','ass');
  assert.deepEqual(cues, [{start:1,end:2.5,text:'Hello, world\n中文'}]);
});
test('MicroDVD uses the file FPS and invalid cues are rejected', () => {
  assert.deepEqual(S.parse('{1}{1}30\n{30}{60}Hello|World','sub'), [{start:1,end:2,text:'Hello\nWorld'}]);
  assert.deepEqual(S.parse('1\n00:99:00,000 --> 00:00:06,000\ninvalid','srt'), []);
  const srt = S.parse('\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<script>bad()</script><b>你好</b>','srt');
  assert.equal(srt[0].text, 'bad()你好');
  assert.equal(S.time('1:02:03.04'), 3723.04);
});
test('live embedded subtitle text is rendered and can be cleared', () => {
  const element = {
    querySelector(selector) {
      if (selector === '[data-subtitle-primary]') return this.primary;
      if (selector === '[data-subtitle-secondary]') return this.secondary;
      if (selector === 'canvas') return this.canvas;
      return null;
    },
    classList: { toggle() {} },
    style: {},
    clientWidth: 1280,
    clientHeight: 720,
    primary: { textContent: '' },
    secondary: { textContent: '' },
    canvas: { hidden: true, style: {} }
  };
  const overlay = new S.Overlay(element);
  overlay.set('00:00:01,000 --> 00:00:02,000\nexternal', 'srt', false);
  overlay.update(1.5);
  overlay.setLiveText('embedded', 'translated');
  assert.equal(element.primary.textContent, 'embedded');
  assert.equal(element.secondary.textContent, 'translated');
  overlay.clearLiveText();
  assert.equal(element.primary.textContent, 'external');
  assert.equal(element.secondary.textContent, '');
});

test('history only confirms playback after a real first frame and includes its TMDB identity',()=>{
 const saved=[],player=Object.create(Player.prototype);
 Object.assign(player,{item:{id:'resource:0',title:'影片',subtitleContext:{kind:'movie',tmdbId:42,score:8.4}},model:M.create(),options:{save:entry=>saved.push(entry)}});
 M.reduce(player.model,'duration',100);M.reduce(player.model,'time',15);player.save();assert.equal(saved.length,0);
 M.reduce(player.model,'first-frame');player.save();assert.equal(saved.length,1);assert.equal(saved[0].started,true);assert.equal(saved[0].subtitleContext.score,8.4);
});

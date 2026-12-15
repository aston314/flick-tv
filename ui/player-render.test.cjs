const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('./player-model.js');
const Subtitles = require('./subtitles.js');
global.window = { FlickPlayerModel: Model };
global.document = { activeElement: null };
require('./player.js');
const Player = window.FlickPlayer;

function node(writes, name) {
  const attrs = {}, classes = new Set(), values = {
    textContent: '', innerHTML: '', hidden: false, disabled: false, value: '0'
  };
  const item = {
    style: new Proxy({}, { set(target, key, value) {
      writes.push(name + '.style.' + key);
      // CSSOM normalizes precise fractional percentages.
      target[key] = /%$/.test(value) ? Number(parseFloat(value).toFixed(4)) + '%' : value;
      return true;
    } }),
    getAttribute: key => attrs[key] == null ? null : attrs[key],
    setAttribute(key, value) { writes.push(name + '.attr.' + key); attrs[key] = String(value); },
    removeAttribute(key) { writes.push(name + '.remove.' + key); delete attrs[key]; },
    classList: {
      contains: key => classes.has(key),
      toggle(key, enabled) {
        writes.push(name + '.class.' + key);
        if (enabled) classes.add(key); else classes.delete(key);
      },
      remove(key) { this.toggle(key, false); },
      add(key) { this.toggle(key, true); }
    }
  };
  for (const key of Object.keys(values)) Object.defineProperty(item, key, {
    get: () => values[key],
    set(value) { writes.push(name + '.' + key); values[key] = key === 'value' ? String(value) : value; }
  });
  return item;
}

function harness() {
  const writes = [], nodes = {}, focused = [], originalTimes = [];
  for (const selector of [
    '.player-loading', '[data-loading-text]', '.player-error', '[data-player-error]',
    '[data-player-state]', '[data-loop-label]', '[data-subtitle-name]',
    '.player-seek', '[data-seek-fill]', '[data-position]', '[data-duration]',
    '[data-seek-preview]', '[data-trim-intro]', '[data-trim-outro]',
    '[data-player-action="toggle"]', '[data-player-action="speed"]',
    '[data-player-stream-stats]', '[data-player-subheading]', '[data-quality-current]',
    '.player-frame-cover'
  ]) nodes[selector] = node(writes, selector);
  nodes['.player-seek'].parentNode = { clientWidth: 800 };
  const root = node(writes, 'root');
  root.querySelector = selector => nodes[selector] || null;
  const p = Object.assign(Object.create(Player.prototype), {
    root, item: { id: 'one', meta: 'Hexa · Alpha' }, queue: [], runtime: {}, menu: '',
    model: Object.assign(Model.create(), { phase: 'paused', firstFrame: true, paused: true, duration: 7000, position: 100 }),
    subtitleName: '英语', loopA: null, loopB: null, repeat: false,
    trimSettings: { skipIntro: true, introEndSeconds: 90, skipOutro: true, outroStartSeconds: 6900 },
    overlay: { delay: 0, update: seconds => originalTimes.push(seconds), configure() {} },
    options: { preferences: () => ({ subtitleSize: 28 }), focus: id => focused.push(id) },
    save() {}
  });
  return { p, writes, nodes, focused, originalTimes };
}

test('settled paused player causes no DOM writes across repeated native snapshots', () => {
  const h = harness();
  h.p.render();
  h.p.updateVideoResolution(1920, 1080);
  h.writes.length = 0;
  for (let i = 0; i < 32; i++) {
    h.p.event('time', 100);
    h.p.event('duration', 7000);
    h.p.event('speed', 1);
    h.p.event('volume', 100);
    h.p.updateVideoResolution(1920, 1080);
  }
  assert.deepEqual(h.writes, []);
  assert.equal(h.originalTimes.length, 32, 'subtitle clock still receives every time callback');
});

test('progress changes only time-dependent values and remains precise between range steps', () => {
  const h = harness();
  h.p.model.paused = false; h.p.model.phase = 'playing';
  h.p.render(); h.writes.length = 0;
  h.p.event('time', 100.25);
  assert.deepEqual(h.writes, ['[data-seek-fill].style.width']);
  assert.equal(h.p.model.position, 100.25);
  assert.equal(h.originalTimes.at(-1), 100.25);
  h.p.event('time', 101);
  assert.equal(h.nodes['[data-position]'].textContent, '01:41');
  assert.ok(h.writes.includes('[data-position].textContent'));
  assert.ok(!h.writes.some(key => key.includes('data-duration') || key.includes('data-trim-') || key.includes('innerHTML')));
});

test('hidden controls defer timeline writes while the model and subtitles advance, and reveal current progress', () => {
  const h = harness(), { p, nodes } = h;
  p.model.paused = false; p.model.phase = 'playing'; p.render();
  p.hiddenControls = true; p.root.classList.add('controls-hidden'); h.writes.length = 0;
  for (let i = 0; i < 20; i++) p.event('time', 101 + i);
  assert.deepEqual(h.writes, []);
  assert.equal(p.model.position, 120); assert.equal(h.originalTimes.at(-1), 120);
  assert.equal(nodes['[data-position]'].textContent, '01:40');
  p.showControls();
  assert.equal(nodes['[data-position]'].textContent, '02:00');
  assert.equal(nodes['.player-seek'].value, String(Math.round(120 / 7000 * 1000)));
  assert.equal(p.root.classList.contains('controls-hidden'), false);
  p.hiddenControls = true; p.root.classList.add('controls-hidden');
  p.event('failed', '读取失败');
  assert.equal(p.hiddenControls, false); assert.equal(nodes['.player-error'].hidden, false);
});

test('buffering, pause, seek preview, loop and failure transitions still update immediately', () => {
  const h = harness(), { p, nodes } = h;
  p.model.paused = false; p.model.phase = 'playing'; p.render();
  p.event('buffering');
  assert.equal(nodes['.player-loading'].classList.contains('is-visible'), true);
  assert.equal(nodes['[data-loading-text]'].textContent, '正在缓冲');
  p.event('paused');
  assert.equal(nodes['[data-player-state]'].textContent, '已暂停');
  assert.equal(nodes['[data-player-action="toggle"]'].getAttribute('aria-label'), '播放');
  p.scrub = { position: 400 }; p.paintTimeline();
  assert.equal(nodes['[data-position]'].textContent, '06:40');
  assert.equal(nodes['[data-seek-preview]'].hidden, false);
  p.scrub = null; p.paintTimeline();
  assert.equal(nodes['[data-position]'].textContent, '01:40');
  assert.equal(nodes['[data-seek-preview]'].hidden, true);
  p.loopA = 90; p.render();
  assert.equal(nodes['[data-loop-label]'].textContent, 'A 点 01:30');
  p.event('failed', '测试播放失败');
  assert.equal(nodes['.player-error'].hidden, false);
  assert.equal(nodes['[data-player-error]'].textContent, '测试播放失败');
  assert.equal(h.focused.at(-1), 'player-retry');
});

test('new view nodes get fresh values and speed labels do not recreate unchanged icons', () => {
  const h = harness();
  h.p.render(); h.writes.length = 0;
  h.p.event('speed', 1.5);
  assert.equal(h.nodes['[data-player-action="speed"]'].getAttribute('aria-label'), '播放速度 1.5 倍');
  assert.ok(!h.writes.some(key => key.endsWith('innerHTML')));
  h.nodes['[data-seek-fill]'] = node(h.writes, 'replacement-fill');
  h.nodes['[data-player-state]'] = node(h.writes, 'replacement-state');
  h.p.render();
  assert.equal(h.nodes['[data-player-state]'].textContent, '已暂停');
  assert.ok(h.writes.includes('replacement-fill.style.width'));
});

test('identical native tracks avoid menu rebuilds and normalization while changed selections are processed', () => {
  const p = Object.create(Player.prototype), calls = [];
  Object.assign(p, {
    item: { id: 'one' }, menu: 'audio', options: { request() {} },
    refreshQualityMenu() { calls.push('quality'); },
    mergeSubtitleTracks() { calls.push('merge'); },
    normalizeNativeTracks() { calls.push('normalize'); },
    syncNativeSubtitleFallback() { calls.push('sync'); },
    showMenu() { calls.push('menu'); }
  });
  const tracks = JSON.stringify([{ id: 1, type: 'audio', selected: true }]);
  p.event('tracks', tracks);
  assert.equal(calls.length, 5);
  for (let i = 0; i < 20; i++) p.event('tracks', tracks);
  assert.equal(calls.length, 5);
  p.event('tracks', JSON.stringify([{ id: 1, type: 'audio', selected: false }]));
  assert.equal(calls.length, 10);
  p.menu = 'chapters';
  p.event('chapters', '[{"time":0,"title":"开始"}]');
  p.event('chapters', '[{"time":0,"title":"开始"}]');
  assert.equal(calls.length, 11);
  p.chaptersSnapshot = null; p.nativeTracksSnapshot = null;
  p.event('chapters', '[{"time":0,"title":"开始"}]');
  assert.equal(calls.length, 12, 'a new session must process the same metadata again');
});

test('unchanged quality events preserve the menu while a confirmed quality change refreshes it', () => {
  let refreshed = 0;
  const p = Object.assign(Object.create(Player.prototype), {
    item: { id: 'one' }, qualitySelection: -1,
    refreshQualityMenu() { refreshed++; }
  });
  for (let i = 0; i < 20; i++) p.event('quality', '-1');
  assert.equal(refreshed, 0);
  p.event('quality', '2'); p.event('quality', '2');
  assert.equal(p.qualitySelection, 2); assert.equal(refreshed, 1);
  p.event('quality', '-1');
  assert.equal(refreshed, 2);
});

test('track enrichment failures remain retryable with the next identical native snapshot', () => {
  const requests = [], p = Object.assign(Object.create(Player.prototype), {
    item: { id: 'one' }, session: 1, menu: '', rawNativeSubtitles: [],
    options: { request(path, method, body, done) { requests.push(done); return { abort() {} }; } },
    refreshQualityMenu() {}, mergeSubtitleTracks() {}, syncNativeSubtitleFallback() {},
    autoSelectPreferredSubtitle() {}, uiLocale: () => 'zh-Hans'
  });
  const tracks = JSON.stringify([{ id: 2, type: 'sub', language: 'eng' }]);
  p.event('tracks', tracks); p.event('tracks', tracks);
  assert.equal(requests.length, 1, 'an in-flight normalization is not restarted');
  requests[0](new Error('offline'));
  p.event('tracks', tracks);
  assert.equal(requests.length, 2, 'the failed normalization can retry');
});

test('unchanged subtitle text is idle, with cue boundaries, late translations and ASS clocks preserved', () => {
  const writes = [], primary = node(writes, 'primary'), secondary = node(writes, 'secondary');
  const canvas = node(writes, 'canvas'), text = node(writes, 'text'), element = node(writes, 'overlay');
  element.querySelector = selector => ({ '[data-subtitle-primary]': primary, '[data-subtitle-secondary]': secondary, canvas, '.subtitle-text': text })[selector];
  const overlay = new Subtitles.Overlay(element);
  overlay.original = Subtitles.index([{ start: 1, end: 4, text: 'Hello' }]);
  overlay.update(2); writes.length = 0;
  for (let i = 0; i < 20; i++) overlay.update(2 + i / 20);
  assert.deepEqual(writes, []);
  overlay.setTranslations([{ start: 1, end: 4, text: '你好' }], 'bilingual');
  assert.equal(primary.textContent, 'Hello'); assert.equal(secondary.textContent, '你好');
  overlay.mode = 'translated'; overlay.update(3);
  assert.equal(primary.textContent, '你好'); assert.equal(secondary.textContent, '');
  overlay.update(4);
  assert.equal(primary.textContent, ''); assert.equal(element.classList.contains('has-text'), false);
  const times = [];
  overlay.renderer = { setCurrentTime: seconds => times.push(seconds) };
  overlay.update(5); overlay.update(5); overlay.update(5.25);
  assert.deepEqual(times, [5, 5, 5.25], 'ASS timing must not be deduplicated with DOM text');
});

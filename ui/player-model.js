/* Behavior adapted from Flick ui.rs and playback_actor.rs; no platform output. */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickPlayerModel = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function create() {
    return { phase: 'preparing', firstFrame: false, paused: false, cache: false, position: 0, duration: 0, speed: 1, volume: 100, muted: false, lastMoveAt: Date.now(), error: '' };
  }
  function reduce(s, event, value, now) {
    now = now || Date.now();
    if (s.phase === 'failed' && event !== 'failed') return s;
    if (event === 'time') {
      var position = Math.max(0, Number(value) || 0);
      if (Math.abs(s.position - position) > 0.01) {
        s.lastMoveAt = now;
        if (s.firstFrame && !s.paused && !s.cache && s.phase === 'buffering') s.phase = 'playing';
      }
      s.position = position;
    } else if (event === 'duration') s.duration = Math.max(0, Number(value) || 0);
    else if (event === 'first-frame') { s.firstFrame = true; s.lastMoveAt = now; s.phase = s.paused ? 'paused' : s.cache ? 'buffering' : 'playing'; }
    else if (event === 'paused') { s.paused = true; s.phase = 'paused'; }
    else if (event === 'playing') { s.paused = false; if (s.firstFrame) s.phase = s.cache ? 'buffering' : 'playing'; s.lastMoveAt = now; }
    else if (event === 'buffering') { s.cache = true; if (!s.paused && s.firstFrame) s.phase = 'buffering'; }
    else if (event === 'cache-ready') { s.cache = false; if (s.firstFrame && !s.paused) { s.phase = 'playing'; s.lastMoveAt = now; } }
    else if (event === 'seeking') { s.lastMoveAt = now; if (s.firstFrame && !s.paused) s.phase = 'buffering'; }
    else if (event === 'stalled' && s.firstFrame && !s.paused && s.phase !== 'ended' && s.phase !== 'failed') s.phase = 'buffering';
    else if (event === 'ended' && s.firstFrame) s.phase = 'ended';
    else if (event === 'failed') { s.phase = 'failed'; s.error = String(value || '无法播放此视频'); }
    else if (event === 'speed') s.speed = Number(value) || 1;
    else if (event === 'volume') s.volume = Number(value) || 0;
    else if (event === 'muted') s.muted = value === true || value === 'true';
    return s;
  }
  function next(queue, id) { for (var i = 0; i < queue.length - 1; i += 1) if (queue[i].id === id) return queue[i + 1]; return null; }
  function resume(position, duration, completed) { return completed || !isFinite(position) || position < 0 || (duration > 0 && position >= duration - 1) ? 0 : position; }
  function formatResolution(width, height) {
    width = Number(width); height = Number(height);
    if (!isFinite(width) || !isFinite(height) || width <= 0 || height <= 0) return '';
    return Math.round(width) + ' × ' + Math.round(height);
  }
  function qualityLabel(track) {
    var w = Number(track.width) || 0, h = Number(track.height) || 0;
    // Film images may crop black bars; the long edge still identifies their tier.
    if (w >= 3800 || h >= 2100) return '2160p';
    if (w >= 1900 || h >= 1050) return '1080p';
    if (w >= 1260 || h >= 700) return '720p';
    if (w >= 850 || h >= 470) return '480p';
    if (w >= 630 || h >= 350) return '360p';
    return h > 0 ? Math.round(h) + 'p' : '原始画质';
  }
  function videoSubheading(meta, resolution) {
    var parts = [];
    if (meta) parts.push(String(meta));
    if (resolution) parts.push('视频 ' + resolution);
    return parts.join(' · ');
  }
  return { create: create, reduce: reduce, next: next, resume: resume, formatResolution: formatResolution, qualityLabel: qualityLabel, videoSubheading: videoSubheading };
}));

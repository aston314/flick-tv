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
  function languageKey(value) {
    var raw = String(value && typeof value === 'object' ? value.lang_bcp47 || value.languageCode || value.language || '' : value || '').toLowerCase().replace(/[_\s]/g, '-');
    if (!raw) return '';
    if (/yue|cantonese|粤语|廣東話|广东话/.test(raw)) return 'yue';
    if (/^(zh|chi|zho)(-|$)|chinese|mandarin|中文|普通话|國語|国语|汉语|漢語/.test(raw)) return 'zh';
    if (/^(en|eng)(-|$)|english|英语|英文/.test(raw)) return 'en';
    if (/^(ko|kor)(-|$)|korean|韩语|韓語/.test(raw)) return 'ko';
    if (/^(ja|jpn)(-|$)|japanese|日语|日文/.test(raw)) return 'ja';
    if (/^(hi|hin)(-|$)|hindi|印地语/.test(raw)) return 'hi';
    if (/^(es|spa)(-|$)|spanish|西班牙语/.test(raw)) return 'es';
    if (/^(pt|por)(-|$)|portuguese|葡萄牙语/.test(raw)) return 'pt';
    if (/^(fr|fra|fre)(-|$)|french|法语/.test(raw)) return 'fr';
    if (/^(de|deu|ger)(-|$)|german|德语/.test(raw)) return 'de';
    var primary = raw.split('-')[0];
    return /^[a-z]{2,3}$/.test(primary) ? primary : raw;
  }
  function sameLanguage(expected, actual) {
    var left = languageKey(expected), right = languageKey(actual);
    // Missing metadata is not evidence that two episodes use the same audio.
    // Only accept it when both episodes are equally unlabelled and the exact
    // provider/line is locked by the caller.
    return left && right ? left === right : !left && !right;
  }
  function episodeUpcoming(airDate, now) {
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(airDate || ''));
    if (!match) return false;
    var year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    var parsed = new Date(year, month - 1, day);
    if (parsed.getFullYear() !== year || parsed.getMonth() !== month - 1 || parsed.getDate() !== day) return false;
    var today = now instanceof Date ? now : new Date(now == null ? Date.now() : now);
    function pad(n) { return n < 10 ? '0' + n : String(n); }
    return match[0] > today.getFullYear() + '-' + pad(today.getMonth() + 1) + '-' + pad(today.getDate());
  }
  function cleanEpisodeName(value, number) {
    var name = String(value || '').trim();
    if (!name) return '';
    var n = String(Number(number) || 0);
    if (new RegExp('^第\\s*0*' + n + '\\s*集$').test(name) || new RegExp('^S0*\\d+\\s*E0*' + n + '$', 'i').test(name)) return '';
    return name;
  }
  function episodeQueue(current, season, episodes, now) {
    var identity = current && current.subtitleContext || {}, route = current && current.onlinePlayback || {};
    var tmdbId = Number(identity.tmdbId) || 0, currentSeason = Number(season) || 0;
    var currentEpisode = Number(identity.episode) || 0, choices = [], seen = {};
    (episodes || []).forEach(function (episode) {
      var number = Number(episode && episode.episode_number) || 0;
      if (number < 1 || seen[number]) return;
      seen[number] = true;
      var selected = currentSeason === Number(identity.season) && number === currentEpisode;
      var item = {};
      Object.keys(current || {}).forEach(function (key) { item[key] = current[key]; });
      item.id = 'online-tv-' + tmdbId + '-s' + currentSeason + '-e' + number;
      item.source = selected ? current.source : '';
      item.position = selected ? Number(current.position) || 0 : 0;
      item.duration = selected ? Number(current.duration) || 0 : 0;
      item.completed = selected && !!current.completed;
      item.onlineEpisodeNumber = number;
      item.onlineEpisodeSeason = currentSeason;
      item.onlineEpisodeName = cleanEpisodeName(episode.name || (selected ? identity.episodeName : ''), number);
      item.upcoming = !selected && episodeUpcoming(episode.air_date, now);
      item.subtitleContext = {};
      Object.keys(identity).forEach(function (key) { item.subtitleContext[key] = identity[key]; });
      item.subtitleContext.season = currentSeason;
      item.subtitleContext.episode = number;
      item.subtitleContext.episodeName = item.onlineEpisodeName;
      item.onlinePlayback = route;
      choices.push(item);
    });
    if (currentEpisode > 0 && currentSeason === Number(identity.season) && !seen[currentEpisode]) {
      var fallback = {};
      Object.keys(current || {}).forEach(function (key) { fallback[key] = current[key]; });
      fallback.onlineEpisodeNumber = currentEpisode;
      fallback.onlineEpisodeSeason = currentSeason;
      fallback.onlineEpisodeName = cleanEpisodeName(identity.episodeName, currentEpisode);
      fallback.upcoming = false;
      choices.push(fallback);
    }
    choices.sort(function (a, b) { return a.onlineEpisodeNumber - b.onlineEpisodeNumber; });
    var queue = choices.filter(function (item) { return !item.upcoming; });
    queue.onlineEpisodeQueue = true;
    queue.onlineEpisodeSeason = currentSeason;
    queue.onlineEpisodeChoices = choices;
    return { choices: choices, queue: queue };
  }
  function nextEpisodeSeason(seasons, current, now) {
    var next = null;
    (seasons || []).forEach(function (season) {
      var number = Number(season.season_number);
      if (!isFinite(number) || Math.floor(number) !== number || number <= Number(current) || number > 10000 || !(Number(season.episode_count) > 0) || episodeUpcoming(season.air_date, now)) return;
      if (next == null || number < next) next = number;
    });
    return next;
  }
  function firstUnwatchedEpisode(queue) {
    for (var i = 0; i < (queue || []).length; i += 1) if (!queue[i].upcoming && !queue[i].completed) return queue[i];
    return null;
  }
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
  function normalizeEpisodeTrim(value) {
    value = value || {};
    function seconds(n) { n = Number(n); return isFinite(n) ? Math.max(0, Math.min(14400, Math.round(n))) : 0; }
    var introEnd = seconds(value.introEndSeconds), outroStart = seconds(value.outroStartSeconds);
    if (introEnd && outroStart && introEnd >= outroStart) { introEnd = 0; outroStart = 0; }
    return { introEndSeconds: introEnd, outroStartSeconds: outroStart, skipIntro: value.skipIntro === true, skipOutro: value.skipOutro === true };
  }
  function episodeTrim(preferences, tmdbId) {
    var id = Number(tmdbId);
    if (!isFinite(id) || id <= 0 || Math.floor(id) !== id) return normalizeEpisodeTrim(null);
    var trims = preferences && preferences.episodeTrims || {};
    return normalizeEpisodeTrim(trims[String(id)]);
  }
  function episodeTrimMarkers(trim, duration) {
    duration = Number(duration); trim = normalizeEpisodeTrim(trim);
    if (!isFinite(duration) || duration <= 0) return { intro: null, outro: null };
    var introEnd = trim.skipIntro ? trim.introEndSeconds : 0;
    var outroStart = trim.skipOutro ? trim.outroStartSeconds : 0;
    if (introEnd && (introEnd >= duration || outroStart && introEnd >= outroStart)) introEnd = 0;
    if (outroStart && (outroStart >= duration || outroStart <= introEnd)) outroStart = 0;
    return {
      intro: introEnd > 0 ? { left: 0, width: introEnd / duration * 100 } : null,
      outro: outroStart > 0 ? { left: outroStart / duration * 100, width: (duration - outroStart) / duration * 100 } : null
    };
  }
  function episodeIntroSkipTarget(trim, position, duration, state) {
    trim = normalizeEpisodeTrim(trim); state = state || {};
    position = Number(position) || 0; duration = Number(duration);
    var end = trim.introEndSeconds, outro = trim.outroStartSeconds;
    if (!trim.skipIntro || !state.pending || state.resumed || !state.firstFrame || state.phase !== 'playing' || !isFinite(duration) || end <= 0 || end >= duration || position >= end || outro > 0 && end >= outro) return null;
    return end;
  }
  function shouldSkipEpisodeOutro(trim, previous, position, duration, state) {
    trim = normalizeEpisodeTrim(trim); state = state || {};
    previous = Number(previous) || 0; position = Number(position) || 0; duration = Number(duration);
    var start = trim.outroStartSeconds;
    return !!(trim.skipOutro && state.playing && state.hasNext && !state.scrubbing && isFinite(duration) && start > 0 && start < duration && position >= start && (previous < start || state.armed) && (!trim.introEndSeconds || trim.introEndSeconds < start));
  }
  function isTMDBSeries(identity) {
    var id = Number(identity && identity.tmdbId);
    return !!(identity && identity.kind === 'tv' && isFinite(id) && id > 0 && Math.floor(id) === id);
  }
  return { create: create, reduce: reduce, next: next, resume: resume, languageKey: languageKey, sameLanguage: sameLanguage, episodeUpcoming: episodeUpcoming, cleanEpisodeName: cleanEpisodeName, episodeQueue: episodeQueue, nextEpisodeSeason: nextEpisodeSeason, firstUnwatchedEpisode: firstUnwatchedEpisode, normalizeEpisodeTrim: normalizeEpisodeTrim, episodeTrim: episodeTrim, episodeTrimMarkers: episodeTrimMarkers, episodeIntroSkipTarget: episodeIntroSkipTarget, shouldSkipEpisodeOutro: shouldSkipEpisodeOutro, isTMDBSeries: isTMDBSeries, formatResolution: formatResolution, qualityLabel: qualityLabel, videoSubheading: videoSubheading };
}));

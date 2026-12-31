(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlickSmartSkip = factory();
}(typeof window !== 'undefined' ? window : this, function () {
  'use strict';
  // Use only the actual player duration and the existing episode identity.
  function identity(context, duration) {
    context = context || {};
    var imdb = String(context.imdbId || ''), season = Number(context.season), episode = Number(context.episode);
    duration = Number(duration);
    if (context.kind !== 'tv' || !/^tt[0-9]{7,12}$/.test(imdb) ||
        context.season == null || !isFinite(season) || season < 0 || season > 1000 || season % 1 ||
        !isFinite(episode) || episode < 1 || episode > 10000 || episode % 1 ||
        !isFinite(duration) || duration < 180 || duration > 14400) return null;
    var episodeKey = [imdb,season,episode].join(':');
    return {episodeKey:episodeKey,duration:duration,key: episodeKey + ':' + Math.round(duration * 10), path: '/api/player/smart-skip?imdbId=' + imdb + '&season=' + season + '&episode=' + episode + '&duration=' + duration};
  }
  function manual(preferences, seriesId, kind) {
    var entries = preferences && preferences.episodeTrims;
    var value = entries && seriesId && entries[seriesId];
    if (!value) return false;
    // Manual per-kind timestamp always wins, including an explicitly disabled
    // automatic skip, because the saved point is the user's own decision.
    return kind === 'intro' ? Number(value.introEndSeconds) > 0 || value.skipIntro === true :
      Number(value.outroStartSeconds) > 0 || value.skipOutro === true;
  }
  function valid(range, duration, kind) {
    return range && typeof range.start === 'number' && typeof range.end === 'number' &&
      isFinite(range.start) && isFinite(range.end) && range.start >= 0 && range.end <= duration &&
      range.end-range.start >= 2 && range.end-range.start <= 360 &&
      (kind === 'intro' ? range.end <= Math.min(600,duration*.35) : range.start >= duration*.75);
  }
  function active(ranges, model, consumed, preferences, seriesId) {
    if (!ranges || !model || !model.firstFrame || model.phase !== 'playing' || model.paused) return null;
    var position = Number(model.position), duration = Number(model.duration);
    if (!isFinite(position) || !isFinite(duration)) return null;
    var kinds = ['intro','outro'];
    for (var i=0;i<kinds.length;i++) {
      var kind=kinds[i],range=ranges[kind];
      if (!manual(preferences,seriesId,kind) && !(consumed && consumed[kind]) && valid(range,duration,kind) && position>=range.start && position<range.end-.75) return {kind:kind,end:range.end,verified:range.verified===true};
    }
    return null;
  }
  function markers(ranges,duration,preferences,seriesId) {
    ranges=ranges||{};
    function marker(kind) {
      var range=ranges[kind];
      if (manual(preferences,seriesId,kind) || !valid(range,duration,kind)) return null;
      return {left:range.start/duration*100,width:(range.end-range.start)/duration*100};
    }
    return {intro:marker('intro'),outro:marker('outro')};
  }
  function same(a,b) {return !!(a && b && a.episodeKey === b.episodeKey && Math.abs(a.duration-b.duration)<=2);}
  return {identity:identity,manual:manual,active:active,same:same,markers:markers};
}));

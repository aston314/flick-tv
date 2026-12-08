(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.FlickMediaPresentation = factory();
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  function context(item) {
    return item && item.subtitleContext || {};
  }
  function title(item) {
    var identity = context(item);
    if (identity.displayTitle) return identity.displayTitle;
    if (identity.tmdbId && identity.title) return identity.title;
    return item && (item.title || item.name) || '未知影片';
  }
  function seriesTitle(item) {
    var identity = context(item);
    return identity.tmdbId && identity.kind === 'tv' ? title(item) : item && item.series || '';
  }
  function episodeLabel(item) {
    var identity = context(item);
    var season = Number(identity.season || item && item.season);
    var episode = Number(identity.episode || item && item.episode);
    if (identity.kind !== 'tv' && !(item && item.series)) return '';
    if (!(season > 0) || !(episode > 0)) return '';
    var name = String(identity.episodeName || '').trim();
    if (windowEpisodeNameIsNumber(name, episode)) name = '';
    return '第 ' + season + ' 季 · 第 ' + episode + ' 集' + (name ? ' · ' + name : '');
  }
  function windowEpisodeNameIsNumber(name, episode) {
    if (!name) return false;
    return new RegExp('^第\\s*0*' + Number(episode) + '\\s*集$').test(name) || new RegExp('^S0*\\d+\\s*E0*' + Number(episode) + '$', 'i').test(name);
  }
  function displayTitle(item) {
    var series = seriesTitle(item), episode = episodeLabel(item);
    if (series && episode) return series + ' · ' + episode;
    if (series) return series;
    var identity = context(item);
    if (identity.tmdbId && identity.kind === 'movie') return title(item);
    return item && (item.title || item.name) || '未知影片';
  }
  function poster(item) {
    var identity = context(item);
    var backdrop = identity.backdropThumbnailUrl || item && item.backdropThumbnailUrl || '';
    if (backdrop) return String(backdrop).replace('/t/p/w780/', '/t/p/w300/');
    return item && item.posterUrl || identity.posterUrl || '';
  }
  function portraitPoster(item) {
    var identity = context(item), latest = item && item.latest || {};
    return item && item.posterUrl || latest.posterUrl || identity.posterUrl || '';
  }
  function preparationPoster(item) {
    var identity = context(item);
    var source = identity.posterUrl || item && item.posterUrl || '';
    return String(source).replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:w\d+|original)(\/)/i, '$1w780$2');
  }
  function groupKey(item) {
    var identity = context(item);
    if (identity.tmdbId && identity.kind === 'tv') return 'tmdb-tv-' + identity.tmdbId;
    return item && item.seriesKey || '';
  }
  function groupTitle(item) {
    return seriesTitle(item) || '电影与短片';
  }

  return {
    title: title,
    displayTitle: displayTitle,
    episodeLabel: episodeLabel,
    poster: poster,
    portraitPoster: portraitPoster,
    preparationPoster: preparationPoster,
    groupKey: groupKey,
    groupTitle: groupTitle
  };
}));

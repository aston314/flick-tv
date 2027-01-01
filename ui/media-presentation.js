/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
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
    return item && (item.title || item.name) || flickText('未知影片');
  }
  function seriesTitle(item) {
    var identity = context(item);
    return identity.tmdbId && identity.kind === 'tv' ? title(item) : item && item.series || '';
  }
  function episodeInfo(item) {
    var identity = context(item);
    var season = Number(identity.season || item && item.season);
    var episode = Number(identity.episode || item && item.episode);
    if (identity.kind === 'movie' || item && item.kind === 'movie') return null;
    if (identity.kind !== 'tv' && !(item && (item.kind === 'tv' || item.series))) return null;
    if (!isFinite(season) || !isFinite(episode) || season <= 0 || episode <= 0 ||
        Math.floor(season) !== season || Math.floor(episode) !== episode) return null;
    var name = String(identity.episodeName || item && item.episodeName || '').trim();
    if (windowEpisodeNameIsNumber(name, episode)) name = '';
    return {season:season,episode:episode,name:name,badge:flickText('第')+season+flickText('季 · 第')+episode+flickText('集')};
  }
  function episodeLabel(item) {
    var info=episodeInfo(item);
    return info ? flickText('第 ') + info.season + flickText(' 季 · 第 ') + info.episode + flickText(' 集') + (info.name ? ' · ' + info.name : '') : '';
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
    return item && (item.title || item.name) || flickText('未知影片');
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
    return String(source).replace(/^(https:\/\/image\.tmdb\.org\/t\/p\/)(?:w\d+|original)(\/)/i, '$1w300$2');
  }
  // Persist canonical TMDB URLs; choose the transport only when rendering.
  // Only exact public artwork paths are routed through the loopback service.
  function tmdbImageURL(source, mode) {
    var url=String(source||'');
    if(mode!=='auto'&&mode!=='proxy'&&mode!=='direct')return url;
    var match=/^https:\/\/image\.tmdb\.org\/t\/p\/((?:w(?:92|154|185|200|300|342|500|780|1280)|h632|original)\/[A-Za-z0-9_-]{1,160}\.(?:jpg|jpeg|png|webp))$/.exec(url);
    return match?'/api/catalog/artwork/'+match[1]:url;
  }
  function groupKey(item) {
    var identity = context(item);
    if (identity.tmdbId && identity.kind === 'tv') return 'tmdb-tv-' + identity.tmdbId;
    return item && item.seriesKey || '';
  }
  function groupTitle(item) {
    return seriesTitle(item) || flickText('电影与短片');
  }
  function knownQuality(value) {
    var match = /(?:^|[^a-z0-9])(4320|2160|1440|1080|720|576|540|480|360)p(?=$|[^a-z0-9])/i.exec(String(value || ''));
    if (match) return match[1] + 'p';
    return /(?:^|[^a-z0-9])(?:4k|uhd)(?=$|[^a-z0-9])/i.test(value || '') ? '2160p' : '';
  }
  function releaseType(value) {
    var match = /(?:^|[^a-z0-9])(WEB[ ._-]?DL|WEB[ ._-]?Rip|Blu[ ._-]?Ray|REMUX|BDRip|HDTV)(?=$|[^a-z0-9])/i.exec(String(value || ''));
    if (!match) return '';
    var key = match[1].replace(/[ ._-]/g,'').toLowerCase();
    return {webdl:'WEB-DL',webrip:'WEBRip',bluray:'BluRay',remux:'REMUX',bdrip:'BDRip',hdtv:'HDTV'}[key];
  }
  function releaseGroup(value) {
    var text = String(value || '').trim().replace(/\.(?:mkv|mp4|avi|m4v|ts|m2ts|webm|mov)$/i,'');
    // A film title ending in "-Man" is not evidence of a release group.
    if (!knownQuality(text) && !releaseType(text) && !/(?:^|[^a-z0-9])(?:x26[45]|h[ .]?26[45]|HEVC|AV1)(?=$|[^a-z0-9])/i.test(text)) return '';
    var match = /-([a-z0-9]{2,24})$/i.exec(text);
    if (!match || /^(DL|Rip|WEB|WEBRip|WEB-DL|BluRay|BDRip|BRRip|HDRip|REMUX|HDTV|HEVC|AV1|x26[45]|h26[45]|\d+p|HDR10?|DV|Atmos|AAC|AC3|EAC3|DTS|MULTI|DUAL)$/i.test(match[1])) return '';
    return match[1];
  }
  function sourceText(value) { return String(value || '').replace(/[\r\n\x00]/g,' ').trim().slice(0,40); }
  function playbackSource(item) {
    item = item || {};
    var saved = item.playbackSource || {}, route = item.onlinePlayback || {}, release = item.torrentRelease || {};
    var type = item.torrentId ? 'torrent' : item.onlinePlayback ? 'online' : saved.type;
    if (type !== 'torrent' && type !== 'online') {
      type = /^online-(?:movie|tv)-\d+/.test(item.id || '') ? 'online' : /^[a-f0-9]{40}:\d+$/i.test(item.id || '') ? 'torrent' : '';
    }
    if (!type) return null;
    if (type === 'online') {
      if (!item.onlinePlayback && saved.type === 'online') route = {providerName:saved.provider,lineName:saved.line};
      return {type:type,provider:sourceText(route.providerName),line:sourceText(route.lineName)};
    }
    var filename = item.filename || release.filename || release.title || item.title || '';
    var previous = saved.type === 'torrent' ? saved : {}, size = Number(item.sizeBytes || previous.sizeBytes) || 0;
    var releaseName = release.filename || release.title || '';
    return {type:type,quality:knownQuality(filename) || knownQuality(release.quality) || knownQuality(releaseName) || knownQuality(previous.quality),
      sizeBytes:size>0 && isFinite(size) ? size : 0,release:releaseType(filename) || releaseType(release.release) || releaseType(releaseName) || releaseType(previous.release),
      group:releaseGroup(filename) || releaseGroup(releaseName) || sourceText(previous.group)};
  }
  function sourceSummary(source) {
    if (!source) return '';
    if (source.type === 'online') return [source.provider,source.line].filter(Boolean).join(' · ') || flickText('在线视频');
    var size = Number(source.sizeBytes) || 0, sizeText = '';
    if (size >= 1073741824) sizeText = (size / 1073741824).toFixed(1) + ' GB';
    else if (size >= 1048576) sizeText = (size / 1048576).toFixed(0) + ' MB';
    else if (size > 0) sizeText = Math.max(1,Math.round(size / 1024)) + ' KB';
    return [source.quality,sizeText,source.release,source.group].filter(Boolean).join(' · ') || flickText('种子播放');
  }

  return {
    title: title,
    displayTitle: displayTitle,
    episodeLabel: episodeLabel,
    episodeInfo: episodeInfo,
    poster: poster,
    portraitPoster: portraitPoster,
    preparationPoster: preparationPoster,
    tmdbImageURL: tmdbImageURL,
    groupKey: groupKey,
    groupTitle: groupTitle,
    playbackSource: playbackSource,
    sourceSummary: sourceSummary
  };
}));

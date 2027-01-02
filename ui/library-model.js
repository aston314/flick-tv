(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickLibraryModel = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function identity(item) {
    var context = item.subtitleContext || item;
    var kind = context.kind || context.mediaType, id = Number(context.tmdbId);
    var legacy = /^online-(movie|tv)-\d+/.exec(item.id || '');
    if (!kind && legacy) kind = legacy[1];
    return (kind === 'movie' || kind === 'tv') && id > 0 && Math.floor(id) === id ? { kind:kind,tmdbId:id,key:'tmdb-' + kind + '-' + id } : null;
  }
  function mediaKind(item) {
    item=item||{};
    var context=item.subtitleContext||{};
    var kinds=[context.kind,context.mediaType,item.kind,item.mediaType];
    for(var i=0;i<kinds.length;i++)if(kinds[i]==='movie'||kinds[i]==='tv')return kinds[i];
    var legacy=/^online-(movie|tv)-\d+(?:-|$)/.exec(item.id||'');
    if(legacy)return legacy[1];
    var season=Number(context.season||item.season), episode=Number(context.episode||item.episode);
    if((item.series||item.seriesKey)&&isFinite(season)&&isFinite(episode)&&season>0&&episode>0&&Math.floor(season)===season&&Math.floor(episode)===episode)return 'tv';
    return 'other';
  }
  function filterType(items,kind) {
    return !kind||kind==='all'?items:items.filter(function(item){return mediaKind(item)===kind;});
  }
  function playbackMode(item, historyItems) {
    function sourceMode(value) {
      var type = value && value.playbackSource && value.playbackSource.type;
      return type === 'online' || type === 'torrent' ? type : '';
    }
    var direct = sourceMode(item) || sourceMode(item && item.latest);
    if (direct) return direct;
    var target = identity(item);
    if (!target) return '';
    var matches = (historyItems || []).filter(function (entry) {
      var source = sourceMode(entry), entryIdentity = identity(entry);
      return source && entryIdentity && entryIdentity.key === target.key;
    }).sort(function (a,b) { return Number(b.updatedAt || 0) - Number(a.updatedAt || 0); });
    return matches.length ? sourceMode(matches[0]) : '';
  }
  function latestOrder(a,b) {
    var aa = a.subtitleContext || {}, bb = b.subtitleContext || {};
    return Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || Number(bb.season || 0) - Number(aa.season || 0) || Number(bb.episode || 0) - Number(aa.episode || 0) || String(a.id).localeCompare(String(b.id));
  }
  function latestByTitle(items) {
    var latest={};
    (items||[]).forEach(function(item){
      if(!item.started&&!(Number(item.position)>0)&&!item.completed)return;
      var id=identity(item);
      if(id&&(!latest[id.key]||latestOrder(item,latest[id.key])<0))latest[id.key]=item;
    });
    return latest;
  }
  // Use exact catalog identity, not filenames. The most recent watched
  // record wins, including a completed episode (never resurrect an older one).
  function continueWatching(items, kind) {
    var latest=latestByTitle(items);
    return Object.keys(latest).map(function(key){return latest[key];}).filter(function(item){
      var target=identity(item);
      return target && target.kind===kind && Number(item.position)>0 && !item.completed;
    }).sort(latestOrder);
  }
  // A home card represents a title, not just its last episode. Remove all actual
  // playback history for the exact movie/TV identity so older episodes do not
  // immediately reappear. Do not include unplayed files or unrelated titles.
  function titleHistoryIDs(items, key) {
    return mediaIDs((items||[]).filter(function(item){
      var id=identity(item);
      return id&&id.key===key&&!!item.id&&(item.started||Number(item.position)>0||item.completed);
    }));
  }
  function all(items, browsed) {
    var result = [], groups = {}, snapshots = {};
    (browsed || []).forEach(function (item) { snapshots[item.id] = item; });
    items.forEach(function (item) {
      var id = identity(item);
      if (!id) { result.push(item); return; }
      if (!groups[id.key]) {
        groups[id.key] = { id:id.key,kind:id.kind,tmdbId:id.tmdbId,catalogEntry:true,members:[],memberIds:[] };
        result.push(groups[id.key]);
      }
      var group = groups[id.key]; group.members.push(item); group.memberIds.push(item.id);
    });
    result.forEach(function (item) {
      if (!item.catalogEntry) return;
      item.members.sort(latestOrder);
      var last = item.members[0], context = last.subtitleContext || {}, snapshot = snapshots[item.id] || {};
      item.title = snapshot.title || context.displayTitle || context.title || last.title;
      item.posterUrl = snapshot.posterUrl || context.posterUrl || last.posterUrl || '';
      item.backdropThumbnailUrl = snapshot.backdropThumbnailUrl || context.backdropThumbnailUrl || last.backdropThumbnailUrl || '';
      item.year = snapshot.year || context.year || last.year || '';
      item.score = snapshot.score || context.score || 0; item.latest = last;
      item.updatedAt = Number(last.updatedAt || 0);
    });
    result.sort(function (a,b) { return Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || String(a.id).localeCompare(String(b.id)); });
    return result;
  }
  function mediaIDs(items) {
    var ids = [];
    items.forEach(function (item) { (item.memberIds || [item.id]).forEach(function (id) { if (ids.indexOf(id) < 0) ids.push(id); }); });
    return ids;
  }
  function order(items, ids) {
    if (!ids) return items;
    var positions = {}; ids.forEach(function (id,i) { positions[id] = i; });
    return items.map(function (item,i) { return {item:item,index:positions[item.id] == null ? ids.length + i : positions[item.id]}; })
      .sort(function (a,b) { return a.index - b.index; }).map(function (entry) { return entry.item; });
  }
  return { identity:identity,mediaKind:mediaKind,filterType:filterType,latestByTitle:latestByTitle,continueWatching:continueWatching,titleHistoryIDs:titleHistoryIDs,playbackMode:playbackMode,all:all,mediaIDs:mediaIDs,order:order };
}));

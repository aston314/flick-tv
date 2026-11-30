(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickSourceModel = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function rank(value) { var m = String(value || '').match(/(\d{3,4})/); return /4k/i.test(value) ? 2160 : m ? Number(m[1]) : 0; }
  function options(items, field) {
    var seen = {}, result = [];
    items.forEach(function (item) { var values = field === 'provider' ? item.providers || [item.provider] : [item[field]]; values.forEach(function (value) { if (value != null && value !== '' && !seen[value]) { seen[value] = true; result.push(String(value)); } }); });
    return result.sort(function (a, b) { return field === 'quality' ? rank(b) - rank(a) : field === 'season' || field === 'episode' ? Number(a) - Number(b) : a.localeCompare(b); });
  }
  function matches(item, filters) {
    return ['quality', 'provider', 'codec', 'release', 'season', 'episode'].every(function (field) {
      var value = filters[field]; if (value == null || value === '' || value === 'all') return true;
      if (field === 'provider') return (item.providers || [item.provider]).indexOf(value) >= 0;
      if (field === 'episode' && item.pack) return true;
      return String(item[field] == null ? 0 : item[field]) === String(value);
    });
  }
  function label(item, kind) { return kind === 'movie' ? item.quality || '其他' : item.pack ? '第 ' + item.season + ' 季 · 合集' : item.episode ? '第 ' + item.season + ' 季 · 第 ' + item.episode + ' 集' : '未标注季集'; }
  function group(items, kind, filters) {
    var groups = [], byKey = {};
    items.filter(function (item) { return matches(item, filters); }).forEach(function (item) {
      var key = kind === 'movie' ? item.quality || '其他' : item.season + ':' + (item.pack ? 'pack' : item.episode || 0);
      var row = byKey[key]; if (!row) { row = { key: key, label: label(item, kind), quality: item.quality, season: item.season || 0, episode: item.episode || 0, pack: item.pack, items: [] }; byKey[key] = row; groups.push(row); }
      row.items.push(item);
    });
    groups.sort(function (a, b) { return kind === 'movie' ? rank(b.quality) - rank(a.quality) : (a.season - b.season || (a.pack ? 100000 : a.episode) - (b.pack ? 100000 : b.episode)) * (filters.order === 'desc' ? -1 : 1); });
    groups.forEach(function (row) { row.items.sort(function (a,b) { return kind === 'movie' ? rank(b.quality) - rank(a.quality) || (b.seeders || 0) - (a.seeders || 0) : (b.seeders || 0) - (a.seeders || 0) || rank(b.quality) - rank(a.quality); }); });
    return groups;
  }
  return { rank: rank, options: options, matches: matches, group: group };
}));

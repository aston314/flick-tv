/* Localize static UI strings only; media data and identifiers remain untouched. */
var flickText = function (text) { return typeof window === "object" && window.FlickI18n ? window.FlickI18n.t(text) : text; };
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FlickSourceModel = api;
}(typeof window === 'object' ? window : this, function () {
  'use strict';
  function rank(value) { var m = String(value || '').match(/(\d{3,4})/); return /4k/i.test(value) ? 2160 : m ? Number(m[1]) : 0; }
  function mediaTags(item) {
    var text = String((item || {}).filename || (item || {}).title || ''), tags = [];
    if (/(^|[^a-z0-9])(?:DV|DoVi|Dolby[ ._-]*Vision)(?=$|[^a-z0-9])/i.test(text)) tags.push('DV');
    if (/(^|[^a-z0-9])HDR[ ._-]*10[ ._-]*(?:\+|Plus)(?=$|[^a-z0-9])/i.test(text)) tags.push('HDR10+');
    else if (/(^|[^a-z0-9])HDR[ ._-]*10(?=$|[^a-z0-9+])/i.test(text)) tags.push('HDR10');
    else if (/(^|[^a-z0-9])HDR(?=$|[^a-z0-9])/i.test(text)) tags.push('HDR');
    if (/(^|[^a-z0-9])Atmos(?=$|[^a-z0-9])/i.test(text)) tags.push('Atmos');
    var audio = /(^|[^a-z0-9])DDP[ ._-]*(2[ ._-]0|5[ ._-]1|7[ ._-]1)(?=$|[^a-z0-9])/ig, match;
    while ((match = audio.exec(text))) {
      var label = 'DDP' + match[2].replace(/[ _-]/g,'.');
      if (tags.indexOf(label) < 0) tags.push(label);
    }
    return tags;
  }
  function hash(item) {
    var value = String(item.hash || '').trim();
    if (!value) {
      var match = /[?&]xt=([^&]+)/i.exec(String(item.magnet || ''));
      if (!match) return '';
      try { value = decodeURIComponent(match[1]); } catch (_) { return ''; }
      if (!/^urn:btih:/i.test(value)) return '';
      value = value.slice(9);
    }
    if (/^[a-f0-9]{40}$/i.test(value)) return value.toLowerCase();
    if (!/^[a-z2-7]{32}$/i.test(value)) return '';
    var alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bits = 0, buffer = 0, result = '';
    value.toUpperCase().split('').forEach(function (letter) {
      buffer = (buffer << 5) | alphabet.indexOf(letter); bits += 5;
      if (bits >= 8) { bits -= 8; var byte = (buffer >> bits) & 255; result += (byte < 16 ? '0' : '') + byte.toString(16); }
    });
    return result;
  }
  function playback(item, entries, kind, selected) {
    var rows = entries[hash(item)] || [], season = item.season != null ? Number(item.season) : selected && selected.season != null ? Number(selected.season) : null;
    var episode = Number(item.episode || (selected || {}).episode || 0);
    if (kind === 'tv' && episode > 0) {
      rows = rows.filter(function (row) { return Number(row.episode) === episode && (season == null || Number(row.season) === season); });
    } else if (kind === 'tv' && season != null) {
      rows = rows.filter(function (row) { return Number(row.season) === season; });
    }
    if (!rows.length) return null;
    var row = rows.slice().sort(function (a,b) { return Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || Number(b.progress || 0) - Number(a.progress || 0); })[0];
    var percent = row.completed ? 100 : Math.max(0, Math.min(100, Number(row.progress || 0) * 100));
    var label = row.completed ? flickText('已看完') : flickText('已观看 ') + Math.round(percent) + '% · ' + Math.max(1, Math.floor(Number(row.position) / 60)) + flickText(' 分钟');
    if (kind === 'tv' && !episode && row.episode > 0) label = flickText('第 ') + row.episode + flickText(' 集 · ') + label;
    return {percent:percent,label:label};
  }
  function resumeCandidates(items, entries, kind, identity) {
    var seen = {}, result = [], selected = identity || {};
    (items || []).forEach(function (item) {
      var key = hash(item);
      if (!key || seen[key]) return;
      var rows = entries[key] || [];
      if (kind === 'tv') {
        var selectedSeason=Number(selected.season)||0,selectedEpisode=Number(selected.episode)||0;
        if(item.episodeConflict||(item.seriesPack&&(selectedSeason||selectedEpisode)))return;
        var itemSeason=Number(item.season)||0,itemEpisode=Number(item.episode)||0;
        if(selectedEpisode>0&&((selectedSeason>0&&itemSeason>0&&itemSeason!==selectedSeason)||(itemEpisode>0&&itemEpisode!==selectedEpisode)))return;
        var season = selectedSeason > 0 ? selectedSeason : itemSeason || null;
        var episode = selectedEpisode > 0 ? selectedEpisode : item.pack ? 0 : itemEpisode;
        if (episode > 0) rows = rows.filter(function (row) { return Number(row.episode) === episode && (season == null || Number(row.season) === season); });
        else if (season != null) rows = rows.filter(function (row) { return Number(row.season) === season; });
      }
      if (!rows.length) return;
      var row = rows.slice().sort(function (a,b) { return Number(b.updatedAt || 0) - Number(a.updatedAt || 0) || Number(b.progress || 0) - Number(a.progress || 0); })[0];
      if (!row.completed && !(Number(row.position) > 0 && Number(row.duration) > 0)) return;
      seen[key] = true;
      result.push({item:item,hash:key,fileId:typeof row.fileId==='string'?row.fileId:'',progress:row.completed ? 100 : Math.max(0,Math.min(100,Number(row.progress || 0)*100)),updatedAt:Number(row.updatedAt || 0),position:Number(row.position || 0),duration:Number(row.duration || 0),completed:!!row.completed,episode:Number(row.episode || 0),season:Number(row.season || 0)});
    });
    result.sort(function (a,b) { return b.updatedAt-a.updatedAt || b.progress-a.progress || a.hash.localeCompare(b.hash); });
    return result;
  }
  // A saved file ID is stronger than a filename guess, but only inside the same
  // torrent and with no contradiction in the recorded episode. Old history
  // without a file ID may resume only a unique, explicitly parsed season/episode.
  function resumeFile(resolvedHash, target, videos, parseEpisode) {
    if (!target) return null;
    var expected = hash({hash:target.hash}), actual = hash({hash:resolvedHash});
    if (!expected || expected !== actual) return null;
    var season = Number(target.season) || 0, episode = Number(target.episode) || 0;
    var fileID = String(target.fileId || ''), match = /^([a-f0-9]{40}):(0|[1-9][0-9]*)$/i.exec(fileID);
    var index = match ? Number(match[2]) : null;
    if (fileID && (!match || match[1].toLowerCase() !== expected || !isFinite(index) || index > 2147483647)) return null;
    if (!fileID && !(season > 0 && episode > 0)) return null;
    var matches = (videos || []).filter(function (file) {
      var fileIndex=Number(file.index);
      if(file.index==null||!isFinite(fileIndex)||fileIndex<0||Math.floor(fileIndex)!==fileIndex)return false;
      var info = parseEpisode(file, 0);
      if (fileID) {
        return file.index != null && Number(file.index) === index &&
          !(season > 0 && info.season > 0 && info.season !== season) &&
          !(episode > 0 && info.episode > 0 && info.episode !== episode);
      }
      return info.season === season && info.episode === episode;
    });
    return matches.length === 1 ? matches[0] : null;
  }
  function options(items, field) {
    var seen = {}, result = [];
    items.forEach(function (item) { if ((field==='season'||field==='episode')&&(item.seriesPack||item.episodeConflict)) return; var values = field === 'provider' ? item.providers || [item.provider] : [item[field]]; values.forEach(function (value) { if (value != null && value !== '' && !seen[value]) { seen[value] = true; result.push(String(value)); } }); });
    return result.sort(function (a, b) { return field === 'quality' ? rank(b) - rank(a) : field === 'season' || field === 'episode' ? Number(a) - Number(b) : a.localeCompare(b); });
  }
  function matches(item, filters) {
    if (item.episodeConflict) return false;
    return ['quality', 'provider', 'codec', 'release', 'season', 'episode'].every(function (field) {
      var value = filters[field]; if (value == null || value === '' || value === 'all') return true;
      if (field === 'provider') return (item.providers || [item.provider]).indexOf(value) >= 0;
      if ((field === 'season' || field === 'episode') && (item.seriesPack || item.episodeConflict)) return false;
      if (field === 'episode' && item.pack) return true;
      return String(item[field] == null ? 0 : item[field]) === String(value);
    });
  }
  function label(item, kind) { return kind === 'movie' ? item.quality || flickText('其他') : item.seriesPack ? flickText('多季 / 全剧合集') : item.pack ? flickText('第 ') + item.season + flickText(' 季 · 合集') : item.episode ? flickText('第 ') + item.season + flickText(' 季 · 第 ') + item.episode + flickText(' 集') : flickText('未标注季集'); }
  function group(items, kind, filters) {
    var groups = [], byKey = {};
    items.filter(function (item) { return matches(item, filters); }).forEach(function (item) {
      var key = kind === 'movie' ? item.quality || '其他' : item.seriesPack ? 'series-pack' : item.season + ':' + (item.pack ? 'pack' : item.episode || 0);
      var row = byKey[key]; if (!row) { row = { key: key, label: label(item, kind), quality: item.quality, season: item.season || 0, episode: item.episode || 0, pack: item.pack, seriesPack: item.seriesPack, items: [] }; byKey[key] = row; groups.push(row); }
      row.items.push(item);
    });
    groups.sort(function (a, b) { return kind === 'movie' ? rank(b.quality) - rank(a.quality) : ((a.seriesPack ? 100000 : a.season) - (b.seriesPack ? 100000 : b.season) || (a.pack ? 100000 : a.episode) - (b.pack ? 100000 : b.episode)) * (filters.order === 'desc' ? -1 : 1); });
    groups.forEach(function (row) { row.items.sort(function (a,b) { return kind === 'movie' ? rank(b.quality) - rank(a.quality) || (b.seeders || 0) - (a.seeders || 0) : (b.seeders || 0) - (a.seeders || 0) || rank(b.quality) - rank(a.quality); }); });
    return groups;
  }
  // Sources may report richer index counts. Recent observed values,
  // including zero, outrank raw reports for a duplicate hash; retain pairs.
  // These are not the TV's current connections or a throughput measurement.
  function countWins(current,item) {
    var a=current.counts,b=item.counts;
    if(!a&&!b)return (Number(item.seeders)||0)>(Number(current.seeders)||0);
    var af=!!(a&&a.basis==='observed'),bf=!!(b&&b.basis==='observed');
    if(af!==bf)return bf;
    var as=!!(a&&a.basis==='stale'),bs=!!(b&&b.basis==='stale');
    if(as!==bs)return !bs;
    if(af&&bf&&Number(a.seenAt)!==Number(b.seenAt))return Number(b.seenAt)>Number(a.seenAt);
    var ak=!a||a.seeders!=null,bk=!b||b.seeders!=null;
    if(ak!==bk)return bk;
    var ac=Number(current.seeders)||0,bc=Number(item.seeders)||0;
    if(ac!==bc)return bc>ac;
    if(a&&b)return a.peers==null&&b.peers!=null;
    return !!(b&&b.seeders!=null&&b.peers!=null);
  }
  function ordinaryRelease(value) {
    return /^(?:WEB(?:[-. ]?DL|RIP)?|Blu[-. ]?Ray|REMUX|BDRip|BRRip|HDRip|DVDRip|HDTV)$/i.test(String(value||'').trim());
  }
  function captureLabel(item) {
    var value=String(item.sourceCapture||'');
    if(item.captureConflict||ordinaryRelease(item.release))return null;
    if (['CAM','HDCAM','HDTS','TELESYNC'].indexOf(value)>=0) return {label:flickText('枪版'),title:flickText('来源标记：')+value,tone:'cam'};
    if (value==='TC'||value==='HDTC') return {label:value+flickText('转制'),title:flickText('来源标记：')+value,tone:'special'};
    if (value==='SCR'||value==='DVDSCR') return {label:value+flickText('审片版'),title:flickText('来源标记：')+value,tone:'special'};
    return null;
  }
  function countLabels(item) {
    var c=item.counts;
    if(!c)return {seeders:flickText('做种 ')+(item.seeders||0),peers:flickText('连接 ')+(item.peers||0),hint:''};
    var observed=c.basis==='observed',stale=c.basis==='stale',hint=observed?flickText('来源观测统计，非当前连接或测速'):stale?flickText('来源旧索引统计，非当前连接或测速'):flickText('来源报告，非当前连接或测速');
    return {seeders:(observed?flickText('观测做种 '):stale?flickText('旧索引做种 '):flickText('索引做种 '))+(c.seeders==null?'—':c.seeders),peers:flickText('节点 ')+(c.peers==null?'—':c.peers),hint:hint};
  }
  function merge(lists, kind) {
    var byHash={},result=[];
    lists.forEach(function(items){(items||[]).forEach(function(item){
      var key=hash(item);if(!key)return;
      var current=byHash[key];
      if(!current){current={};Object.keys(item).forEach(function(k){current[k]=item[k];});current.hash=key;current.providers=[];byHash[key]=current;result.push(current);}
      else if(kind==='tv'&&!current.episodeConflict){
        var a=!!(current.season||current.episode||current.seriesPack),b=!!(item.season||item.episode||item.seriesPack);
        if(a&&b&&(Number(current.season||0)!==Number(item.season||0)||Number(current.episode||0)!==Number(item.episode||0)||!!current.pack!==!!item.pack||!!current.seriesPack!==!!item.seriesPack)){
          current.season=0;current.episode=0;current.pack=false;current.seriesPack=false;current.episodeConflict=true;
        }else if(!a&&b){current.season=item.season;current.episode=item.episode;current.pack=item.pack;current.seriesPack=item.seriesPack;}
      }
      // Same-hash contradictory version claims are not evidence of a cam.
      // Preserve the independently selected seed/live count fields below.
      var currentCapture=captureLabel(current),incomingCapture=captureLabel(item);
      if (current.captureConflict || item.captureConflict ||
          currentCapture&&ordinaryRelease(item.release) || incomingCapture&&ordinaryRelease(current.release) ||
          currentCapture&&incomingCapture&&currentCapture.tone!==incomingCapture.tone ||
          currentCapture&&incomingCapture&&currentCapture.tone==='special'&&currentCapture.label.replace(/^HD|^DVD/,'')!==incomingCapture.label.replace(/^HD|^DVD/,'')) {
        current.captureConflict=true;delete current.sourceCapture;
      } else if(!currentCapture&&incomingCapture)current.sourceCapture=item.sourceCapture;
      (item.providers||[item.provider]).forEach(function(p){if(p&&current.providers.indexOf(p)<0)current.providers.push(p);});
      if(countWins(current,item)){current.seeders=Number(item.seeders)||0;if(current.counts||item.counts){current.peers=Number(item.peers)||0;current.counts=item.counts;}}
      ['filename','codec','release','size','audio','bitDepth','magnet'].forEach(function(k){if(!current[k]&&item[k])current[k]=item[k];});
    });});
    return result;
  }
  // Presentation is shared by movie and television providers. Distinguish an
  // unavailable service from a successfully completed search with zero matches.
  function providerPresentation(site) {
    var count = (site.items || []).length, error = String(site.error || ''), code = String(site.code || ''), label, detail = '';
    if (site.loading) return {tone:'loading', label:site.revision>1?flickText('重新搜索中'):flickText('正在搜索'), detail:''};
    if (error) {
      if (code==='timeout'||/超时|timed?\s*out|timeout/i.test(error)) label=flickText('搜索超时');
      else if (code==='connection'||/连接失败|无法连接|network error/i.test(error)) label=flickText('连接失败');
      else if (/HTTP\s*([0-9]{3})/i.test(error)) label=flickText('服务异常 · HTTP ')+RegExp.$1;
      else if (code==='incomplete'||/响应中断|响应不完整/i.test(error)) label=flickText('响应不完整');
      else if (code==='invalid_response'||/解析|数据异常|标识不匹配/i.test(error)) label=flickText('来源数据异常');
      else {label=flickText('来源暂不可用');detail=error;}
      if (count) label += flickText(' · 保留上次结果');
      return {tone:'error',label:label,detail:detail};
    }
    if (site.partial) return {tone:'partial',label:count+flickText(' 个 · 部分结果'),detail:String(site.message||'')};
    if (!count) return {tone:'empty',label:flickText('无匹配结果'),detail:String(site.message||'')};
    return {tone:'ready',label:count+flickText(' 个资源'),detail:String(site.message||'')};
  }
  function emptySearchPresentation(data) {
    var all=data.providers||[],failed=all.filter(function(p){return p.status==='error'||p.status==='partial';});
    if(data.loading) return {tone:'loading',title:flickText('正在等待搜索结果'),detail:flickText('各来源独立搜索，有结果后会立即显示。')};
    if(all.length&&all.every(function(p){return p.status==='error';})) return {tone:'error',title:flickText('种子来源暂不可用'),detail:flickText('本次搜索未能完成，可单独重试失败来源，或重新搜索。')};
    if(failed.length) return {tone:'partial',title:flickText('部分来源暂不可用'),detail:flickText('已完成的来源暂无符合当前筛选的结果；可重试其他来源。')};
    if((data.items||[]).length) return {tone:'empty',title:flickText('当前筛选没有结果'),detail:flickText('可以调整季集或重置筛选，查看其他版本。')};
    return {tone:'empty',title:flickText('没有找到匹配的种子'),detail:flickText('来源已完成搜索，可稍后重新搜索。')};
  }
  return { rank: rank, mediaTags:mediaTags, options: options, matches: matches, group: group, hash:hash, playback:playback, resumeCandidates:resumeCandidates, resumeFile:resumeFile, merge:merge, countLabels:countLabels, captureLabel:captureLabel, providerPresentation:providerPresentation, emptySearchPresentation:emptySearchPresentation };
}));

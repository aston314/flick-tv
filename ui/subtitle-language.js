/* Offline subtitle language evidence; ES5, no network or script conversion. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./vendor/franc/franc.js'));
  else root.FlickSubtitleLanguage = factory(root.FlickFranc);
}(typeof window === 'object' ? window : this, function (franc) {
  'use strict';
  var aliases = {cmn:'zh',zho:'zh',chi:'zh',zht:'zh',chs:'zh',cht:'zh',eng:'en',jpn:'ja',kor:'ko',fra:'fr',fre:'fr',deu:'de',ger:'de',spa:'es',rus:'ru',ita:'it',por:'pt',pob:'pt',nld:'nl',dut:'nl',ara:'ar',tur:'tr',vie:'vi',pol:'pl',ces:'cs',cze:'cs',tha:'th',hin:'hi',ind:'id',heb:'he',ukr:'uk',swe:'sv',ell:'el',hun:'hu',rum:'ro',ron:'ro',fin:'fi',dan:'da',nor:'no'};
  function family(value) {
    var code = String(value || '').toLowerCase().replace(/_/g,'-').trim().split('-')[0];
    if (!code || code === 'auto' || code === 'und' || code === 'unknown') return '';
    // Cantonese is not a script tag, and must not imply traditional Chinese.
    return aliases[code] || code;
  }
  function subtitleScript(track) {
    var value = [
      track && track.lang_bcp47,
      track && track.language,
      track && track.lang_raw,
      track && track.title,
      track && track.display_title,
      track && track.lang_name
    ].filter(Boolean).join(' ').toLowerCase().replace(/_/g,'-');
    if (/zh-(?:hans|cn|sg)\b|\bchs\b|\bsc\b|\bgb\b|\bsimplified\b|简体|簡體|简中|簡中/i.test(value)) return 'Hans';
    if (/zh-(?:hant|tw|hk|mo)\b|\bzht\b|\bcht\b|\btc\b|\bbig5\b|\btraditional\b|繁体|繁體|繁中|正體|正体/i.test(value)) return 'Hant';
    return '';
  }
  function preference(track, languages) {
    track = track || {};
    var code = track.lang_bcp47 || track.language || track.lang_raw || '';
    var base = family(code), script = subtitleScript(track), language = 99;
    var wanted=String(languages || 'zh,en').split(',').concat(['zh','en']);
    for(var i=0;i<wanted.length;i+=1){
      if(!base || family(wanted[i])!==base)continue;
      if(base==='zh'){
        var desired=subtitleScript({language:wanted[i]}) || 'Hans';
        language=i*4+(script===desired ? 0 : script ? 1 : 2);
      }else language=i*4;
      break;
    }
    if (language === 99) return null;
    return {
      language: language,
      image: track.image ? 1 : 0,
      forced: (track.is_forced || track.forced) ? 1 : 0,
      preferred: (track.is_default || track.default) ? 1 : 0,
      id: Number(track.id == null ? track.track_id : track.id) || 0
    };
  }
  function comparePreference(a, b, languages) {
    var left = preference(a,languages), right = preference(b,languages);
    if (!left) return right ? 1 : 0;
    if (!right) return -1;
    var keys = ['language','image','forced'];
    for (var i=0;i<keys.length;i+=1) if (left[keys[i]] !== right[keys[i]]) return left[keys[i]] - right[keys[i]];
    if (left.preferred !== right.preferred) return right.preferred - left.preferred;
    return 0;
  }
  function compare(a, b, languages) {
    var order = comparePreference(a,b,languages), left = preference(a,languages), right = preference(b,languages);
    return order || (left && right ? left.id - right.id : 0);
  }
  function preferred(tracks, languages) {
    var best = null, bestScore = null;
    (tracks || []).forEach(function (track) {
      var score = preference(track,languages);
      if (!score) return;
      if (!bestScore || compare(track,best,languages) < 0) {
        best = track; bestScore = score;
      }
    });
    return best;
  }
  function clean(value) {
    return String(value || '').replace(/\{[^}]*\}/g,'').replace(/<[^>]*>/g,'').replace(/\\[Nn]/g,'\n')
      .replace(/https?:\/\/\S+|www\.\S+/gi,'').replace(/&[a-z#0-9]+;/gi,' ').trim();
  }
  function count(value, pattern) { return (value.match(pattern) || []).length; }
  function script(value) {
    if (/[\u3040-\u30ff]/.test(value)) return 'ja';
    if (/[\uac00-\ud7af]/.test(value)) return 'ko';
    if (/[\u4e00-\u9fff]/.test(value) && count(value,/[a-z]/gi) < 8) return 'han';
    return '';
  }
  function credit(value) { return /字幕组|字幕組|翻译制作|翻譯製作|字幕[：:]|subtitles?\s+(by|from)|sync(?:ed)?\s+(by|and)|opensubtitles|addic7ed/i.test(value); }
  function Inspector(source) { this.source = family(source); this.cache = {}; this.keys = []; this.dominant = ''; }
  Inspector.prototype.detect = function (value) {
    var text = clean(value).slice(0,2048), key = '$' + text;
    if (this.cache[key]) return this.cache[key];
    var kind = script(text), lang = '', size = text.replace(/[\s\d.,!?，。！？…:：;；"'“”‘’()-]/g,'').length;
    // Kana/Hangul are decisive script evidence; Han alone can also be Japanese.
    if (kind === 'ja' || kind === 'ko') lang = kind;
    else if (franc && text.length >= 10 && (kind === 'han' || text.length >= 20)) {
      var ranks = franc.francAll(text), top = ranks[0];
      if (top && top[0] !== 'und' && (!ranks[1] || top[1] - ranks[1][1] >= 0.18)) lang = family(top[0]);
    }
    if (lang === 'zh' && this.source === 'ja') lang = '';
    var result = {text:text,language:lang,script:kind,size:size,credit:credit(text)};
    this.cache[key] = result; this.keys.push(key);
    if (this.keys.length > 512) delete this.cache[this.keys.shift()];
    return result;
  };
  Inspector.prototype.sample = function (cues) {
    var counts = {}, sizes = {}, seen = {}, valid = 0, texts = [];
    // Natural subtitle order, before the playback-priority queue. Bound CPU work
    // even for full-length ASS tracks and MPV's growing rolling buffer.
    for (var i=0, tried=0;i<cues.length && tried<48 && valid<24;i+=1) {
      var text = clean(cues[i].text), key = '$' + text;
      if (!text || seen[key]) continue;
      seen[key] = true; tried += 1;
      var item = this.detect(text);
      if (item.credit) continue;
      if (item.size >= 2 && texts.length < 24) texts.push(text);
      if (!item.language) continue;
      valid += 1; counts[item.language] = (counts[item.language] || 0) + 1;
      sizes[item.language] = (sizes[item.language] || 0) + item.size;
    }
    this.dominant = '';
    for (var lang in counts) if (Object.prototype.hasOwnProperty.call(counts,lang) && valid >= 3 && counts[lang] >= 3 && counts[lang] >= Math.ceil(valid*0.7) && sizes[lang] >= 48) this.dominant = lang;
    // Sparse embedded captions often consist entirely of lines shorter than
    // franc's minimum. Require several independent groups before inferring a
    // track from these; never decide from one greeting or a single Han cue.
    if (!this.dominant && valid < 3 && texts.length >= 9) {
      counts = {}; sizes = {}; var groups = Math.floor(texts.length/3);
      for (var j=0;j<groups;j+=1) {
        var group = this.detect(texts.slice(j*3,j*3+3).join(' '));
        if (!group.language) continue;
        counts[group.language] = (counts[group.language] || 0) + 1;
        sizes[group.language] = (sizes[group.language] || 0) + group.size;
      }
      for (lang in counts) if (Object.prototype.hasOwnProperty.call(counts,lang) && counts[lang] >= 3 && counts[lang] >= Math.ceil(groups*0.7) && sizes[lang] >= 48) this.dominant = lang;
    }
  };
  Inspector.prototype.same = function (cue, target) {
    target = family(target);
    if (!target) return false;
    var item = this.detect(cue.text), lines = item.text.split(/\r?\n/);
    // A cue with an existing complete target-language line is already bilingual.
    // Keep it intact instead of sending it away and adding another copy.
    if (lines.length > 1) for (var i=0;i<lines.length;i+=1) {
      var line = this.detect(lines[i]);
      if (!line.credit && line.language === target && line.size >= (target === 'zh' ? 10 : 24)) return true;
    }
    if (item.language && item.language !== target) return false;
    if ((item.script === 'ja' && target !== 'ja') || (item.script === 'ko' && target !== 'ko')) return false;
    if (target === 'zh') {
      if (this.source === 'ja' || count(item.text,/[a-z]/gi) >= 8) return false;
      if (item.script !== 'han' && /[a-z]/i.test(item.text)) return false;
    } else if (item.script === 'han' && target !== 'ja') return false;
    if (this.source === target) return true;
    // Strong individual evidence also covers target-language lines in a mixed
    // track. Short/ambiguous cues still need metadata or the document sample.
    if (item.language === target && item.size >= (target === 'zh' ? 16 : 48)) return true;
    if (this.dominant !== target) return false;
    if (item.language === target) return true;
    // Only Chinese can extend the sample verdict to brief Han-only lines.
    // Short Latin text remains ambiguous when no track language is provided.
    return target === 'zh' && item.script === 'han' && count(item.text,/[\u4e00-\u9fff]/g) >= 2;
  };
  return {family:family,Inspector:Inspector,preference:preference,comparePreference:comparePreference,compare:compare,preferred:preferred};
}));

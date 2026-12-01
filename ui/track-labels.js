/* Locale-aware subtitle presentation. Identity/normalization stays in Go. ES5. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.FlickTrackLabels = factory(root);
}(typeof window === 'object' ? window : this, function (root) {
  'use strict';
  var words = {
    'zh': ['未知语言','默认','强制','字幕轨道'],
    'zh-Hant': ['未知語言','默認','強制','字幕軌道'],
    'en': ['Unknown language','Default','Forced','Subtitle track'],
    'ja': ['不明な言語','既定','強制','字幕トラック'],
    'ko': ['알 수 없는 언어','기본','강제','자막 트랙'],
    'fr': ['Langue inconnue','Par défaut','Forcés','Piste de sous-titres'],
    'de': ['Unbekannte Sprache','Standard','Erzwungen','Untertitelspur'],
    'es': ['Idioma desconocido','Predeterminado','Forzados','Pista de subtítulos'],
    'pt': ['Idioma desconhecido','Padrão','Forçadas','Faixa de legendas'],
    'ru': ['Неизвестный язык','По умолчанию','Принудительные','Дорожка субтитров']
  };
  var namers = {}, keys = [];
  function locale(value) {
    return String(value || (root.document && root.document.documentElement.lang) || 'zh-Hans').replace(/_/g,'-');
  }
  function dictionary(value) {
    var code = locale(value).toLowerCase(), base = code.split('-')[0];
    if (base === 'zh' && /hant|-(tw|hk|mo)(-|$)/.test(code)) return words['zh-Hant'];
    return words[base] || words.en;
  }
  function displayName(track, value) {
    var code = track.lang_bcp47, ui = locale(value), lang = ui.split('-')[0].toLowerCase();
    if (!code || code === 'und') return sourceName(track,ui);
    if (lang === 'zh' && code.indexOf('zh-') === 0) {
      if (code.indexOf('Hans') !== -1) return dictionary(ui) === words['zh-Hant'] ? '簡體中文' : '简体中文';
      if (code.indexOf('Hant') !== -1) return dictionary(ui) === words['zh-Hant'] ? '繁體中文' : '繁体中文';
    }
    var intl = root.Intl || (typeof Intl === 'object' ? Intl : null);
    if (intl && typeof intl.DisplayNames === 'function') {
      try {
        var namer = namers[ui];
        if (!namer) {
          namer = new intl.DisplayNames([ui],{type:'language',fallback:'none'}); namers[ui] = namer; keys.push(ui);
          if (keys.length > 4) delete namers[keys.shift()];
        }
        var name = namer.of(code); if (name && name !== code) return name;
      } catch (_) {}
    }
    return track.lang_name || track.lang_native || track.lang_english || dictionary(ui)[0];
  }
  function sourceName(track, value) {
    var candidates = [track.display_title,track.title,track.lang_raw,track.language];
    for (var i=0;i<candidates.length;i+=1) {
      var name = String(candidates[i] || '').trim();
      if (name) return name;
    }
    var id = track.track_id == null ? track.id : track.track_id;
    return dictionary(value)[3] + (id == null ? '' : ' ' + id);
  }
  function label(track, value) {
    if (!track) return dictionary(value)[0];
    var lexicon = dictionary(value), text = displayName(track,value);
    if (track.lang_bcp47 && track.lang_bcp47 !== 'und' && track.display_title) text += ' · ' + track.display_title;
    if (track.duplicate_index > 0) text += ' #' + track.duplicate_index;
    if (track.is_default) text += ' [' + lexicon[1] + ']';
    if (track.is_forced) text += ' [' + lexicon[2] + ']';
    if (track.is_sdh) text += ' [SDH]';
    if (track.codec_name) text += ' [' + track.codec_name + ']';
    return text;
  }
  function ordered(tracks) {
    return tracks.slice().sort(function (a,b) {
      var aw = typeof a.sort_priority === 'number' ? a.sort_priority : 5, bw = typeof b.sort_priority === 'number' ? b.sort_priority : 5;
      return aw - bw || Number(a.track_id || a.id) - Number(b.track_id || b.id);
    });
  }
  return {locale:locale,label:label,displayName:displayName,ordered:ordered};
}));

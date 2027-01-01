/* Shared offline locale selection for Android WebView and desktop. ES5. */
(function (root, factory) {
  var api=factory(root);
  if (typeof module==='object' && module.exports) module.exports=api;
  else root.FlickI18n=api;
}(typeof window==='object'?window:this,function(root){
  'use strict';
  var supported=['zh-CN','zh-TW','en-US'],key='flick.uiLanguage',current;
  function choice(v){return v==='system'||supported.indexOf(v)>=0?v:'system';}
  function normalize(v) {
    v=String(v||'').toLowerCase().replace(/_/g,'-');
    if(/^zh(?:-|$)/.test(v))return /(?:^|-)(hant|tw|hk|mo)(?:-|$)/.test(v)?'zh-TW':'zh-CN';
    return v?'en-US':'zh-CN';
  }
  function system(){
    var native=root.FlickTVApp;
    try{if(native&&typeof native.systemLanguage==='function'){var lang=native.systemLanguage();if(lang)return normalize(lang);}}catch(_){}
    var n=root.navigator||{};
    return normalize(n.languages&&n.languages[0]||n.language||n.userLanguage||'');
  }
  function resolve(v){v=choice(v);return v==='system'?system():v;}
  function stored(){
    try{var native=root.FlickTVApp;if(native&&typeof native.getUILanguage==='function'){var v=native.getUILanguage();if(v)return choice(v);}}catch(_){}
    try{return choice(root.localStorage.getItem(key));}catch(_){return 'system';}
  }
  function remember(v){
    v=choice(v);
    try{var native=root.FlickTVApp;if(native&&typeof native.setUILanguage==='function')native.setUILanguage(v);}catch(_){}
    try{root.localStorage.setItem(key,v);}catch(_){}
  }
  current=resolve(stored());
  function locale(){return current;}
  function set(v){ current=resolve(v); if(root.document&&root.document.documentElement)root.document.documentElement.lang=current; return current; }
  function t(value) {
    if(typeof value!=='string'||current==='zh-CN')return value;
    var pack=(root.FlickLocales||{})[current]||{};
    return Object.prototype.hasOwnProperty.call(pack,value)?pack[value]:value;
  }
  function applyStatic(doc){
    if(!doc)return;
    doc.documentElement.lang=current;
    Array.prototype.forEach.call(doc.querySelectorAll('[data-i18n]'),function(el){el.textContent=t(el.getAttribute('data-i18n'));});
    Array.prototype.forEach.call(doc.querySelectorAll('[data-i18n-aria]'),function(el){el.setAttribute('aria-label',t(el.getAttribute('data-i18n-aria')));});
    var version=doc.querySelector('.startup-version');if(version&&current==='en-US')version.textContent=version.textContent.replace(/^版本\s*/,'Version ');
    else if(version&&current==='zh-TW')version.textContent=version.textContent.replace(/^版本\s*/,'版本 ');
  }
  // Only the confirmed preference is cached for synchronous startup. A reload
  // discards in-memory catalog pages in the old locale, not persisted history.
  function sync(v,returnToSettings){
    v=choice(v);var changed=resolve(v)!==current;
    remember(v);
    if(changed&&root.location&&typeof root.location.reload==='function'){
      // Avoid a reload loop if storage is unavailable: set the new locale in
      // the existing document instead (the normal hosts provide storage).
      if(resolve(stored())===resolve(v)){try{if(returnToSettings)root.sessionStorage.setItem('flick.returnToSettings','1');}catch(_){}root.location.reload();return true;}
      set(v);applyStatic(root.document);
    }
    return false;
  }
  function takeReturn(){try{var yes=root.sessionStorage.getItem('flick.returnToSettings')==='1';root.sessionStorage.removeItem('flick.returnToSettings');return yes;}catch(_){return false;}}
  if(root.document&&root.document.documentElement)root.document.documentElement.lang=current;
  return {locale:locale,normalize:normalize,resolve:resolve,choice:choice,remember:remember,sync:sync,set:set,t:t,applyStatic:applyStatic,takeReturn:takeReturn};
}));

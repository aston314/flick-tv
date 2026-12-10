const test=require('node:test'),assert=require('node:assert/strict');
const Language=require('./subtitle-language.js');
global.window={FlickPlayerModel:require('./player-model.js'),FlickSubtitles:require('./subtitles.js'),FlickTranslation:require('./translation.js'),FlickSubtitleLanguage:Language};
global.document={};require('./player.js');const Player=window.FlickPlayer;

function setup(){
 const prefs={subtitleLanguages:'chi',subtitleSize:28,subtitleOrder:'original-first',subtitleTranslationMode:'off',subtitleTranslationTarget:'zh'};
 const saved=[],configured=[],orders=[],shown=[],focused=[];let searches=0,selected=0;
 const p=Object.assign(Object.create(Player.prototype),{item:{id:'one'},model:{position:1},subtitleLanguageReturn:'subtitle-settings',
  options:{preferences:()=>prefs,persistPreferences:()=>saved.push({...prefs}),focus:id=>focused.push(id)},
  translator:{mode:'off',target:'zh',configure(mode,target){configured.push([mode,target]);this.mode=mode;this.target=target;}},
  overlay:{setOrder:value=>orders.push(value)},showControls(){},showMenu:name=>shown.push(name),restoreCachedTracks(){},
  autoSelectPreferredSubtitle(){selected++;},searchSubtitles(){searches++;}
 });
 return {p,prefs,saved,configured,orders,shown,focused,get searches(){return searches;},get selected(){return selected;}};
}

test('confirmed subtitle changes persist before closing and a fresh player restores them',()=>{
 const h=setup(),{p,prefs,saved}=h;
 p.menuAction('translation-mode-bilingual');assert.equal(saved.at(-1).subtitleTranslationMode,'bilingual');
 p.menuAction('translation-target-zh-TW');assert.equal(saved.at(-1).subtitleTranslationTarget,'zh-TW');
 p.menuAction('translation-order-translation-first');assert.equal(saved.at(-1).subtitleOrder,'translation-first');
 p.menuAction('subtitle-language-eng');assert.equal(saved.at(-1).subtitleLanguages,'eng');assert.equal(h.selected,1);
 assert.equal(h.shown.at(-1),'subtitle-settings');assert.equal(h.focused.at(-1),'subtitle-setting-language');
 assert.deepEqual(h.configured,[['bilingual','zh'],['bilingual','zh-TW']]);
 const next=Object.assign(Object.create(Player.prototype),{translationMode:'translated',translationTarget:'ja',options:{preferences:()=>prefs}});
 next.restoreSubtitlePreferences();assert.equal(next.translationMode,'bilingual');assert.equal(next.translationTarget,'zh-TW');
 prefs.subtitleTranslationMode='off';next.restoreSubtitlePreferences();assert.equal(next.translationMode,'off');
});

test('language selection keeps settings separate from starting a subtitle search',()=>{
 const {p,shown,saved}=setup();
 p.menuAction('subtitle-setting-language');assert.equal(p.subtitleLanguageReturn,'subtitle-settings');
 p.menuAction('subtitle-language-zht');assert.equal(shown.at(-1),'subtitle-settings');assert.equal(saved.at(-1).subtitleLanguages,'zht');
 p.action('subtitle-download');assert.equal(p.subtitleLanguageReturn,'subtitle-download');assert.equal(shown.at(-1),'subtitle-language');
 p.menuAction('subtitle-language-eng');assert.equal(shown.at(-1),'subtitle-download');assert.equal(saved.at(-1).subtitleLanguages,'eng');
});

test('Back from subtitle preference submenus returns to its setting row',()=>{
 const {p,shown,focused}=setup();let closed=0;p.closeMenu=()=>closed++;
 for(const [menu,focus] of [['subtitle-size','subtitle-setting-size'],['subtitle-language','subtitle-setting-language'],['subtitle-translation','subtitle-setting-translation'],['translation-language','translation-language'],['translation-order','subtitle-setting-order'],['subtitle-delay','subtitle-setting-delay']]){
  p.menu=menu;p.back();assert.equal(shown.at(-1),'subtitle-settings');assert.equal(focused.at(-1),focus);
 }
 assert.equal(closed,0);p.menu='subtitle-settings';p.back();assert.equal(closed,1);
});

test('saved language priorities change automatic choices without relying on track IDs',()=>{
 const tracks=[{id:1,language:'chi',title:'简体'},{id:2,language:'zht'},{id:3,language:'eng'},{id:4,language:'jpn'},{id:5,language:'fra'},{id:6,language:'sv'}];
 for(const [pref,id] of [['zh,en',1],['eng',3],['zht',2],['jpn',4],['fre',5],['swe',6]])assert.equal(Language.preferred(tracks,pref).id,id,pref);
 assert.equal(Language.preferred([tracks[0],tracks[1]],'eng').id,1,'missing preferred language retains Chinese/English fallback');
});

test('save failure remains retryable in player and saving never hides the focused retry action',()=>{
 const note={},retry={hidden:true,setAttribute(k,v){this[k]=v;},removeAttribute(k){delete this[k];},getAttribute:()=>null,classList:{toggle(){}},querySelector:()=>null};
 let state={error:true,saving:false},focus='subtitle-preferences-retry',retries=0;
 const p=Object.assign(Object.create(Player.prototype),{menu:'subtitle-settings',root:{querySelector:s=>s==='[data-subtitle-preferences-status]'?note:s==='[data-subtitle-preferences-retry]'?retry:s.includes('.focusable')?{getAttribute:()=> 'subtitle-setting-language'}:null},options:{preferenceStatus:()=>state,retryPreferences(){retries++;},currentFocus:()=>focus,focus:id=>focus=id}});
 p.updateSubtitlePreferencesStatus();assert.equal(retry.hidden,false);assert.match(note.textContent,/尚未保存/);
 p.menuAction('subtitle-preferences-retry');assert.equal(retries,1);
 state={error:false,saving:true};p.updateSubtitlePreferencesStatus();assert.equal(retry.hidden,false);assert.equal(retry['aria-disabled'],'true');
 p.menuAction('subtitle-preferences-retry');assert.equal(retries,1);
 state={error:false,saving:false};p.updateSubtitlePreferencesStatus();assert.equal(retry.hidden,true);assert.equal(focus,'subtitle-setting-language');assert.match(note.textContent,/下次播放沿用/);
});

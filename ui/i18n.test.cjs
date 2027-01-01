const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
function runtime(lang,stored){
 let pref=stored, reloads=0;
 let root={navigator:{language:lang},document:{documentElement:{}},localStorage:{getItem:()=>pref,setItem:(k,v)=>{pref=v}},location:{reload:()=>{reloads++}}};
 root.window=root;const ctx=vm.createContext(root);
 for(const file of ['locales/zh-CN.js','locales/zh-TW.js','locales/en-US.js','i18n.js'])vm.runInContext(fs.readFileSync(__dirname+'/'+file,'utf8'),ctx);
 return {root,api:root.FlickI18n,reloads:()=>reloads};
}
test('system locale maps Chinese scripts and English fallback',()=>{
 for(const [system,expected] of [['zh-Hans-CN','zh-CN'],['zh-Hant-HK','zh-TW'],['zh-TW','zh-TW'],['zh-MO','zh-TW'],['en-GB','en-US'],['ja-JP','en-US']])assert.equal(runtime(system).api.locale(),expected);
});
test('manual choice survives restart; all language packs share static keys',()=>{
 const r=runtime('en-US','zh-TW'),packs=r.root.FlickLocales;
 assert.equal(r.api.locale(),'zh-TW');assert.equal(r.api.t('设置'),'設定');
 assert.equal(r.api.t('Synthetic Title'),'Synthetic Title');
 for(const l of ['zh-TW','en-US'])assert.deepEqual(Object.keys(packs[l]).sort(),Object.keys(packs['zh-CN']).sort());
 assert.equal(r.api.sync('en-US'),true);assert.equal(r.reloads(),1);
 assert.equal(runtime('zh-CN','en-US').api.t('继续观看'),'Continue Watching');
});
test('unsupported preference is treated as system; unchanged effective locale never reloads',()=>{
 const r=runtime('en-US','system');assert.equal(r.api.sync('unknown'),false);
 assert.equal(r.api.sync('en-US'),false);assert.equal(r.reloads(),0);
 assert.equal(r.api.t('界面语言'),'Interface language');
});

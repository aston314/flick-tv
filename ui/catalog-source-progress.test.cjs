const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout,requestAnimationFrame:fn=>fn(),FlickSourceModel:require('./source-model')};
require('./catalog.js');require('./catalog-source-progress.js');
const Catalog=window.FlickCatalog;
function harness(){
 const requests=[],hash='a'.repeat(40),label={textContent:''},fill={style:{}},region={hidden:true,querySelector:s=>s==='[data-source-progress-label]'?label:fill};
 const attrs={'data-source':'0'},node={textContent:'资源',getAttribute:k=>attrs[k]||null,setAttribute:(k,v)=>attrs[k]=v,querySelector:()=>region},status={textContent:''};
 const c=Object.create(Catalog.prototype);
 Object.assign(c,{active:true,sourceOpen:true,sourceMode:'torrent',detail:{kind:'tv',tmdbId:42},sourceGeneration:1,sourceData:{items:[{hash,season:1,episode:2}]},sourceFilters:{},visibleSources:[{hash,season:1,episode:2}],pending:[],sourceLayer:{querySelectorAll:()=>[node],querySelector:()=>status},options:{request(path,method,body,done){const r={path,method,body,done,abort(){this.aborted=true;}};requests.push(r);return r;}}});
 return{c,requests,hash,label,fill,region,status};
}
test('source progress paints existing card nodes without replacing results',()=>{
 const {c,requests,hash,label,fill,region}=harness();c.refreshSourceProgress();
 assert.equal(requests[0].path,'/api/catalog/source-progress');assert.deepEqual(requests[0].body.hashes,[hash]);
 requests[0].done(null,{items:{[hash]:[{season:1,episode:2,progress:.5,position:600,updatedAt:1}]}});
 assert.equal(region.hidden,false);assert.equal(fill.style.width,'50%');assert.match(label.textContent,/已观看 50%/);
 c.refreshSourceProgress();requests[1].done(null,{items:{}});assert.equal(region.hidden,true);
});
test('large source sets use sequential batches and keep the current resource focus',()=>{
 const {c,requests,hash,region}=harness(),focused=[];
 c.sourceData.items=Array.from({length:1001},(_,i)=>({hash:i===0?hash:i.toString(16).padStart(40,'0')}));
 c.options.focus=id=>focused.push(id);
 global.document={activeElement:{getAttribute:()=> 'catalog-source-0'}};
 try{
  c.refreshSourceProgress();assert.equal(requests.length,1);assert.equal(requests[0].body.hashes.length,1000);
  requests[0].done(null,{items:{[hash]:[{season:1,episode:2,progress:.5,position:600}]}});
  assert.equal(requests.length,2);assert.equal(requests[1].body.hashes.length,1);assert.equal(region.hidden,true);
  requests[1].done(null,{items:{}});assert.equal(region.hidden,false);assert.deepEqual(focused,['catalog-source-0']);
 }finally{delete global.document;}
});
test('pack progress follows current episode filters instead of a previously opened episode',()=>{
 const {c,hash,label,fill,region}=harness();
 c.visibleSources=[{hash,season:1,pack:true}];c.selectedEpisode={season:1,episode:1};
 c.sourceProgress={[hash]:[{season:1,episode:1,progress:.8,position:1200,updatedAt:1},{season:1,episode:2,progress:.2,position:300,updatedAt:2}]};
 c.sourceFilters={season:'1',episode:'2'};c.paintSourceProgress();assert.equal(fill.style.width,'20%');
 c.sourceFilters.episode='3';c.paintSourceProgress();assert.equal(region.hidden,true);
 c.sourceFilters.episode='all';c.paintSourceProgress();assert.match(label.textContent,/第 2 集/);assert.equal(region.hidden,false);
});
test('old progress responses cannot overwrite a new selection or a closed dialog; errors retain existing progress',()=>{
 const {c,requests,hash,region,status}=harness();c.refreshSourceProgress();const old=requests[0];c.refreshSourceProgress();assert.equal(old.aborted,true);
 old.done(null,{items:{[hash]:[{season:1,episode:2,progress:.8,position:10}]}});assert.equal(region.hidden,true);
 requests[1].done(null,{items:{[hash]:[{season:1,episode:2,progress:.4,position:10}]}});assert.equal(region.hidden,false);
 c.refreshSourceProgress();requests[2].done(new Error('offline'));assert.equal(region.hidden,false);assert.equal(status.textContent,'观看进度暂时无法读取');
 c.refreshSourceProgress();c.sourceOpen=false;requests[3].done(null,{items:{}});assert.equal(region.hidden,false);
});

const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout,requestAnimationFrame:fn=>fn(),FlickSourceModel:require('./source-model'),FlickFocusModel:require('./focus-model')};
require('./catalog.js');require('./catalog-source-progress.js');
const Catalog=window.FlickCatalog;

test('resume row renders unfiltered played seeds as compact resolution and progress-ring shortcuts',()=>{
 const hashA='a'.repeat(40),hashB='b'.repeat(40),played=[],buttons=[];
 const section={hidden:true},status={textContent:''};
 const row={
  innerHTML:'',
  contains:()=>false,
  querySelectorAll(){
   return buttons;
  }
 };
 Object.defineProperty(row,'innerHTML',{get(){return this.html;},set(value){
  this.html=value;buttons.length=0;
  const matches=value.matchAll(/data-focus="([^"]+)" data-source-resume-index="(\d+)"/g);
  for(const match of matches){const attrs={'data-focus':match[1],'data-source-resume-index':match[2]};buttons.push({onclick:null,getAttribute:key=>attrs[key]||null});}
 }});
 const layer={
  querySelectorAll:()=>[],
  querySelector(selector){
   if(selector==='[data-source-progress-status]')return status;
   if(selector==='[data-source-resume-section]')return section;
   if(selector==='[data-source-resume-row]')return row;
   const match=selector.match(/^\[data-focus="([^"]+)"\]$/);
   return match?buttons.find(b=>b.getAttribute('data-focus')===match[1])||null:null;
  }
 };
 const items=[
  {hash:hashA,quality:'1080p',size:'2.4 GB',magnet:'magnet:?xt=urn:btih:'+hashA},
  {hash:hashB,quality:'2160p',size:'7 GB',magnet:'magnet:?xt=urn:btih:'+hashB}
 ];
 const c=Object.create(Catalog.prototype);
 Object.assign(c,{sourceLayer:layer,sourceData:{items},sourceProgress:{
  [hashA]:[{position:500,duration:1000,progress:.5,updatedAt:10}],
  [hashB]:[{position:900,duration:1000,progress:.9,updatedAt:20}]
 },sourceIdentity:{kind:'movie',tmdbId:42},detail:{kind:'movie',tmdbId:42,title:'电影'},sourceFilters:{quality:'2160p'},options:{
  escape:String,playMagnet:(...args)=>played.push(args),focus:()=>true
 }});
 c.paintSourceProgress();
 assert.equal(section.hidden,false);
 assert.equal(c.sourceResumeItems.length,2,'the quality filter does not restrict the shortcut row');
 assert.match(row.innerHTML,/source-resume-progress/);
 assert.match(row.innerHTML,/1080p/);assert.match(row.innerHTML,/2160p/);
 assert.match(row.innerHTML,/2\.4 GB/);assert.match(row.innerHTML,/已观看 50%/);
 assert.ok(row.innerHTML.indexOf(hashB)<row.innerHTML.indexOf(hashA),'most recently watched seed comes first');
 buttons[0].onclick.call(buttons[0]);
 assert.equal(played.length,1);assert.equal(played[0][0],items[1].magnet);
 assert.equal(played[0][1],'catalog-source-resume-'+hashB);
});

test('resume row has a horizontal path and vertical links to filters and regular results',()=>{
 const {c,focused}=(()=>{const focused=[],x=Object.create(Catalog.prototype);x.active=true;x.sourceOpen=true;x.sourceMode='torrent';x.options={focus:id=>{focused.push(id);return true;}};return{c:x,focused};})();
 function button(id,left,top,width=82){return{parentNode:null,getAttribute:name=>name==='data-focus'?id:null,getBoundingClientRect:()=>({left,top,width,height:106})};}
 const quick=[button('resume-a',100,210),button('resume-b',190,210),button('resume-c',280,210)];
 const row={classList:{contains:name=>name==='source-resume-row'},querySelectorAll:()=>quick};
 const toolbarButtons=[button('filter-a',100,100),button('filter-b',220,100)];
 const toolbar={classList:{contains:name=>name==='source-filterbar'},querySelectorAll:()=>toolbarButtons};
 const card=button('source-card',100,350,300),grid={classList:{contains:name=>name==='source-grid'},children:[card]};card.parentNode=grid;
 quick.forEach(n=>n.parentNode=row);toolbarButtons.forEach(n=>n.parentNode=toolbar);
 const section={hidden:false};
 const scope={contains:()=>true,querySelector(selector){
  if(selector==='.source-filter-options')return{hidden:true};
  if(selector==='[data-source-resume-section]')return section;
  if(selector==='.source-resume-row')return row;
  if(selector==='.source-filterbar-tv'||selector==='.source-filterbar')return toolbar;
  if(selector==='.source-results .source-grid')return grid;
  if(selector==='.source-grid')return grid;
  return null;
 },querySelectorAll(selector){return selector==='.source-grid'?[grid]:[];}};
 Object.assign(c,{sourceLayer:scope});
 c.move(quick[1],'right');assert.equal(focused.at(-1),'resume-c');
 c.move(quick[1],'left');assert.equal(focused.at(-1),'resume-a');
 c.move(quick[1],'down');assert.equal(focused.at(-1),'source-card');
 c.move(quick[1],'up');assert.equal(focused.at(-1),'filter-b');
 c.move(card,'up');assert.equal(focused.at(-1),'resume-b');
});

test('the final TV filter row enters the shortcut row before the regular results',()=>{
 const focused=[],c=Object.create(Catalog.prototype);
 function button(id){return{parentNode:null,getAttribute:name=>name==='data-focus'?id:null};}
 const toolbarButtons=Array.from({length:8},(_,i)=>button('tv-filter-'+i));
 const toolbar={classList:{contains:name=>name==='source-filterbar-tv'},querySelectorAll:()=>toolbarButtons};
 toolbarButtons.forEach(n=>n.parentNode=toolbar);
 const quick=[button('resume-1'),button('resume-2')];
 const row={querySelectorAll:()=>quick};quick.forEach(n=>n.parentNode=row);
 const section={hidden:false},scope={contains:()=>true,querySelector(selector){
  if(selector==='.source-filter-options')return{hidden:true};
  if(selector==='[data-source-resume-section]')return section;
  if(selector==='.source-resume-row')return row;
  if(selector==='.source-filterbar-tv')return toolbar;
  return null;
 }};
 Object.assign(c,{active:true,sourceOpen:true,sourceMode:'torrent',sourceLayer:scope,options:{focus:id=>{focused.push(id);return true;}}});
 c.move(toolbarButtons[7],'down');
 assert.equal(focused.at(-1),'resume-2');
});

const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
global.window={FlickSourceModel:require('./source-model'),FlickFocusModel:require('./focus-model')};
require('./catalog.js');
const Catalog=window.FlickCatalog;
function control(id,x,y,w=100){return{parentNode:null,getAttribute:k=>k==='data-focus'?id:null,getBoundingClientRect:()=>({left:x,top:y,width:w,height:46})};}
function setup(xs,ys){
 const c=Object.create(Catalog.prototype),focus=[];
 const controls=xs.map((x,i)=>control('filter-'+i,x,ys[i]));
 const toolbar={classList:{contains:n=>n==='source-filterbar-tv'},querySelectorAll:()=>controls};controls.forEach(n=>n.parentNode=toolbar);
 const cards=[control('result-0',0,250,300),control('result-1',400,250,300)];
 const grid={classList:{contains:n=>n==='source-grid'},children:cards};cards.forEach(n=>n.parentNode=grid);
 const scope={contains:()=>true,querySelector:s=>s==='.source-filterbar-tv'?toolbar:s==='.source-grid'?grid:null,querySelectorAll:s=>s==='.source-grid'?[grid]:[]};
 Object.assign(c,{active:true,sourceOpen:true,sourceMode:'torrent',sourceLayer:scope,options:{focus:id=>{focus.push(id);return true;}}});
 return{c,focus,controls,cards,scope,grid};
}
test('one visual row of eight filters has predictable left-right and top-bottom routes',()=>{
 const {c,focus,controls,cards}=setup(Array.from({length:8},(_,i)=>120*i),Array(8).fill(90));
 c.move(controls[3],'right');assert.equal(focus.pop(),'filter-4');
 c.move(controls[3],'up');assert.equal(focus.pop(),'source-refresh');
 c.move(controls[3],'down');assert.equal(focus.pop(),'result-1');
 c.move(cards[1],'up');assert.equal(focus.pop(),'filter-4');
 c.move(controls[7],'right');assert.equal(focus.length,0);
});
test('six-plus-two wrapping follows measured geometry, not a fixed four column grid',()=>{
 const {c,focus,controls}=setup([0,120,240,360,480,600,0,120],[80,80,80,80,80,80,140,140]);
 c.move(controls[5],'down');assert.equal(focus.pop(),'filter-7');
 c.move(controls[7],'up');assert.equal(focus.pop(),'filter-1');
 c.move(controls[6],'left');assert.equal(focus.length,0);
});
test('the expanded inline option panel can leave to the results and does not swallow remote events outside itself',()=>{
 const {c,focus,controls,cards,scope}=setup([0,150],[50,50]);
 const choices=[control('option-0',0,120),control('option-1',150,120)],panel={hidden:false,querySelectorAll:()=>choices};
 const query=scope.querySelector;scope.querySelector=s=>s==='.source-filter-options'?panel:query(s);
 c.move(choices[1],'down');assert.equal(focus.pop(),'result-0');
 c.move(cards[0],'up');assert.equal(focus.pop(),'filter-1');
 c.move(controls[1],'down');assert.equal(focus.pop(),'option-1');
});
test('a response that inserts cards above the focused hash anchors the actual result pane, not the controls',()=>{
 const c=Object.create(Catalog.prototype),focus=[],id='catalog-source-'+'a'.repeat(40);
 let layoutOffset=1600;
 const node={getAttribute:()=>id,getBoundingClientRect:()=>({top:100+(layoutOffset-pane.scrollTop)*.75})};
 const pane={scrollTop:1400,offsetHeight:400,contains:n=>n===node,getBoundingClientRect:()=>({top:100,height:300})};
 const outer={scrollTop:20};
 Object.assign(c,{sourceLayer:{querySelector:s=>s==='.torrent-source-scroll'?pane:s==='.catalog-sources'?outer:s.includes(id)?node:null},options:{focus:f=>focus.push(f)}});
 global.document={activeElement:node};
 try{
  const anchor=c.captureSourceScrollAnchor();
  assert.equal(anchor.offset,150);
  layoutOffset+=240;pane.scrollTop=0;
  assert.equal(c.restoreSourceScrollAnchor(anchor),true);
  assert.equal(pane.scrollTop,1640);assert.equal(outer.scrollTop,20);assert.equal(focus.pop(),id);
  c.sourceSuspended=true;
  assert.equal(c.restoreSourceScrollAnchor(anchor),false);
 }finally{delete global.document;}
});
test('playback suspend and resume restore the results pane and overflowed controls independently',()=>{
 const c=Object.create(Catalog.prototype),body={scrollTop:17},pane={scrollTop:230},controls={scrollTop:32};
 const layer={hidden:false,querySelector:s=>s==='.torrent-source-scroll'?pane:s==='.torrent-source-controls'?controls:body};
 Object.assign(c,{sourceLayer:layer,sourceOpen:true,sourceMode:'torrent',active:true,detail:{kind:'tv'},sourceSuspended:false});
 assert.equal(c.suspendSources(),true);assert.equal(layer.hidden,true);
 pane.scrollTop=controls.scrollTop=0;
 assert.equal(c.resumeSources(),true);assert.equal(pane.scrollTop,230);assert.equal(controls.scrollTop,32);assert.equal(body.scrollTop,17);
});
test('compact source controls have independent result scrolling, safe short-window overflow and a two-line card title',()=>{
 const css=fs.readFileSync(require.resolve('./app.css'),'utf8'),app=fs.readFileSync(require.resolve('./app.js'),'utf8');
 assert.match(css,/\.torrent-source-controls\s*\{[^}]*max-height: 62%[^}]*overflow-y: auto/);
 assert.match(css,/\.torrent-source-scroll\s*\{[^}]*min-height: 176px[^}]*overflow-y: auto/);
 assert.match(css,/\.source-card-title\s*\{[^}]*-webkit-line-clamp: 2/);
 assert.match(css,/\.source-card\s*\{[^}]*min-height: 108px/);
 assert.match(app,/'torrent-source-controls', 'torrent-source-scroll'/);
});

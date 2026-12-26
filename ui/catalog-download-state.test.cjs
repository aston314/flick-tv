const test=require('node:test'),assert=require('node:assert/strict');
global.window={FlickSourceModel:require('./source-model')};
require('./catalog.js');
const Catalog=window.FlickCatalog;
const hash='0'.repeat(40),other='a'.repeat(40),magnet='magnet:?xt=urn:btih:'+hash,base32='magnet:?xt=urn%3Abtih%3A'+'A'.repeat(32);
function setup(){
 const c=Object.create(Catalog.prototype),calls=[],toasts=[],buttons=[];
 let client='aria2';
 const results={};
 Object.defineProperty(results,'innerHTML',{get(){return this.html;},set(value){
  this.html=value;buttons.length=0;
  for(const match of value.matchAll(/<button[^>]*class="source-card-download focusable"[^>]*data-source-download="(\d+)"[^>]*>([\s\S]*?)<\/button>/g)){
   const attrs={'data-source-download':match[1]};if(match[0].includes('aria-busy="true"'))attrs['aria-busy']='true';
   buttons.push({innerHTML:match[2],getAttribute:k=>attrs[k]||null,setAttribute(k,v){attrs[k]=v;},removeAttribute(k){delete attrs[k];}});
  }
 }});
 const sources={querySelector:s=>s==='.source-results'?results:null,querySelectorAll:s=>s==='[data-source-download]'?buttons:[]};
 c.sourceLayer={querySelector:s=>s==='.catalog-sources'?sources:null,querySelectorAll:s=>s==='[data-source-download]'?buttons:[]};
 c.detail={kind:'movie'};c.sourceFilters={order:'asc'};
 c.sourceData={items:[{hash,magnet,quality:'1080p'}],providers:[]};
 c.options={escape:String,preferences:()=>({downloadClient:client}),toast:s=>toasts.push(s),downloadMagnet:(magnet,done)=>calls.push({magnet,done})};
 function render(items){if(items)c.sourceData.items=items;c.updateSources();}
 render();
 return {c,calls,toasts,buttons,render,client(value){client=value;render();},click(i=0){buttons[i].onclick.call(buttons[i]);}};
}
test('same normalized seed stays busy and cannot submit twice across async provider redraw/filter/return',()=>{
 const h=setup(), first=h.buttons[0];h.click();h.click();
 assert.equal(h.calls.length,1);assert.equal(first.getAttribute('aria-busy'),'true');
 // As a newly returned provider may encode the same hash as base32, rebuild
 // the real source list with the alternate magnet and an independent result.
 h.render([{hash,magnet:base32,quality:'1080p'},{hash:other,magnet:'magnet:?xt=urn:btih:'+other,quality:'720p'}]);
 assert.notEqual(h.buttons[0],first);
 assert.equal(h.buttons[0].getAttribute('aria-busy'),'true');assert.match(h.buttons[0].innerHTML,/正在提交/);
 assert.equal(h.buttons[1].getAttribute('aria-busy'),null);
 h.click();assert.equal(h.calls.length,1);
 h.click(1);assert.equal(h.calls.length,2);
 // Filtering/re-entering temporarily removes the first button.
 h.render([{hash:other,magnet:'magnet:?xt=urn:btih:'+other,quality:'720p'}]);
 h.render([{hash,magnet:base32,quality:'1080p'}]);assert.equal(h.buttons[0].getAttribute('aria-busy'),'true');
 h.calls[0].done(null,{client:'aria2'});
 assert.equal(h.buttons[0].getAttribute('aria-busy'),null);assert.match(h.buttons[0].innerHTML,/下载/);
 assert.equal(first.getAttribute('aria-busy'),null);
 assert.deepEqual(h.toasts,['已提交到Aria2']);
 h.calls[1].done(null,{client:'aria2'});
 assert.equal(h.buttons[0].getAttribute('aria-busy'),null);
});
test('failure clears the currently rendered busy button and explicit retry; stale repeated callback cannot clear retry',()=>{
 const h=setup();h.click();h.render();
 h.calls[0].done(new Error('模拟超时'));
 assert.match(h.toasts.at(-1),/模拟超时/);assert.equal(h.buttons[0].getAttribute('aria-busy'),null);
 h.click();assert.equal(h.calls.length,2);
 h.calls[0].done(null,{client:'aria2'});assert.equal(h.buttons[0].getAttribute('aria-busy'),'true');
 h.calls[1].done(null,{client:'aria2'});assert.equal(h.buttons[0].getAttribute('aria-busy'),null);
});
test('in-flight keys are isolated by downloader: switching client permits a different destination but old completion does not clear it',()=>{
 const h=setup();h.click();h.client('qbittorrent');
 assert.equal(h.buttons[0].getAttribute('aria-busy'),null);h.click();assert.equal(h.calls.length,2);
 h.calls[0].done(null,{client:'aria2'});
 assert.equal(h.buttons[0].getAttribute('aria-busy'),'true');
 h.calls[1].done(null,{client:'qbittorrent'});
 assert.equal(h.buttons[0].getAttribute('aria-busy'),null);
 assert.deepEqual(h.toasts,['已提交到Aria2','已提交到qBittorrent']);
});
test('synchronous transport error clears pending state and allows safe retry',()=>{
 const h=setup();h.c.options.downloadMagnet=()=>{throw new Error('模拟连接失败');};
 h.click();assert.equal(h.buttons[0].getAttribute('aria-busy'),null);
 assert.match(h.toasts.at(-1),/模拟连接失败/);
});

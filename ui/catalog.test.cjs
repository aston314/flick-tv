const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
global.window = { setTimeout, requestAnimationFrame: fn => fn(), FlickFocusModel: require('./focus-model'), FlickSourceModel: require('./source-model') };
require('./catalog.js');
const Catalog = window.FlickCatalog;

function harness() {
 const note = { innerHTML:'', querySelector:()=>({}) }, footer={innerHTML:'',querySelector:()=>({})};
 const root = { scrollHeight:2000,scrollTop:0,clientHeight:600,addEventListener(){},querySelector:s=>s==='.catalog-notice'?note:s==='.catalog-list-footer'?footer:null,querySelectorAll:()=>[] };
 const requests=[],focused=[],prefs={};
 const c=new Catalog(root,{escape:s=>String(s),focus:id=>focused.push(id),currentFocus:()=>prefs.focus||'nav-movies',request:(path,method,body,done)=>{const req={path,method,body,done,aborted:false,abort(){this.aborted=true;}};requests.push(req);return req;}});
 Object.assign(c,{active:true,kind:'movie',view:{items:[],page:0,category:'popular',query:'',hasMore:false},appendCards(){},listFooter(){}});
 return {c,requests,focused,root,prefs,note};
}
function response(page,ids,hasMore=true){return {page,items:ids.map(tmdbId=>({kind:'movie',tmdbId})),total:60,hasMore};}
test('poster focus follows five or six rendered columns including sidebar boundaries and pagination',()=>{
 for(const columns of [5,6]){
  const {c,focused}=harness();c.root.contains=()=>true;let sidebar=0,loads=0;c.options.sidebar=()=>sidebar++;c.load=()=>loads++;c.view.hasMore=true;
  const grid={classList:{contains:name=>name==='catalog-grid'},getAttribute:()=>String(columns)};
  const cards=Array.from({length:columns*2},(_,i)=>({parentNode:grid,getAttribute:()=> 'poster-'+i}));grid.children=cards;
  c.move(cards[0],'down');assert.equal(focused.at(-1),'poster-'+columns);
  c.move(cards[columns],'up');assert.equal(focused.at(-1),'poster-0');
  c.move(cards[columns],'left');assert.equal(sidebar,1);
  c.move(cards[columns-1],'right');assert.equal(sidebar,1);assert.equal(focused.at(-1),'poster-0');
  c.move(cards[columns*2-1],'down');assert.equal(loads,1);assert.equal(c.pendingDown.index,columns*3-1);
 }
});
test('returning focus to hero actions reveals poster while long expanded overviews keep their controls visible',()=>{
 const {c,root}=harness();c.detail={kind:'movie'};
 root.clientHeight=720;root.getBoundingClientRect=()=>({top:0,height:1080});root.scrollTop=300;
 const action={getAttribute:()=> 'catalog-online',getBoundingClientRect:()=>({bottom:120})};
 c.onFocus(action);assert.equal(root.scrollTop,0,'the complete normal hero fits above the action');
 root.scrollTop=700;c.onFocus(action);assert.equal(root.scrollTop,700,'an expanded hero must not scroll its action out of view');
 root.scrollTop=300;c.onFocus({getAttribute:()=> 'catalog-cast-0'});assert.equal(root.scrollTop,300,'actor and recommendation focus retain normal scrolling');
});
test('one lazy request runs at a time and uses the next upstream page',()=>{
 const {c,requests}=harness();c.load(false);requests[0].done(null,response(1,[11,12]));
 c.load(true,false);c.load(true,false);
 assert.equal(requests.length,2);assert.match(requests[1].path,/page=2$/);
 requests[1].done(null,response(2,[12,13]));
 assert.deepEqual(c.view.items.map(i=>i.tmdbId),[11,12,13]);
 assert.equal(c.view.page,2);
});
test('external title details return to their caller after nested layers are exhausted',()=>{
 const {c}=harness();let returned=0,rendered=0;
 c.unmount=function(){this.active=false;this.detail=null;this.person=null;this.externalReturn=null;};
 c.open=function(id,mode){this.detail={tmdbId:id};this.initialEpisodePlaybackMode=mode||'';};
 c.closeSourceFilter=()=>false;c.closeSources=()=>false;c.renderList=()=>rendered++;
 c.openExternal('tv',1396,()=>returned++,'online');assert.equal(c.active,true);assert.equal(c.kind,'tv');assert.equal(c.detail.tmdbId,1396);assert.equal(c.initialEpisodePlaybackMode,'online');
 assert.equal(c.back(),true);assert.equal(returned,1);assert.equal(rendered,0);assert.equal(c.active,false);
 assert.equal(c.back(),false);assert.equal(returned,1);
});
test('movie view keeps its trending grid and TV view starts a lazy TMDB shelf feed',()=>{
 const {c,requests}=harness();c.renderList=function(){};
 c.mount('movie');assert.equal(c.view.category,'trending');assert.equal(requests[0].path,'/api/catalog/movie?category=trending&query=&page=1');
 requests[0].done(null,response(1,[11,12]));c.load(true,false);assert.equal(requests[1].path,'/api/catalog/movie?category=trending&query=&page=2');
 c.mount('tv');assert.equal(c.view.category,'trending');assert.equal(c.view.mode,'feed');assert.equal(c.view.provider,'home');
 assert.match(requests[2].path,/^\/api\/catalog\/tv\?section=trending_week&page=1&date=\d{4}-\d{2}-\d{2}/);assert.equal(requests.length,8);
});
test('TMDB home rails fit 20 posters before the More card',()=>{
 assert.equal(Catalog.TV_HOME_ROW_LIMIT,20);
 assert.equal(Catalog.TV_HOME_MORE_THRESHOLD,6);
});
test('TV home removes an empty category shelf without an empty message or More card',()=>{
 const content={innerHTML:'stale',querySelector:()=>null},parent={removed:null,removeChild(node){this.removed=node;node.parentNode=null;}},section={parentNode:parent,hidden:false,querySelector(selector){return selector==='.catalog-tv-home-content'?content:null;}};
 const c=Object.assign(Object.create(Catalog.prototype),{root:{querySelector:()=>section},e:String});
 c.paintTVHomeRow(['tv_today','当日播放'],{loaded:true,items:[]});
 assert.equal(parent.removed,section);assert.equal(content.innerHTML,'stale','an empty row is removed instead of painting an empty-state prompt');
});
test('TV home vertical focus skips empty shelves and keeps searching the next batch',()=>{
 const focused=[],empty={querySelector:()=>null},cards=[{getAttribute:()=> 'tv-home-next-0'},{getAttribute:()=> 'tv-home-next-1'}],filled={querySelector:selector=>selector==='.tv-home-rail'?{children:cards}:null};
 const c=Object.assign(Object.create(Catalog.prototype),{tvHome:{pendingDown:{from:'tv-home-current',index:1},nextIndex:4},root:{querySelector(selector){return selector.indexOf('empty')>=0?empty:selector.indexOf('filled')>=0?filled:null;}},options:{currentFocus:()=> 'tv-home-current',focus:id=>{focused.push(id);return true;}},scheduleMore(){}});
 c.finishTVHomeBatch(0,[['empty','empty'],['filled','filled']]);assert.deepEqual(focused,['tv-home-next-1']);assert.equal(c.tvHome.pendingDown,null);
 c.tvHome.pendingDown={from:'tv-home-current',index:0};c.tvHome.nextIndex=4;let nextBatch=0;c.loadTVHomeBatch=()=>{nextBatch++;};
 c.finishTVHomeBatch(2,[['empty-2','empty']]);assert.equal(nextBatch,1);assert.deepEqual(c.tvHome.pendingDown,{from:'tv-home-current',index:0});
});
test('TV home only adds the centered More card when a shelf has over six results',()=>{
 function paint(count){
  const moreButton={onclick:null},content={innerHTML:'',querySelectorAll:()=>[],querySelector(selector){return selector==='[data-tv-home-more]'&&this.innerHTML.indexOf('data-tv-home-more=')>=0?moreButton:null;}},node={querySelector:()=>content};
  const c=Object.assign(Object.create(Catalog.prototype),{root:{querySelector:()=>node},e:String,imageFallbacks(){}});
  c.openTVHomeSection=function(id){this.opened=id;};
  const items=Array.from({length:count},(_,i)=>({kind:'tv',tmdbId:i+1,title:'剧集 '+(i+1),year:'2026'}));
  c.paintTVHomeRow(['trending_week','本周热门'],{loaded:true,items});
  return {content,c};
 }
 for(const count of [1,6]){
  const {content}=paint(count);
  assert.doesNotMatch(content.innerHTML,/data-tv-home-more=/,'small shelves omit More');
  assert.equal(content.querySelector('[data-tv-home-more]'),null);
 }
 const {content,c}=paint(7);
 assert.match(content.innerHTML,/<div class="catalog-poster catalog-tv-more-poster"><span>更多<\/span><\/div>/);
 assert.doesNotMatch(content.innerHTML,/<span class="catalog-poster catalog-tv-more-poster">/);
 const more=content.querySelector('[data-tv-home-more]');more.onclick();assert.equal(c.opened,'trending_week');
});
test('TV shelf More opens a section page that uses normal pagination and Back returns to the same shelf',()=>{
 const {c}=harness();c.kind='tv';let loaded=0,rendered=0,focused='';
 Object.assign(c,{view:{mode:'feed',items:[],provider:'all',category:'trending'},tvHome:{homeScroll:520,homeFocus:'tv-home-more-zh_recent',rows:{},nextIndex:6},root:{scrollTop:640,querySelector:()=>({})},
  options:{currentFocus:()=> 'tv-home-more-zh_recent',focus:id=>{focused=id;return true;}},cancel(){},renderList(){rendered++;},load(append,focusResults){assert.equal(append,false);assert.equal(focusResults,true);loaded++;}});
 c.openTVHomeSection('zh_recent');assert.equal(c.view.mode,'section');assert.equal(c.view.section,'zh_recent');assert.equal(c.view.sectionTitle,'国产剧');assert.equal(rendered,1);assert.equal(loaded,1);
 assert.match(c.listPath(3),/^\/api\/catalog\/tv\?section=zh_recent&page=3&date=\d{4}-\d{2}-\d{2}/);
 c.closeTVHomeSection();assert.equal(c.view.mode,'feed');assert.equal(c.root.scrollTop,640);assert.equal(focused,'tv-home-more-zh_recent');
});
test('More section hides platform/category filters and focus moves directly between search and results',()=>{
 const panel={innerHTML:'stale filters',querySelectorAll:()=>[]},focused=[];
 const input={parentNode:null,getAttribute:()=> 'catalog-query'},result={parentNode:null,getAttribute:()=> 'tv-section-item'};
 const form={classList:{contains:name=>name==='catalog-search'},parentNode:null,querySelectorAll:()=>[input]};input.parentNode=form;
 const grid={classList:{contains:name=>name==='catalog-grid'},parentNode:null,children:[result],getAttribute:()=> '5'};result.parentNode=grid;
 const root={contains:()=>true,querySelector:s=>s==='.catalog-filter-panel'?panel:s==='.catalog-filter-row .focusable'?null:s==='.catalog-grid .focusable'?result:s==='.catalog-notice .focusable'?null:s==='[data-focus="catalog-search"]'?{getAttribute:()=> 'catalog-search'}:null,querySelectorAll:()=>[]};
 form.parentNode=root;grid.parentNode=root;
 const c=Object.assign(Object.create(Catalog.prototype),{active:true,kind:'tv',detail:null,person:null,sourceOpen:false,view:{mode:'section',searchOpen:false,category:'trending'},root,options:{escape:String,focus:id=>{focused.push(id);return true;},sidebar(){}}});
 c.renderFilters();assert.equal(panel.innerHTML,'');
 c.move(result,'up');assert.equal(focused.pop(),'catalog-search-toggle');
 c.move(input,'down');assert.equal(focused.pop(),'tv-section-item');
 c.view.mode='feed';c.renderFilters();assert.match(panel.innerHTML,/data-filter-row="provider"/);assert.match(panel.innerHTML,/data-filter-row="category"/);
});
test('section page has a working return button on browser/desktop and keeps Android TV remote Back',()=>{
 function page(android,mode='section'){
  const focused=[],input={value:'',getAttribute:()=> 'catalog-query'},clear={hidden:true},scan={},panel={innerHTML:'',querySelectorAll:()=>[]},closed=[];
  const form={hidden:true,classList:{contains:name=>name==='catalog-search'},querySelector(s){return s==='input'?input:s.indexOf('catalog-search-clear')>=0?clear:scan;},querySelectorAll:()=>[input,clear,scan]};
  const back={onclick:null,getAttribute:()=> 'catalog-tv-section-back'},card={parentNode:null,getAttribute:()=> 'tv-section-item'},grid={classList:{contains:name=>name==='catalog-grid'},parentNode:null,children:[card],getAttribute:()=> '5'};card.parentNode=grid;
  const root={innerHTML:'',scrollTop:0,contains:()=>true,querySelector(s){if(s==='.catalog-search')return form;if(s==='.catalog-filter-panel')return panel;if(s==='[data-focus="catalog-tv-section-back"]')return !android&&mode==='section'?back:null;if(s==='.catalog-grid .focusable')return card;return null;},querySelectorAll:()=>[]};form.parentNode=root;grid.parentNode=root;
  const c=Object.assign(Object.create(Catalog.prototype),{root,kind:'tv',active:true,detail:null,person:null,sourceOpen:false,view:{mode,sectionTitle:'本周热门剧集',searchOpen:false,searchDraft:'',items:[],scroll:0},options:{escape:String,columns:()=>5,focus:id=>{focused.push(id);return true;},currentFocus:()=>''}});
  c.androidHost=()=>android;c.appendCards=()=>{};c.listFooter=()=>{};c.closeTVHomeSection=()=>closed.push(true);c.renderList();return {c,root,back,card,focused,closed};
 }
 const browser=page(false);assert.match(browser.root.innerHTML,/data-focus="catalog-tv-section-back"[^>]*>.*返回首页/);browser.back.onclick();assert.deepEqual(browser.closed,[true]);
 browser.c.move(browser.card,'up');assert.equal(browser.focused.at(-1),'catalog-tv-section-back');
 const android=page(true);assert.doesNotMatch(android.root.innerHTML,/catalog-tv-section-back/);android.c.move(android.card,'up');assert.equal(android.focused.at(-1),'catalog-search-toggle');
 const section=page(false,'section'),filtered=page(false,'filtered');
 assert.match(section.root.innerHTML,/本周热门剧集/);assert.doesNotMatch(filtered.root.innerHTML,/剧集筛选结果/);
});
test('TV provider/category filters enter the traditional paginated results while the homepage feed stays available',()=>{
 const {c}=harness();c.kind='tv';c.view={mode:'feed',provider:'tencent',category:'animation',items:[],page:0,query:'',loaded:true};c.tvHome.homeScroll=740;c.tvHome.homeFocus='catalog-category-animation';
 c.root={scrollTop:740};c.options={currentFocus:()=> 'catalog-category-animation'};let rendered=0;
 c.cancel=()=>{};c.renderList=()=>{rendered++;};c.load=(append)=>{assert.equal(append,false);};
 c.enterTVFilteredMode();assert.equal(c.view.mode,'filtered');assert.equal(c.listPath(1),'/api/catalog/tv?category=animation&query=&page=1&provider=tencent');assert.equal(rendered,1);
});
test('the Home platform restores all TMDB shelves without a return button',()=>{
 const {c}=harness();c.kind='tv';let rendered=0,focused='';
  Object.assign(c,{view:{mode:'section',provider:'all',category:'trending',section:'zh_recent',sectionTitle:'国产剧',items:[]},tvHome:{homeScroll:330,homeFocus:'catalog-provider-home',rows:{},nextIndex:6},root:{scrollTop:900,querySelector:selector=>selector==='[data-focus="catalog-provider-home"]'?{}:null},
  options:{currentFocus:()=> 'catalog-provider-home',focus:id=>{focused=id;return true;}},cancel(){},renderList(){rendered++;},load(){}});
 c.closeTVHomeSection();assert.equal(c.view.mode,'feed');assert.equal(c.view.provider,'home');assert.equal(c.root.scrollTop,330);assert.equal(focused,'catalog-provider-home');assert.equal(rendered,1);
});
test('TV shelf remote focus moves horizontally and between section rows by matching card position',()=>{
 let focused='';const root={contains:()=>true,querySelector:()=>null};
 const rails=[0,1].map(row=>{const rail={classList:{contains:name=>name==='tv-home-rail'},querySelectorAll:()=>cards,parentNode:root};const cards=[0,1,2].map(index=>({parentNode:rail,disabled:false,getAttribute:()=>index===2?'tv-home-more-'+row:'rail-'+row+'-'+index}));rail.querySelectorAll=()=>cards;return rail;});
 root.querySelectorAll=selector=>selector==='.tv-home-rail'?rails:[];
 const player=Object.assign(Object.create(Catalog.prototype),{active:true,kind:'tv',detail:null,person:null,sourceOpen:false,view:{mode:'feed',searchOpen:false},tvHome:{nextIndex:12},root,options:{focus:id=>{focused=id;return true;},sidebar(){focused='sidebar';}}});
 Catalog.prototype.move.call(player,rails[0].querySelectorAll()[0],'right');assert.equal(focused,'rail-0-1');
 Catalog.prototype.move.call(player,rails[0].querySelectorAll()[1],'down');assert.equal(focused,'rail-1-1');
 Catalog.prototype.move.call(player,rails[0].querySelectorAll()[2],'left');assert.equal(focused,'rail-0-1');
 Catalog.prototype.move.call(player,rails[0].querySelectorAll()[2],'down');assert.equal(focused,'tv-home-more-1');
});
test('automatic append preserves focus and scroll; stale search responses are ignored',()=>{
 const {c,requests,focused,root}=harness();root.scrollTop=750;
 c.load(false);const old=requests[0];c.view.query='新搜索';c.load(false,true);
 old.done(null,response(1,[99]));assert.equal(c.view.items.length,0);assert.equal(old.aborted,true);
 requests[1].done(null,response(1,[42]));focused.length=0;
 c.load(true,false);requests[2].done(null,response(2,[43],false));
 assert.deepEqual(focused,[]);assert.equal(root.scrollTop,750);assert.equal(c.view.hasMore,false);
 const count=requests.length;c.load(true,false);assert.equal(requests.length,count);
});
test('near-bottom scrolling loads once and pagination failure requires a retry',()=>{
 const {c,requests,root}=harness();c.view.page=1;c.view.hasMore=true;root.scrollTop=1250;
 c.scheduleMore();c.scheduleMore();assert.equal(requests.length,1);
 requests[0].done(new Error('offline'));
 c.scheduleMore();assert.equal(requests.length,1);assert.equal(c.loadError,true);
 c.load(true,true);assert.equal(requests.length,2);assert.match(requests[1].path,/page=2$/);
});
test('TV provider and child category stay in the paged native catalog request',()=>{
 const {c}=harness();
 c.kind='tv';c.view={page:2,provider:'hbo',category:'new',query:'',hasMore:true};
 assert.equal(c.listPath(3),'/api/catalog/tv?category=new&query=&page=3&provider=hbo');
 c.view.provider='apple';c.view.category='popular';
 assert.equal(c.listPath(1),'/api/catalog/tv?category=popular&query=&page=1&provider=apple');
 c.view.provider='disney';c.view.category='new';
 assert.equal(c.listPath(2),'/api/catalog/tv?category=new&query=&page=2&provider=disney');
});
test('TV filter vertical movement follows the selected provider and category',()=>{
 const {c,focused}=harness();
 function makeButton(focus,attrs){return {parentNode:null,getAttribute:name=>name==='data-focus'?focus:attrs[name]||null};}
 function makeRow(buttons){const row={classList:{contains:name=>name==='catalog-filter-row'},querySelectorAll:()=>buttons,querySelector:selector=>{const match=selector.match(/data-(provider|category)="([^"]+)"/);return match?buttons.find(button=>button.getAttribute('data-'+match[1])===match[2]):null;}};buttons.forEach(button=>{button.parentNode=row;});return row;}
 const providerRow=makeRow([makeButton('catalog-provider-all',{'data-provider':'all'}),makeButton('catalog-provider-netflix',{'data-provider':'netflix'}),makeButton('catalog-provider-hbo',{'data-provider':'hbo'})]);
 const categoryRow=makeRow([makeButton('catalog-category-popular',{'data-category':'popular'}),makeButton('catalog-category-new',{'data-category':'new'})]);
 c.root={contains:()=>true,querySelector:()=>null,querySelectorAll:()=>[providerRow,categoryRow]};
 c.view={provider:'netflix',category:'popular'};c.options.focus=id=>{focused.push(id);return true;};
 c.move(providerRow.querySelector('[data-provider="netflix"]'),'down');
 assert.equal(focused[focused.length-1],'catalog-category-popular');
 c.view={provider:'hbo',category:'new'};
 c.move(categoryRow.querySelector('[data-category="new"]'),'up');
 assert.equal(focused[focused.length-1],'catalog-provider-hbo');
});
test('the TV Home page moves down from its platform row to the first shelf and Up returns to Home',()=>{
 const {c,focused}=harness();
 function button(id,attrs){return {parentNode:null,getAttribute:name=>name==='data-focus'?id:attrs[name]||null};}
 const home=button('catalog-provider-home',{'data-provider':'home','aria-pressed':'true'}),all=button('catalog-provider-all',{'data-provider':'all'});
 const providerRow={classList:{contains:name=>name==='catalog-filter-row'},querySelectorAll:()=>[home,all],querySelector:selector=>selector==='[aria-pressed="true"]'?home:null};home.parentNode=providerRow;all.parentNode=providerRow;
 const card=button('tv-home-trending-1',{}),rail={classList:{contains:name=>name==='tv-home-rail'},parentNode:null,querySelectorAll:()=>[card]};card.parentNode=rail;
 const root={contains:()=>true,querySelector:s=>s==='.catalog-grid .focusable'?card:null,querySelectorAll:s=>s==='.catalog-filter-row'?[providerRow]:s==='.tv-home-rail'?[rail]:[]};rail.parentNode=root;
 Object.assign(c,{active:true,kind:'tv',detail:null,person:null,sourceOpen:false,view:{mode:'feed',provider:'home',category:'trending',searchOpen:false},root,tvHome:{nextIndex:15},options:{focus:id=>{focused.push(id);return true;},sidebar(){focused.push('sidebar');}}});
 c.move(home,'down');assert.equal(focused.pop(),'tv-home-trending-1');
 c.move(card,'up');assert.equal(focused.pop(),'catalog-provider-home');
});

test('TV resource filters follow both visual rows and return from cards to the lower row',()=>{
 const {c,focused}=harness();
 function node(id,left,top,width=100){return {getAttribute:()=>id,getBoundingClientRect:()=>({left,top,width,height:48})};}
 const filters=['season','episode','quality','codec','release','provider','sort','reset'].map((id,i)=>node('source-'+id,i%4*120,i<4?100:162));
 const cards=[node('source-card-0',0,250,220),node('source-card-1',240,250,220)];
 const toolbar={classList:{contains:n=>n==='source-filterbar-tv'},querySelectorAll:()=>filters};
 const grid={children:cards,classList:{contains:n=>n==='source-grid'}};
 filters.forEach(n=>n.parentNode=toolbar);cards.forEach(n=>n.parentNode=grid);
 const scope={contains:()=>true,querySelector:s=>s==='.source-grid'?grid:s==='.source-filterbar-tv'?toolbar:null,querySelectorAll:s=>s==='.source-grid'?[grid]:[]};
 Object.assign(c,{sourceOpen:true,sourceMode:'torrent',sourceLayer:scope});
 c.move(filters[2],'down');assert.equal(focused.at(-1),'source-sort');
 c.move(filters[6],'up');assert.equal(focused.at(-1),'source-quality');
 c.move(filters[4],'right');assert.equal(focused.at(-1),'source-provider');
 focused.length=0;c.move(filters[4],'left');assert.equal(focused.length,0,'Left stays at the visual row edge');
 c.move(filters[0],'up');assert.equal(focused.at(-1),'source-refresh');
 c.move(filters[4],'down');assert.equal(focused.at(-1),'source-card-0');
 c.move(filters[7],'down');assert.equal(focused.at(-1),'source-card-1');
 c.move(cards[0],'up');assert.equal(focused.at(-1),'source-release');
 c.move(cards[1],'up');assert.equal(focused.at(-1),'source-sort');
});

test('torrent cards keep direct playback and add an adjacent download action with predictable D-pad movement',()=>{
 const {c,focused}=harness();
 function control(id,left,top,download){return{parentNode:null,hasAttribute:name=>download&&name==='data-source-download',getAttribute:name=>name==='data-focus'?id:null,getBoundingClientRect:()=>({left,top,width:180,height:52})};}
 function shell(index,left,top){
  const play=control('catalog-source-'+index,left,top,false),download=control('catalog-download-'+index,left+110,top+90,true);
  const wrapper={classList:{contains:name=>name==='source-card-shell'},parentNode:null,querySelector(selector){return selector==='[data-source-download]'?download:selector==='[data-source]'?play:null;}};
  play.parentNode=wrapper;download.parentNode=wrapper;return{wrapper,play,download};
 }
 const first=shell(0,0,200),second=shell(1,240,200),third=shell(2,0,380),grid={classList:{contains:name=>name==='source-grid'},children:[first.wrapper,second.wrapper,third.wrapper]};
 grid.children.forEach(node=>node.parentNode=grid);
 const scope={contains:()=>true,querySelector:()=>null,querySelectorAll:selector=>selector==='.source-grid'?[grid]:[]};
 Object.assign(c,{sourceOpen:true,sourceMode:'torrent',sourceLayer:scope});
 c.move(first.play,'right');assert.equal(focused.at(-1),'catalog-download-0');
 c.move(first.download,'left');assert.equal(focused.at(-1),'catalog-source-0');
 c.move(first.download,'right');assert.equal(focused.at(-1),'catalog-source-1');
 c.move(first.download,'down');assert.equal(focused.at(-1),'catalog-download-2');
});

test('downloading a seed submits its magnet without invoking playback',()=>{
 const {c}=harness(),events=[];let submitted;
 Object.assign(c,{options:{downloadMagnet(magnet,done){submitted=magnet;events.push('submit');done(null,{client:'aria2'});},toast(message){events.push(message);}}});
 const button={innerHTML:'download mark',busy:null,getAttribute(){return this.busy;},setAttribute(name,value){if(name==='aria-busy')this.busy=value;},removeAttribute(name){if(name==='aria-busy')this.busy=null;}};
 c.downloadSourceItem({magnet:'magnet:?xt=urn:btih:download'},button);
 assert.equal(submitted,'magnet:?xt=urn:btih:download');assert.equal(button.busy,null);assert.equal(button.innerHTML,'download mark');
 assert.deepEqual(events,['submit','已提交到Aria2']);
});

test('download button keeps its card anchor when the shared focus style is applied',()=>{
 const css=fs.readFileSync(require.resolve('./app.css'),'utf8');
 const focused=css.match(/\.source-card-download:focus,\s*\.source-card-download\.is-focused\s*\{([^}]+)\}/);
 const action=css.match(/\.source-card-download\s*\{([^}]+)\}/);
 const shell=css.match(/\.source-card-shell\s*\{([^}]+)\}/);
 const compactCard=css.match(/\.source-card\s*\{([^}]+)\}/);
 const actionCard=css.match(/\.source-card-shell\.has-download\s*>\s*\.source-card\s*\{([^}]+)\}/);
 assert.ok(focused,'download focus override exists');
 assert.ok(action&&shell,'download control and card shell styles exist');
 assert.match(shell[1],/display:\s*flex/);
 assert.match(action[1],/background:\s*rgba\(21,29,54,/,'idle download control uses the shared navy panel palette');
 assert.match(action[1],/border:\s*1px solid rgba\(185,199,255,/);
 assert.match(action[1],/z-index:\s*4/);
 assert.ok(compactCard&&actionCard,'compact and download-action card spacing are defined separately');
 assert.match(compactCard[1],/padding:\s*18px 16px 16px;/);
 assert.match(actionCard[1],/padding-bottom:\s*58px/);
 assert.match(focused[1],/position:\s*absolute/);
 assert.match(focused[1],/right:\s*10px/);
 assert.match(focused[1],/bottom:\s*10px/);
});

function detailFocusHarness({cast=true,seasons=true,episodes=true,overview=false,tv=true}={}) {
 const h=harness(),{c,focused}=h;
 const node=id=>({getAttribute:name=>name==='data-focus'?id:null});
 const actions={find:node('catalog-find'),online:tv?null:node('catalog-online'),watch:tv?node('catalog-watch'):null,back:node('catalog-back'),overview:overview?node('catalog-overview-toggle'):null};
 const group=(name,nodes)=>{const g={classList:{contains:value=>value===name},children:nodes,querySelectorAll:()=>nodes};nodes.forEach(n=>{n.parentNode=g;});return g;};
 const people=group('catalog-cast-row',cast?[node('catalog-cast-0'),node('catalog-cast-1')]:[]);
 const modeGroup=group('catalog-episode-source-modes',tv&&seasons?[node('catalog-episode-mode-online'),node('catalog-episode-mode-torrent')]:[]);
 const viewGroup=group('catalog-episode-view-modes',tv&&seasons?[node('catalog-episode-view-cards'),node('catalog-episode-view-compact'),node('catalog-episode-latest')]:[]);
 const toolbar={classList:{contains:value=>value==='catalog-episode-heading'},querySelectorAll:()=>[...modeGroup.children,...viewGroup.children]};modeGroup.parentNode=toolbar;viewGroup.parentNode=toolbar;
 const seasonGroup=group('catalog-seasons',seasons?[node('catalog-season-1'),node('catalog-season-2')]:[]);
 const episodeGroup=group('catalog-episode-grid',episodes?[1,2,3].map(n=>node('catalog-episode-'+n)):[]);
 const all=[...Object.values(actions).filter(Boolean),...people.children,...modeGroup.children,...viewGroup.children,...seasonGroup.children,...episodeGroup.children];
 c.detail={kind:tv?'tv':'movie',regionalOnlineSources:false};c.root={contains:()=>true,querySelector(selector){
  if(selector==='.catalog-cast-row .focusable')return people.children[0]||null;
  if(selector==='.catalog-episode-source-modes [aria-pressed="true"]')return modeGroup.children[1]||null;
  if(selector==='.catalog-episode-view-modes [aria-pressed="true"]')return viewGroup.children[0]||null;
  if(selector==='.catalog-seasons [aria-pressed="true"]'||selector==='.catalog-seasons .focusable')return seasonGroup.children[0]||null;
  if(selector==='.catalog-episode-grid .focusable')return episodeGroup.children[0]||null;
  const match=selector.match(/^\[data-focus="([^"]+)"\]$/);return match?all.find(n=>n.getAttribute('data-focus')===match[1])||null:null;
 },querySelectorAll(selector){
  return selector==='.catalog-detail-actions .focusable'?[actions.watch||actions.online,actions.find]:selector==='.catalog-episode-heading .focusable'?toolbar.querySelectorAll():selector==='.catalog-episode-source-modes .focusable'?modeGroup.children:selector==='.catalog-episode-view-modes .focusable'?viewGroup.children:selector==='.catalog-episode-grid .focusable'?episodeGroup.children:[];
 }};
 c.options.sidebar=()=>{throw new Error('Full-screen detail must never focus the hidden sidebar');};
 c.options.focus=id=>{focused.push(id);return true;};
 return {...h,actions,people:people.children,modes:modeGroup.children,views:viewGroup.children,seasons:seasonGroup.children,episodes:episodeGroup.children};
}

test('full-screen movie actions connect to each actor and stay bounded at side edges',()=>{
 const {c,focused,actions,people}=detailFocusHarness({tv:false,seasons:false,episodes:false});
 c.move(actions.online,'right');assert.equal(focused.at(-1),'catalog-find');
 c.move(actions.find,'left');assert.equal(focused.at(-1),'catalog-online');
 c.move(actions.online,'down');assert.equal(focused.at(-1),'catalog-cast-0');
 c.move(people[0],'right');assert.equal(focused.at(-1),'catalog-cast-1');
 c.move(people[1],'up');assert.equal(focused.at(-1),'catalog-online');
 c.move(actions.find,'down');assert.equal(focused.at(-1),'catalog-cast-1');
 const count=focused.length;c.move(people[1],'right');c.move(people[0],'left');c.move(people[1],'down');assert.equal(focused.length,count);
 c.move(actions.online,'up');assert.equal(focused.at(-1),'catalog-back');
 c.move(actions.back,'down');assert.equal(focused.at(-1),'catalog-online');
});

test('TV detail makes the episode source explicit before season/episode navigation',()=>{
 const {c,focused,actions,modes,views,seasons,episodes,people}=detailFocusHarness();
 c.move(actions.watch,'down');assert.equal(focused.at(-1),'catalog-episode-mode-torrent');
 c.move(modes[1],'left');assert.equal(focused.at(-1),'catalog-episode-mode-online');
 c.move(modes[0],'right');assert.equal(focused.at(-1),'catalog-episode-mode-torrent');
 c.move(modes[1],'right');assert.equal(focused.at(-1),'catalog-episode-view-cards');
 c.move(views[0],'right');assert.equal(focused.at(-1),'catalog-episode-view-compact');
 c.move(views[1],'right');assert.equal(focused.at(-1),'catalog-episode-latest');
 const beforeBoundary=focused.length;c.move(views[2],'right');assert.equal(focused.length,beforeBoundary);
 c.move(views[2],'left');assert.equal(focused.at(-1),'catalog-episode-view-compact');
 c.move(views[2],'down');assert.equal(focused.at(-1),'catalog-season-1');
 c.move(views[2],'up');assert.equal(focused.at(-1),'catalog-episode-mode-torrent');
 c.move(views[0],'left');assert.equal(focused.at(-1),'catalog-episode-mode-torrent');
 c.move(views[1],'down');assert.equal(focused.at(-1),'catalog-season-1');
 c.move(seasons[0],'down');assert.equal(focused.at(-1),'catalog-episode-1');
 c.move(episodes[0],'right');assert.equal(focused.at(-1),'catalog-episode-2');
 c.move(episodes[2],'down');assert.equal(focused.at(-1),'catalog-cast-0');
 c.move(people[0],'up');assert.equal(focused.at(-1),'catalog-episode-3');
 c.move(episodes[0],'up');assert.equal(focused.at(-1),'catalog-season-1');
 c.move(seasons[0],'up');assert.equal(focused.at(-1),'catalog-episode-view-cards');
 c.move(views[0],'up');assert.equal(focused.at(-1),'catalog-episode-mode-torrent');
 c.move(modes[1],'up');assert.equal(focused.at(-1),'catalog-watch');
 const count=focused.length;c.move(episodes[2],'left');c.move(seasons[0],'left');c.move(seasons[1],'right');assert.equal(focused.length,count);
});

test('compact episode focus follows the rendered number of columns',()=>{
 const {c,focused,episodes}=detailFocusHarness({cast:false});
 const grid=episodes[0].parentNode;
 grid.classList={contains:name=>name==='catalog-episode-grid'||name==='is-compact'};
 episodes.splice(0,episodes.length,...Array.from({length:8},(_,index)=>({
  getAttribute:name=>name==='data-focus'?'catalog-episode-'+(index+1):null,
  getBoundingClientRect:()=>({top:Math.floor(index/3)*60}),parentNode:grid
 })));
 c.move(episodes[0],'down');assert.equal(focused.at(-1),'catalog-episode-4');
 c.move(episodes[2],'down');assert.equal(focused.at(-1),'catalog-episode-6');
 c.move(episodes[3],'up');assert.equal(focused.at(-1),'catalog-episode-1');
});

test('detail graph includes expandable overview and skips missing sections',()=>{
 let h=detailFocusHarness({cast:false,overview:true});
 h.c.move(h.actions.find,'up');assert.equal(h.focused.at(-1),'catalog-overview-toggle');
 h.c.move(h.actions.overview,'down');assert.equal(h.focused.at(-1),'catalog-find');
 h.c.move(h.actions.watch,'down');assert.equal(h.focused.at(-1),'catalog-episode-mode-torrent');
 h.c.move(h.modes[1],'down');assert.equal(h.focused.at(-1),'catalog-season-1');
 h.c.move(h.views[0],'down');assert.equal(h.focused.at(-1),'catalog-season-1');
 h.c.move(h.seasons[0],'up');assert.equal(h.focused.at(-1),'catalog-episode-view-cards');
 h.c.move(h.actions.overview,'up');assert.equal(h.focused.at(-1),'catalog-back');
 h=detailFocusHarness({seasons:false});
 h.c.move(h.actions.watch,'down');assert.equal(h.focused.at(-1),'catalog-episode-1');
 h.c.move(h.episodes[0],'up');assert.equal(h.focused.at(-1),'catalog-watch');
 h=detailFocusHarness({seasons:false,episodes:false});
 h.c.move(h.actions.watch,'down');assert.equal(h.focused.at(-1),'catalog-cast-0');
 h.c.move(h.people[0],'up');assert.equal(h.focused.at(-1),'catalog-watch');
});

test('detail chrome resets on Back and unmount while list state is preserved',()=>{
 const {c,root,prefs,focused,requests}=harness(),changes=[];
 root.querySelector=()=>({});c.options.detailChanged=enabled=>changes.push(enabled);
 c.renderList=()=>{};prefs.focus='catalog-movie-42';c.view.focus=prefs.focus;root.scrollTop=480;
 c.open(42);assert.deepEqual(changes,[true]);
 assert.equal(requests[0].path,'/api/catalog/movie/42');
 assert.equal(c.back(),true);assert.deepEqual(changes,[true,false]);assert.equal(root.scrollTop,480);assert.equal(focused.at(-1),'catalog-movie-42');
 requests[0].done(null,{tmdbId:42});assert.equal(c.detail,null,'stale detail cannot reopen full-screen chrome');
 c.unmount();assert.equal(changes.at(-1),false);
});

(function () {
 'use strict';
 const c=Object.create(Catalog.prototype);
 c.e=String;
 c.button=Catalog.prototype.button;
 c.view={provider:'hbo',category:'new',query:''};
 c.kind='tv';
 const root={
   innerHTML:'',
   querySelectorAll(){return [];},
   querySelector(selector){return selector==='.catalog-filter-panel'?this.panel:null;},
   panel:{innerHTML:'',querySelectorAll(){return [];}}
 };
 c.root=root;
 c.renderFilters();
 assert.match(root.panel.innerHTML,/HBO\/Max 新剧集/);
 assert.match(root.panel.innerHTML,/data-provider="netflix"/);
 assert.ok(root.panel.innerHTML.indexOf('data-provider="paramount"')<root.panel.innerHTML.indexOf('data-provider="disney"'));
 assert.match(root.panel.innerHTML,/aria-pressed="true"/);
 c.view={mode:'feed',provider:'home',category:'trending',query:''};c.renderFilters();
 assert.match(root.panel.innerHTML,/data-filter-row="provider"/);assert.match(root.panel.innerHTML,/data-provider="home"[^>]*aria-pressed="true"/);
 assert.doesNotMatch(root.panel.innerHTML,/data-filter-row="category"/);
 c.view={provider:'hbo',category:'new',query:''};c.renderFilters();
 c.view={provider:'disney',category:'popular',query:''};c.renderFilters();
 assert.match(root.panel.innerHTML,/data-provider="disney" aria-pressed="true"/);
 assert.match(root.panel.innerHTML,/热门电视剧/);assert.match(root.panel.innerHTML,/新上映剧集/);
 const chinesePlatforms=[['tencent','腾讯视频','国产热播剧'],['iqiyi','爱奇艺','悬疑推理剧'],['youku','优酷','武侠仙侠'],['mango','芒果TV','湖南卫视综艺'],['bilibili','哔哩哔哩','B站独播动画']];
 for(const [provider,label,category] of chinesePlatforms){
  c.view={provider,category:'today',query:''};c.renderFilters();
  assert.match(root.panel.innerHTML,new RegExp('data-provider="'+provider+'"[^>]*>'+label));
  assert.match(root.panel.innerHTML,new RegExp(category));
  assert.match(root.panel.innerHTML,/data-category="today"[^>]*aria-pressed="true"/);
  assert.doesNotMatch(root.panel.innerHTML,/新上架/);
 }
 c.kind='movie';c.view={provider:'all',category:'popular',query:''};
 c.renderFilters();
 assert.ok(root.panel.innerHTML.indexOf('data-category="trending"')<root.panel.innerHTML.indexOf('data-category="new"'));
 assert.ok(root.panel.innerHTML.indexOf('data-category="new"')<root.panel.innerHTML.indexOf('data-category="popular"'));
 assert.ok(root.panel.innerHTML.indexOf('data-category="popular"')<root.panel.innerHTML.indexOf('data-category="top_rated"'));
 c.kind='tv';c.view={provider:'all',category:'trending',query:''};c.renderFilters();
 assert.match(root.panel.innerHTML,/本周热门/);assert.ok(root.panel.innerHTML.indexOf('data-category="trending"')<root.panel.innerHTML.indexOf('data-category="popular"'));
})();

test('a playback round trip preserves source results, filters and scroll without a new search',()=>{
 const {c,requests}=harness();
 const resultNodes={scrollTop:640},layer={hidden:false,innerHTML:'existing resource cards',querySelector:()=>resultNodes};
 const data={items:[{magnet:'magnet:?xt=urn:btih:first'},{magnet:'magnet:?xt=urn:btih:second'}]},filters={quality:'1080p',provider:'Torrentio'};
 Object.assign(c,{detail:{tmdbId:157336},sourceLayer:layer,sourceOpen:true,sourceData:data,sourceFilters:filters});
 assert.equal(c.suspendSources(),true);
 assert.equal(layer.hidden,true);
 resultNodes.scrollTop=0;
 assert.equal(c.suspendSources(),false); // A next-episode transition must not replace the saved scroll.
 assert.equal(c.resumeSources(),true);
 assert.equal(layer.hidden,false);
 assert.equal(layer.innerHTML,'existing resource cards');
 assert.equal(resultNodes.scrollTop,640);
 assert.equal(c.sourceData,data);
 assert.equal(c.sourceFilters,filters);
 assert.equal(requests.length,0);
 assert.equal(c.resumeSources(),false);
});

test('leaving the detail while sources are suspended cannot reopen a stale resource dialog',()=>{
 const {c,focused}=harness();
 const layer={hidden:false,innerHTML:'old resource cards',querySelector:()=>({scrollTop:200})};
 Object.assign(c,{detail:{tmdbId:157336},sourceLayer:layer,sourceOpen:true,sourceGeneration:0});
 c.suspendSources();
 c.unmount();
 assert.equal(c.resumeSources(),false);
 assert.equal(layer.hidden,true);
 assert.equal(layer.innerHTML,'');
 assert.deepEqual(focused,[]);
});

test('resource filters have semantic icons and card accents stay tied to resolution',()=>{
 const {c}=harness(), filters=[['quality','清晰度'],['codec','编码'],['release','版本'],['provider','来源']];
 const filterButtons=filters.map(([field])=>({
  innerHTML:'',pressed:null,
  getAttribute(name){return name==='data-source-filter'?field:null;},
  setAttribute(name,value){if(name==='aria-pressed')this.pressed=value;}
 }));
 const summary={textContent:''}, results={innerHTML:''};
 const sort={innerHTML:''}, reset={innerHTML:''}, refresh={innerHTML:''};
 const sources={
  innerHTML:'',
  querySelector(selector){return selector==='.source-summary'?summary:selector==='.source-results'?results:selector==='[data-focus="source-sort"]'?sort:selector==='[data-focus="source-reset"]'?reset:selector==='[data-focus="source-refresh"]'?refresh:selector==='.source-filter-options'?{hidden:true}:null;},
  querySelectorAll(selector){return selector==='[data-source-filter]'?filterButtons:[];}
 };
 c.sourceData={items:[
  {title:'2160 source',filename:'Film.iTA-ENG.DV.HDR10+.DDP5.1.Atmos',quality:'2160p',codec:'HEVC',release:'WEB-DL',provider:'YTS',seeders:8,magnet:'magnet:?xt=urn:btih:one'},
  {title:'1080 source',quality:'1080p',seeders:4,magnet:'magnet:?xt=urn:btih:two'},
  {title:'720 source',quality:'720p',seeders:2,magnet:'magnet:?xt=urn:btih:three'},
  {title:'unknown source',quality:'',seeders:0,magnet:'magnet:?xt=urn:btih:four'}
 ]};
 c.sourceFilters={quality:'all',provider:'all',codec:'all',release:'all',season:'all',episode:'all',order:'asc'};
 c.detail={kind:'movie'};c.e=String;
 c.button=Catalog.prototype.button;
 c.sourceLayer={querySelector:selector=>selector==='.source-summary'?summary:selector==='.catalog-sources'?sources:null};
 c.options={playMagnet(){}};
 c.renderSources();
 filterButtons.forEach(button=>assert.match(button.innerHTML,/<svg viewBox="0 0 24 24">/));
 assert.match(filterButtons[0].innerHTML,/清晰度 · 全部/);
 assert.match(sources.innerHTML,/source-filter-icon/);
 assert.match(sources.innerHTML,/重新搜索/);
 assert.match(results.innerHTML,/source-accent-0/);
 assert.match(results.innerHTML,/source-accent-1/);
 assert.match(results.innerHTML,/source-accent-2/);
 assert.match(results.innerHTML,/source-accent-neutral/);
 assert.doesNotMatch(results.innerHTML,/source-accent-3/);
 assert.match(results.innerHTML,/class="source-card-meta-row"><span class="source-card-meta">[\s\S]*?<\/span><span class="source-card-quality" aria-hidden="true">2160p<\/span>/);
 assert.match(results.innerHTML,/class="source-card[^\"]*has-quality[^\"]*"[^>]*>[\s\S]*?<span class="source-card-meta-row">/);
 assert.match(results.innerHTML,/class="source-card-quality" aria-hidden="true">1080p<\/span>/);
 assert.match(results.innerHTML,/class="source-card-quality" aria-hidden="true">720p<\/span>/);
 assert.match(results.innerHTML,/<span class="source-card-seeders">做种 8<\/span>/);
 assert.match(results.innerHTML,/<span class="source-card-peers">连接 0<\/span>/);
 assert.match(results.innerHTML,/<span class="source-card-tags"><span class="source-card-tag-media">DV<\/span><span class="source-card-tag-media">HDR10\+<\/span><span class="source-card-tag-media">Atmos<\/span><span class="source-card-tag-media">DDP5\.1<\/span><span>HEVC<\/span><span>WEB-DL<\/span><span>YTS<\/span>/);
 assert.doesNotMatch(results.innerHTML,/<span class="source-card-tag-media">(?:HDR10|HDR|意大利语|意\/英双语)<\/span>/);
 assert.doesNotMatch(results.innerHTML,/class="source-card-quality"[^>]*>(?:unknown|未知|其他)</i);
 const unknownCard=results.innerHTML.match(/data-source="3"[^>]*>([\s\S]*?)<\/button>/);
 assert.ok(unknownCard);assert.doesNotMatch(unknownCard[1],/source-card-quality/);
 assert.doesNotMatch(unknownCard[0],/has-quality/);
 assert.doesNotMatch(results.innerHTML,/source-card-tags">[\s\S]{0,80}>1080p<\/span>/,'quality is not repeated among the small tags');
 assert.doesNotMatch(results.innerHTML,/data-source-download=/,'downloader actions are hidden until a client is configured');
 assert.doesNotMatch(results.innerHTML,/source-card-shell has-download/,'unconfigured cards do not reserve a download-action region');
 c.options.preferences=()=>({downloadClient:'aria2'});c.updateSources();
 assert.equal((results.innerHTML.match(/data-source-download=/g)||[]).length,4,'configured download client exposes one action per result');
 assert.equal((results.innerHTML.match(/source-card-shell has-download/g)||[]).length,4,'configured cards reserve space for their download action');
});

test('source status row keeps retry and refresh on one horizontal route and enters the first filter row',()=>{
 const {c,focused}=harness();
 const node=(id,left,top,shown=true)=>({offsetWidth:shown?100:0,offsetHeight:shown?40:0,getAttribute:()=>id,getBoundingClientRect:()=>({left,top,width:100,height:40})});
 const hidden=node('hidden-retry',20,100,false),retry=node('retry',160,100),refresh=node('source-refresh',700,100),close=node('catalog-source-close',700,20);
 const first=node('source-filter-quality',160,200),next=node('source-filter-provider',700,260);
 const row={classList:{contains:name=>name==='source-heading'},querySelectorAll:()=>[hidden,retry,refresh]};
 const scope={contains:()=>true,querySelector:()=>null,querySelectorAll:selector=>selector==='.source-header-actions .focusable'?[close]:selector==='.source-filterbar .focusable'?[first,next]:[]};
 row.parentNode=scope;[hidden,retry,refresh].forEach(button=>button.parentNode=row);
 Object.assign(c,{sourceOpen:true,sourceMode:'torrent',sourceLayer:scope});
 c.move(retry,'right');assert.equal(focused.at(-1),'source-refresh');
 c.move(refresh,'left');assert.equal(focused.at(-1),'retry','hidden retry controls are skipped');
 c.move(refresh,'down');assert.equal(focused.at(-1),'source-filter-quality','do not jump diagonally into the second filter row');
 c.move(refresh,'up');assert.equal(focused.at(-1),'catalog-source-close');
 const count=focused.length;c.move(retry,'left');assert.equal(focused.length,count,'the left edge stays in the status row');
});

for (const kind of ['movie','tv']) test(kind+' source title counts follow arrivals, filters and empty results',()=>{
 const {c}=harness(),summary={hidden:true,textContent:''},results={innerHTML:''},refresh={},reset={},sort={};
 const sources={
  innerHTML:'',
  querySelector(selector){return selector==='.source-results'?results:selector==='[data-focus="source-refresh"]'?refresh:selector==='[data-focus="source-reset"]'?reset:selector==='[data-focus="source-sort"]'?sort:null;},
  querySelectorAll:()=>[]
 };
 c.sourceLayer={querySelector:selector=>selector==='.catalog-sources'?sources:selector==='.source-summary'?summary:null};
 c.detail={kind};c.e=String;c.options={};
 c.sourceFilters={quality:'all',provider:'all',codec:'all',release:'all',season:'all',episode:'all',order:'asc'};
 c.sourceData={items:[],providers:[{name:'YTS',status:'ok',count:0}]};
 c.renderSources();
 assert.equal(summary.hidden,false);assert.equal(summary.textContent,'· 0 个种子');
 c.sourceData.items=[
  {title:'4K version',quality:'2160p',season:1,episode:2},
  {title:'HD version',quality:'1080p',season:1,episode:2}
 ];
 c.updateSources();assert.equal(summary.textContent,'· 2 个种子');
 c.sourceFilters.quality='1080p';c.updateSources();assert.equal(summary.textContent,'· 1 / 2 个种子');
 c.sourceData.items.push({title:'another 4K version',quality:'2160p',season:1,episode:2});
 c.updateSources();assert.equal(summary.textContent,'· 1 / 3 个种子','arrivals update the total while keeping the active filter');
 c.sourceFilters.quality='720p';c.updateSources();assert.equal(summary.textContent,'· 0 / 3 个种子');
 c.sourceFilters.quality='all';c.renderSources();assert.equal(summary.textContent,'· 3 个种子');
 assert.doesNotMatch(sources.innerHTML,/source-summary/,'the result count stays in the persistent dialog title');
});

test('upcoming air dates stay visible but cannot start a source search',()=>{
 assert.equal(Catalog.isEpisodeUpcoming('2026-12-03',new Date(2026,11,2,23,59)),true);
 assert.equal(Catalog.isEpisodeUpcoming('2026-12-02',new Date(2026,11,2,23,59)),false);
 assert.equal(Catalog.isEpisodeUpcoming('2026-12-01',new Date(2026,11,2)),false);
 assert.equal(Catalog.isEpisodeUpcoming('2026-02-30',new Date(2026,1,1)),false);
 assert.equal(Catalog.isEpisodeUpcoming('',new Date(2026,11,2)),false);

 const future={getAttribute:name=>({ 'data-episode':'9','data-episode-name':'未来的一集','data-upcoming':'true' })[name]||null};
 const aired={getAttribute:name=>({ 'data-episode':'1','data-episode-name':'已经播出','data-upcoming':null })[name]||null};
 const dateUnknown={getAttribute:name=>({ 'data-episode':'2','data-episode-name':'时间未定','data-air-date-unknown':'true' })[name]||null};
 const beyondSchedule={getAttribute:name=>({ 'data-episode':'10','data-episode-name':'尚未排期','data-air-date-unknown':'true','data-unscheduled':'true' })[name]||null};
 const container={innerHTML:'',querySelectorAll:selector=>selector==='[data-episode]'?[future,aired,dateUnknown,beyondSchedule]:[]};
 const requests=[],toasts=[];
 let seasonDone;
 const c=Object.create(Catalog.prototype);
 Object.assign(c,{
  active:true,generation:1,seasonGeneration:0,detail:{tmdbId:42},pending:[],
  root:{querySelector:()=>container,querySelectorAll:()=>[]},
  closeSources(){},imageFallbacks(){},findSources(){requests.push('sources');},
  e:String,
  options:{
   request(path,method,body,done){seasonDone=done;return {path};},
   toast(message){toasts.push(message);}
  }
 });
 c.loadSeason(1);
 seasonDone(null,{episodes:[
  {episode_number:9,name:'第 9 集',air_date:'2999-01-02',runtime:45,stillUrl:'https://image.tmdb.org/t/p/w300/future.jpg'},
  {episode_number:1,name:'已经播出',air_date:'2000-01-01',runtime:45},
  {episode_number:2,name:'时间未定',air_date:'',runtime:45},
  {episode_number:10,name:'尚未排期',air_date:'',runtime:45}
 ]});
 assert.match(container.innerHTML,/loading="lazy"/);
 assert.match(container.innerHTML,/future\.jpg/);
 assert.match(container.innerHTML,/data-episode="1" data-air-date="2000-01-01"/);
 assert.match(container.innerHTML,/尚未播出/);
 assert.match(container.innerHTML,/<span class="episode-compact-number" aria-hidden="true">第 9 集<\/span>/);
 assert.match(container.innerHTML,/<span class="episode-number">第 9 集<\/span>/);
 assert.match(container.innerHTML,/aria-label="第 2 集，播出时间未定"[^>]*data-air-date-unknown="true"/);
 assert.match(container.innerHTML,/data-air-date-unknown="true"><span class="episode-compact-number"/);
 assert.doesNotMatch(container.innerHTML,/data-upcoming="true" data-air-date-unknown="true"/);
 assert.match(container.innerHTML,/aria-label="第 10 集，播出时间未定，暂不可播放"[^>]*data-unscheduled="true"[^>]*data-air-date-unknown="true"/);
 const playableUndated=container.innerHTML.match(/<button[^>]*data-episode="2"[^>]*>[\s\S]*?<\/button>/)[0];
 const blockedUndated=container.innerHTML.match(/<button[^>]*data-episode="10"[^>]*>[\s\S]*?<\/button>/)[0];
 assert.match(playableUndated,/episode-status-clock/);assert.doesNotMatch(playableUndated,/episode-status-triangle/);
 assert.match(blockedUndated,/episode-status-clock/);assert.doesNotMatch(blockedUndated,/episode-status-triangle/);
 future.onclick.call(future);
 assert.deepEqual(requests,[]);
 assert.deepEqual(toasts,['该集尚未播出，暂不搜索播放资源']);
 aired.onclick.call(aired);
 assert.deepEqual(requests,['sources']);
 dateUnknown.onclick.call(dateUnknown);
 assert.deepEqual(requests,['sources','sources'],'unknown air date remains playable');
 beyondSchedule.onclick.call(beyondSchedule);
 assert.deepEqual(requests,['sources','sources'],'undated episodes beyond the last scheduled upcoming episode cannot start playback');
 assert.equal(toasts.at(-1),'该集尚未排期，暂不可播放');
});

test('search status exposes the actual per-source time, cache and failure, no fabricated timestamp',()=>{
 const c=Object.create(Catalog.prototype), stamp=new Date(2026,11,26,10,24,22).getTime();
 assert.equal(c.sourceSearchStatus({providers:[{name:'EZTV',status:'ok',count:1}],searchedAt:stamp,cached:true}),'EZTV · 12-26 10:24:22（缓存）');
 assert.equal(c.sourceSearchStatus({providers:[{name:'EZTV',status:'ok',count:1}],searchedAt:stamp,cached:false}),'EZTV · 12-26 10:24:22（新查询）');
 assert.equal(c.sourceSearchStatus({providers:[{name:'EZTV',status:'partial'}],searchedAt:stamp,cached:false}),'EZTV · 12-26 10:24:22（部分结果）');
 assert.equal(c.sourceSearchStatus({providers:[{name:'EZTV',status:'error'}],searchedAt:stamp,cached:false}),'EZTV · 12-26 10:24:22（查询失败）');
 assert.equal(c.sourceSearchStatus({providers:[{name:'旧接口',status:'ok'}]}),'');
 assert.match(c.sourceSearchStatus({providers:[{name:'A',status:'loading'},{name:'B',status:'ok',searchedAt:stamp,cached:true}]}),/A · 正在搜索 · B · 12-26 10:24:22（缓存）/);
});

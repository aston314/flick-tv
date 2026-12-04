const test = require('node:test');
const assert = require('node:assert/strict');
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
 c.open=function(id){this.detail={tmdbId:id};};
 c.closeSourceFilter=()=>false;c.closeSources=()=>false;c.renderList=()=>rendered++;
 c.openExternal('tv',1396,()=>returned++);assert.equal(c.active,true);assert.equal(c.kind,'tv');assert.equal(c.detail.tmdbId,1396);
 assert.equal(c.back(),true);assert.equal(returned,1);assert.equal(rendered,0);assert.equal(c.active,false);
 assert.equal(c.back(),false);assert.equal(returned,1);
});
test('new movie and TV views start with trending and keep it while appending pages',()=>{
 const {c,requests}=harness();c.renderList=function(){};
 c.mount('movie');assert.equal(c.view.category,'trending');assert.equal(requests[0].path,'/api/catalog/movie?category=trending&query=&page=1');
 requests[0].done(null,response(1,[11,12]));c.load(true,false);assert.equal(requests[1].path,'/api/catalog/movie?category=trending&query=&page=2');
 c.mount('tv');assert.equal(c.view.category,'trending');assert.equal(requests[2].path,'/api/catalog/tv?category=trending&query=&page=1&provider=all');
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

function detailFocusHarness({cast=true,seasons=true,episodes=true,overview=false,tv=true}={}) {
 const h=harness(),{c,focused}=h;
 const node=id=>({getAttribute:name=>name==='data-focus'?id:null});
 const actions={find:node('catalog-find'),online:tv?null:node('catalog-online'),watch:tv?node('catalog-watch'):null,back:node('catalog-back'),overview:overview?node('catalog-overview-toggle'):null};
 const group=(name,nodes)=>{const g={classList:{contains:value=>value===name},children:nodes};nodes.forEach(n=>{n.parentNode=g;});return g;};
 const people=group('catalog-cast-row',cast?[node('catalog-cast-0'),node('catalog-cast-1')]:[]);
 const seasonGroup=group('catalog-seasons',seasons?[node('catalog-season-1'),node('catalog-season-2')]:[]);
 const episodeGroup=group('catalog-episode-grid',episodes?[1,2,3].map(n=>node('catalog-episode-'+n)):[]);
 const all=[...Object.values(actions).filter(Boolean),...people.children,...seasonGroup.children,...episodeGroup.children];
 c.detail={kind:tv?'tv':'movie'};c.root={contains:()=>true,querySelector(selector){
  if(selector==='.catalog-cast-row .focusable')return people.children[0]||null;
  if(selector==='.catalog-seasons [aria-pressed="true"]'||selector==='.catalog-seasons .focusable')return seasonGroup.children[0]||null;
  if(selector==='.catalog-episode-grid .focusable')return episodeGroup.children[0]||null;
  const match=selector.match(/^\[data-focus="([^"]+)"\]$/);return match?all.find(n=>n.getAttribute('data-focus')===match[1])||null:null;
 },querySelectorAll(selector){
  return selector==='.catalog-detail-actions .focusable'?[actions.watch||actions.online,actions.find]:selector==='.catalog-episode-grid .focusable'?episodeGroup.children:[];
 }};
 c.options.sidebar=()=>{throw new Error('Full-screen detail must never focus the hidden sidebar');};
 c.options.focus=id=>{focused.push(id);return true;};
 return {...h,actions,people:people.children,seasons:seasonGroup.children,episodes:episodeGroup.children};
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

test('TV detail puts episodes before cast and restores the last episode after browsing actors',()=>{
 const {c,focused,actions,seasons,episodes,people}=detailFocusHarness();
 c.move(actions.watch,'down');assert.equal(focused.at(-1),'catalog-season-1');
 c.move(seasons[0],'down');assert.equal(focused.at(-1),'catalog-episode-1');
 c.move(episodes[0],'right');assert.equal(focused.at(-1),'catalog-episode-2');
 c.move(episodes[2],'down');assert.equal(focused.at(-1),'catalog-cast-0');
 c.move(people[0],'up');assert.equal(focused.at(-1),'catalog-episode-3');
 c.move(episodes[0],'up');assert.equal(focused.at(-1),'catalog-season-1');
 c.move(seasons[0],'up');assert.equal(focused.at(-1),'catalog-watch');
 const count=focused.length;c.move(episodes[2],'left');c.move(seasons[0],'left');c.move(seasons[1],'right');assert.equal(focused.length,count);
});

test('detail graph includes expandable overview and skips missing sections',()=>{
 let h=detailFocusHarness({cast:false,overview:true});
 h.c.move(h.actions.find,'up');assert.equal(h.focused.at(-1),'catalog-overview-toggle');
 h.c.move(h.actions.overview,'down');assert.equal(h.focused.at(-1),'catalog-find');
 h.c.move(h.actions.find,'down');assert.equal(h.focused.at(-1),'catalog-season-1');
 h.c.move(h.seasons[0],'up');assert.equal(h.focused.at(-1),'catalog-find');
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
 c.view={provider:'disney',category:'popular',query:''};c.renderFilters();
 assert.match(root.panel.innerHTML,/data-provider="disney" aria-pressed="true"/);
 assert.match(root.panel.innerHTML,/热门电视剧/);assert.match(root.panel.innerHTML,/新上映剧集/);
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
  {title:'2160 source',quality:'2160p',seeders:8,magnet:'magnet:?xt=urn:btih:one'},
  {title:'1080 source',quality:'1080p',seeders:4,magnet:'magnet:?xt=urn:btih:two'},
  {title:'720 source',quality:'720p',seeders:2,magnet:'magnet:?xt=urn:btih:three'},
  {title:'unknown source',quality:'',seeders:0,magnet:'magnet:?xt=urn:btih:four'}
 ]};
 c.sourceFilters={quality:'all',provider:'all',codec:'all',release:'all',season:'all',episode:'all',order:'asc'};
 c.detail={kind:'movie'};c.e=String;
 c.button=Catalog.prototype.button;
 c.sourceLayer={querySelector:()=>sources};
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
});

test('upcoming air dates stay visible but cannot start a source search',()=>{
 assert.equal(Catalog.isEpisodeUpcoming('2026-12-03',new Date(2026,11,2,23,59)),true);
 assert.equal(Catalog.isEpisodeUpcoming('2026-12-02',new Date(2026,11,2,23,59)),false);
 assert.equal(Catalog.isEpisodeUpcoming('2026-12-01',new Date(2026,11,2)),false);
 assert.equal(Catalog.isEpisodeUpcoming('2026-02-30',new Date(2026,1,1)),false);
 assert.equal(Catalog.isEpisodeUpcoming('',new Date(2026,11,2)),false);

 const future={getAttribute:name=>({ 'data-episode':'9','data-episode-name':'未来的一集','data-upcoming':'true' })[name]||null};
 const aired={getAttribute:name=>({ 'data-episode':'1','data-episode-name':'已经播出','data-upcoming':null })[name]||null};
 const container={innerHTML:'',querySelectorAll:selector=>selector==='[data-episode]'?[future,aired]:[]};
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
  {episode_number:1,name:'已经播出',air_date:'2000-01-01',runtime:45}
 ]});
 assert.match(container.innerHTML,/loading="lazy"/);
 assert.match(container.innerHTML,/future\.jpg/);
 assert.match(container.innerHTML,/尚未播出/);
 const visibleEpisodeText=container.innerHTML.replace(/<[^>]*>/g,'');
 assert.equal((visibleEpisodeText.match(/第 9 集/g)||[]).length,1);
 future.onclick.call(future);
 assert.deepEqual(requests,[]);
 assert.deepEqual(toasts,['该集尚未播出，暂不搜索播放资源']);
 aired.onclick.call(aired);
 assert.deepEqual(requests,['sources']);
});

function onlineHarness() {
 const h=harness(), {c,prefs,focused}=h;
 function node(){return {innerHTML:'',textContent:'',className:'',attrs:{},setAttribute(k,v){this.attrs[k]=v;},getAttribute(k){return this.attrs[k];},querySelectorAll(){return [];}};}
 const summary=node(),grid=node(),refresh=node(),close=node(),torrents=node(),panel=node();
 const sections={};
 for(const id of ['vidrock','hexa']) {
  const first=node(),extra=node(),status=node();first.attrs['data-focus']='catalog-online-'+id+'-0';
  sections[id]={first,extra,status,querySelector:s=>s==='[data-online-primary]'?first:s==='.online-provider-extra'?extra:status};
 }
 c.detail={kind:'tv',tmdbId:171802,title:'中文剧名',originalTitle:'Series'};c.selectedEpisode={episodeName:'第二集'};
 c.sourceLayer={hidden:true,innerHTML:'',querySelector(s){
  if(s==='.catalog-sources')return panel;
  if(s==='.online-provider-grid')return grid;
  if(s==='.source-summary')return summary;
  if(s.includes('source-refresh'))return refresh;
  if(s.includes('catalog-source-close'))return close;
  if(s.includes('catalog-source-torrents'))return torrents;
  const match=s.match(/data-online-provider="([^"]+)"/);return match?sections[match[1]]:null;
 }};
 c.options.focus=id=>{prefs.focus=id;focused.push(id);return true;};
 const played=[];c.options.playOnline=item=>{played.push(item);c.suspendSources();};
 const identity={kind:'tv',tmdbId:171802,season:1,episode:2};
 c.playOnline(identity,{getAttribute:()=> 'catalog-online'});
 return {...h,sections,summary,grid,refresh,identity,played};
}
function providerList(h){h.requests[0].done(null,{providers:[{id:'vidrock',name:'Vidrock',line:'Nova',recommended:true},{id:'hexa',name:'Hexa'}]});}
function stream(name){return {name,language:'English',quality:'最高 1080p',source:'https://media.invalid/'+name,headers:{Referer:'https://source.invalid/'},player:'media3',format:'hls'};}

test('websites load independently, keep focus stable and preserve the selected episode through playback',()=>{
 const h=onlineHarness(),{c,requests,focused,sections,identity,played}=h;
 assert.equal(requests[0].path,'/api/player/online/providers');providerList(h);
 assert.equal(requests.length,3);assert.equal(requests[1].body.provider,'vidrock');assert.equal(requests[2].body.provider,'hexa');
 assert.deepEqual({...requests[1].body,provider:undefined},{...identity,provider:undefined});
 assert.equal(focused.at(-1),'catalog-online-vidrock-0');assert.match(sections.vidrock.first.innerHTML,/Nova/);
 c.playOnline(identity,{getAttribute:()=> 'catalog-online'});assert.equal(requests.length,3);
 requests[2].done(null,{provider:'Hexa',items:[stream('alpha'),stream('delta')]});
 assert.equal(sections.vidrock.first.attrs['aria-busy'],'true');assert.match(sections.hexa.extra.innerHTML,/delta/);
 assert.equal(focused.at(-1),'catalog-online-vidrock-0');assert.equal(played.length,0);
 requests[1].done(null,{provider:'Vidrock',items:[stream('Nova')]});
 const primary=sections.vidrock.first;c.options.focus('catalog-online-hexa-1');c.selectOnlineSource(c.onlineProviders[1],1);
 assert.equal(played[0].source,'https://media.invalid/delta');assert.equal(played[0].meta,'Hexa · delta');
 assert.equal(played[0].subtitleContext.episode,2);assert.equal(played[0].subtitleContext.displayTitle,'中文剧名');assert.equal(played[0].subtitleContext.episodeName,'第二集');
 assert.equal(played[0].headers.Referer,'https://source.invalid/');assert.equal(c.sourceLayer.hidden,true);
 c.resumeSources();assert.equal(c.sourceLayer.hidden,false);assert.equal(focused.at(-1),'catalog-online-hexa-1');assert.equal(requests.length,3);assert.equal(sections.vidrock.first,primary);
});

test('one failed website retries alone and closing cancels every pending request',()=>{
 const h=onlineHarness(),{c,requests,sections,focused}=h;providerList(h);
 requests[1].done(Error('暂时不可用'));requests[2].done(null,{items:[stream('alpha')]});
 assert.match(sections.vidrock.first.innerHTML,/暂时不可用/);assert.equal(sections.hexa.first.attrs['aria-busy'],'false');
 c.options.focus('catalog-online-vidrock-0');sections.vidrock.first.onclick();
 assert.equal(requests.length,4);assert.equal(requests[3].body.provider,'vidrock');assert.equal(focused.at(-1),'catalog-online-vidrock-0');
 c.closeSources();assert.equal(requests[3].aborted,true);requests[3].done(null,{items:[stream('late')]});assert.equal(c.sourceLayer.hidden,true);
 const next=onlineHarness();providerList(next);next.c.unmount();
 assert.equal(next.requests[1].aborted,true);assert.equal(next.requests[2].aborted,true);
 next.requests[2].done(null,{items:[stream('late')]});assert.equal(next.played.length,0);
});

test('website arrows follow columns and alternatives without entering unavailable controls',()=>{
 const h=onlineHarness(),{c,requests,focused}=h;providerList(h);
 requests[2].done(null,{items:[stream('alpha'),stream('delta')]});
 const at=id=>({getAttribute:()=>id});
 c.moveOnline(at('catalog-online-vidrock-0'),'right');assert.equal(focused.at(-1),'catalog-online-hexa-0');
 c.moveOnline(at('catalog-online-hexa-0'),'down');assert.equal(focused.at(-1),'catalog-online-hexa-1');
 c.moveOnline(at('catalog-online-hexa-1'),'left');assert.equal(focused.at(-1),'catalog-online-vidrock-0');
 c.moveOnline(at('catalog-online-hexa-1'),'up');assert.equal(focused.at(-1),'catalog-online-hexa-0');
 c.moveOnline(at('catalog-online-hexa-0'),'up');assert.equal(focused.at(-1),'source-refresh');
 c.moveOnline(at('source-refresh'),'down');assert.equal(focused.at(-1),'catalog-online-vidrock-0');
});

test('catalog failure stays retryable and a cancelled catalog cannot create site requests',()=>{
 const h=onlineHarness();h.requests[0].done(Error('offline'));assert.match(h.summary.textContent,/加载失败/);
 h.refresh.onclick();assert.equal(h.requests.length,2);h.c.closeSources();assert.equal(h.requests[1].aborted,true);
 h.requests[1].done(null,{providers:[{id:'hexa',name:'Hexa'}]});assert.equal(h.requests.length,2);
});

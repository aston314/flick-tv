const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout,requestAnimationFrame:fn=>fn(),FlickFocusModel:require('./focus-model'),FlickSourceModel:require('./source-model')};
require('./catalog.js');require('./catalog-person.js');require('./catalog-platforms.js');
const Catalog=window.FlickCatalog;
function harness(){
 const requests=[],prefs={focus:'platform-category-popular'},grid={children:[],innerHTML:'',getAttribute:()=> '5'},tabs=[];
 const panel={innerHTML:'',hidden:true,querySelector:()=>null,querySelectorAll:()=>[]},body={innerHTML:''};
 const c=new Catalog({scrollHeight:2000,scrollTop:0,clientHeight:600,addEventListener(){},contains:()=>true,querySelector(s){if(s==='.catalog-platforms')return panel;if(s==='.platform-work-grid')return grid;if(s==='.catalog-detail-body')return body;return null;},querySelectorAll:()=>tabs},{escape:s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;'),currentFocus:()=>prefs.focus,focus(id){prefs.focus=id;return true;},request(path,method,body,done){const req={path,done,abort(){this.aborted=true;}};requests.push(req);return req;}});
 Object.assign(c,{active:true,generation:1,platformBrowser:{id:213,name:'Netflix',kind:'tv',category:'popular',calendar:{date:'2026-12-16',timezone:'Asia/Shanghai'},revision:0,items:[],page:0,hasMore:false,loaded:false,loading:false},platformFooter(){},appendPlatformTitles(items,append){const nodes=items.map(item=>({parentNode:grid,getAttribute:key=>key==='data-focus'?'platform-work-'+item.kind+'-'+item.tmdbId:null}));grid.children=append?grid.children.concat(nodes):nodes;}});
 return {c,requests,prefs,grid,panel,body};
}
const work=(tmdbId,kind='tv')=>({tmdbId,kind,title:'作品'+tmdbId});
test('platform browsing hides catalog search and preserves the underlying search state',()=>{
 const {c}=harness();c.view={searchOpen:true};let visible;
 c.options.searchChanged=shown=>{visible=shown;};
 c.syncSearch();assert.equal(visible,false);
 c.toggleSearch();assert.equal(c.view.searchOpen,true);
 c.platformBrowser=null;c.syncSearch();assert.equal(visible,true);
});
test('platform pages retain namespace, local calendar, page order and deduplicate appends',()=>{
 const {c,requests}=harness();c.loadPlatformTitles(false);c.loadPlatformTitles(false);assert.equal(requests.length,1);
 assert.equal(requests[0].path,'/api/catalog/platform/tv/213?category=popular&page=1&date=2026-12-16&timezone=Asia%2FShanghai');
 requests[0].done(null,{page:1,items:[work(1),work(1),work(3,'movie')],hasMore:true});
 c.loadPlatformTitles(true);assert.match(requests[1].path,/page=2/);requests[1].done(null,{page:2,items:[work(1),work(2)],hasMore:false});
 assert.deepEqual(c.platformBrowser.items.map(i=>i.tmdbId),[1,2]);
});
test('changing categories cancels old results and does not switch on focus alone',()=>{
 const {c,requests,prefs}=harness();c.loadPlatformTitles(false);const first=requests[0];
 c.options.focus('platform-category-week');assert.equal(c.platformBrowser.category,'popular');
 c.setPlatformCategory('week');assert.equal(first.aborted,true);assert.equal(prefs.focus,'platform-category-week');
 first.done(null,{page:1,items:[work(1)],hasMore:false});assert.deepEqual(c.platformBrowser.items,[]);
 requests[1].done(null,{page:1,items:[work(2)],hasMore:false});assert.equal(c.platformBrowser.items[0].tmdbId,2);
});
test('failed appends preserve results and retry only their page without stealing moved focus',()=>{
 const {c,requests,prefs}=harness();c.loadPlatformTitles(false);requests[0].done(null,{page:1,items:[work(1)],hasMore:true});
 c.loadPlatformTitles(true);requests[1].done(new Error('offline'));c.loadPlatformTitles(true);assert.equal(requests.length,2);assert.equal(c.platformBrowser.items.length,1);
 prefs.focus='platform-retry';c.loadPlatformTitles(true,true);assert.equal(prefs.focus,'platform-category-popular');assert.match(requests[2].path,/page=2/);
 prefs.focus='platform-back';requests[2].done(null,{page:2,items:[work(2)],hasMore:false});assert.equal(prefs.focus,'platform-back');
});
test('wrong page or incomplete data remains retryable and late replies after Back are ignored',()=>{
 const {c,requests}=harness();c.loadPlatformTitles(false);requests[0].done(null,{page:2,items:[]});assert.ok(c.platformBrowser.error);
 c.loadPlatformTitles(false,true);const p=c.platformBrowser;c.cancel();c.platformBrowser=null;requests[1].done(null,{page:1,items:[work(4)]});assert.equal(p.items.length,0);
});
test('movie platform metadata is async, cached, market-bound and ignores old title responses',()=>{
 const {c,requests,panel,prefs}=harness();c.platformBrowser=null;c.detail={kind:'movie',tmdbId:157336};c.loadDetailPlatforms();c.loadDetailPlatforms();assert.equal(requests.length,1);assert.equal(panel.hidden,true);
 requests[0].done(null,{region:'US',items:[{id:8,name:'Netflix'}]});assert.equal(panel.hidden,false);assert.match(panel.innerHTML,/美国地区/);assert.doesNotMatch(panel.innerHTML,/JustWatch/);assert.equal(prefs.focus,'platform-category-popular');
 c.loadDetailPlatforms();assert.equal(requests.length,1);
 c.moviePlatforms=null;c.loadDetailPlatforms();const next=c.detail;c.detail={kind:'movie',tmdbId:1};requests[1].done(null,{region:'US',items:[{id:9,name:'stale'}]});assert.doesNotMatch(panel.innerHTML,/stale/);
 c.detail=next;c.moviePlatforms=null;c.loadDetailPlatforms();requests[2].done(null,{region:'RU',items:[]});assert.ok(c.moviePlatforms.error);
});
test('TV platforms use detail data without a request; empty rows are hidden and names escaped',()=>{
 const {c,requests,panel}=harness();c.detail={kind:'tv',tmdbId:1,platforms:[{id:8,name:'<Netflix>'}]};c.loadDetailPlatforms();assert.equal(requests.length,0);assert.match(panel.innerHTML,/&lt;Netflix>/);assert.doesNotMatch(panel.innerHTML,/美国地区/);
 c.paintDetailPlatforms([]);assert.equal(panel.hidden,true);assert.equal(panel.innerHTML,'');
});
test('detail platform row uses bounded horizontal focus and connects episodes to cast',()=>{
 const {c,prefs,panel}=harness();c.platformBrowser=null;
 const node=id=>({getAttribute:()=>id}),a=node('catalog-platform-0'),b=node('catalog-platform-1'),actor=node('catalog-cast-0'),episode=node('catalog-episode-100'),season=node('catalog-season-1'),action=node('catalog-watch');
 panel.hidden=false;panel.contains=n=>n===a||n===b;panel.querySelectorAll=()=>[a,b];
 const oldQuery=c.root.querySelector;c.root.querySelector=s=>s==='[data-focus="catalog-episode-100"]'?episode:oldQuery(s);c.root.querySelectorAll=()=>[episode];c.lastEpisodeFocus='catalog-episode-100';
 c.moveDetailPlatforms(a,'right',season,null,action,actor);assert.equal(prefs.focus,'catalog-platform-1');
 c.moveDetailPlatforms(b,'right',season,null,action,actor);assert.equal(prefs.focus,'catalog-platform-1');
 c.moveDetailPlatforms(b,'up',season,null,action,actor);assert.equal(prefs.focus,'catalog-episode-100');
 c.moveDetailPlatforms(b,'down',season,null,action,actor);assert.equal(prefs.focus,'catalog-cast-0');
});
function box(){return {children:[],get firstChild(){return this.children[0];},appendChild(n){if(n.fragment){while(n.firstChild)this.appendChild(n.firstChild);return;}if(n.owner)n.owner.children.splice(n.owner.children.indexOf(n),1);n.owner=this;this.children.push(n);},get innerHTML(){return '';},set innerHTML(v){this.children=[];}};}
test('detail → platform → title → Back twice restores exact DOM, platform state, scroll and focus',()=>{
 const {c,prefs}=harness(),root=box(),film={kind:'movie',tmdbId:157336},view={scroll:300},filmNode={},platformNode={},otherNode={};
 root.appendChild(filmNode);root.scrollTop=500;root.querySelector=()=>null;root.querySelectorAll=()=>[];
 global.document={createDocumentFragment:()=>Object.assign(box(),{fragment:true})};
 Object.assign(c,{root,kind:'movie',detail:film,platformBrowser:null,view,platformFocus:'catalog-platform-1',detailActionFocus:'catalog-online',closeSourceFilter:()=>false,closeSources:()=>false,loadDetailPlatforms(){},renderPlatformBrowser(){root.appendChild(platformNode);},loadPlatformTitles(){},loadDetail(id){this.detail={kind:this.kind,tmdbId:id};root.appendChild(otherNode);}});
 prefs.focus='catalog-platform-1';c.openPlatform({id:9,name:'Prime Video'});const p=c.platformBrowser;p.items=[work(10,'movie')];p.loaded=true;root.scrollTop=700;prefs.focus='platform-work-movie-10';
 c.openPlatformTitle(10);assert.equal(c.detail.tmdbId,10);c.back();assert.equal(c.platformBrowser,p);assert.equal(root.firstChild,platformNode);assert.equal(root.scrollTop,700);assert.equal(prefs.focus,'platform-work-movie-10');
 c.back();assert.equal(c.detail,film);assert.equal(c.platformBrowser,null);assert.equal(root.firstChild,filmNode);assert.equal(root.scrollTop,500);assert.equal(prefs.focus,'catalog-platform-1');assert.equal(view.scroll,300);
});

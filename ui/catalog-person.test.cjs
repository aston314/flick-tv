const test=require('node:test'),assert=require('node:assert/strict');
global.window={setTimeout,requestAnimationFrame:fn=>fn(),FlickFocusModel:require('./focus-model'),FlickSourceModel:require('./source-model')};
require('./catalog.js');require('./catalog-person.js');
const Catalog=window.FlickCatalog;

function harness(){
 const requests=[],focus=[],grid={innerHTML:'',children:[],getAttribute:()=> '6'},prefs={focus:'person-kind-movie'};
 const c=new Catalog({addEventListener(){},querySelector:()=>grid},{escape:String,currentFocus:()=>prefs.focus,focus(id){focus.push(id);prefs.focus=id;return true;},request(path,method,body,done){const r={path,method,body,done,aborted:false,abort(){this.aborted=true;}};requests.push(r);return r;}});
 Object.assign(c,{active:true,generation:1,person:{id:10297,kind:'movie',data:{movieCount:50,tvCount:5},page:0,items:[],hasMore:false},personFooter(){},personTabs(){},scheduleMore(){},appendPersonWorks(items,append){const rows=items.map(item=>({parentNode:grid,getAttribute:()=>`person-work-${item.kind}-${item.tmdbId}`}));grid.children=append?grid.children.concat(rows):rows;}});
 return {c,requests,focus,prefs,grid};
}
const work=(id,kind='movie')=>({tmdbId:id,kind,title:'影片'+id});
test('actor category and biography focus reveal the header without losing long-bio controls or work scroll',()=>{
 const {c,grid}=harness();c.root.clientHeight=720;c.root.getBoundingClientRect=()=>({top:0,height:540});
 for(const id of ['person-kind-movie','person-kind-tv','person-bio-toggle']){
  c.root.scrollTop=300;c.onFocus({getAttribute:()=>id,getBoundingClientRect:()=>({bottom:150})});
  assert.equal(c.root.scrollTop,0,id+' must restore the portrait and name');
 }
 c.root.scrollTop=800;c.onFocus({getAttribute:()=> 'person-bio-toggle',getBoundingClientRect:()=>({bottom:450})});
 assert.equal(c.root.scrollTop,800,'expanded long biography keeps its action visible');
 c.root.scrollTop=300;c.onFocus({getAttribute:()=> 'person-work-movie-1',parentNode:grid});
 assert.equal(c.root.scrollTop,300,'filmography cards keep their own scroll position');
});
test('person filmography loads one page at a time and preserves distinct movie/TV identity',()=>{
 const {c,requests}=harness();c.loadPersonCredits(false);c.loadPersonCredits(false);
 assert.equal(requests.length,1);assert.equal(requests[0].path,'/api/catalog/person/10297/credits?kind=movie&page=1');
 requests[0].done(null,{items:[work(1),work(2)],page:1,total:50,hasMore:true});
 c.loadPersonCredits(true);requests[1].done(null,{items:[work(2),work(3),work(4,'tv')],page:2,total:50,hasMore:false});
 assert.deepEqual(c.person.items.map(w=>w.tmdbId),[1,2,3]);assert.equal(c.person.page,2);
 c.loadPersonCredits(true);assert.equal(requests.length,2);
});
test('switching work category cancels stale movie responses and returns Chinese TV cards',()=>{
 const {c,requests,focus}=harness();c.loadPersonCredits(false);const old=requests[0];
 c.setPersonKind('tv');assert.equal(old.aborted,true);assert.match(requests[1].path,/kind=tv&page=1$/);
 old.done(null,{items:[work(1)],page:1,hasMore:true});assert.deepEqual(c.person.items,[]);
 requests[1].done(null,{items:[work(9,'tv')],page:1,hasMore:false});assert.equal(c.person.items[0].kind,'tv');assert.equal(focus.at(-1),'person-kind-tv');
});
test('failed append retains previous works, blocks automatic retry and retries the missing page',()=>{
 const {c,requests}=harness();c.loadPersonCredits(false);requests[0].done(null,{items:[work(1)],page:1,hasMore:true});
 c.loadPersonCredits(true);requests[1].done(new Error('offline'));
 c.loadPersonCredits(true);assert.equal(requests.length,2);assert.equal(c.person.items.length,1);
 c.loadPersonCredits(true,true);assert.match(requests[2].path,/page=2$/);
 requests[2].done(null,{items:[work(2)],page:2,hasMore:false});assert.deepEqual(c.person.items.map(w=>w.tmdbId),[1,2]);
});
test('empty work categories and leaving a profile never create requests or leak late results',()=>{
 const {c,requests}=harness();c.person.data.tvCount=0;c.setPersonKind('tv');assert.equal(requests.length,0);assert.equal(c.person.loaded,true);
 c.setPersonKind('movie');assert.equal(requests.length,1);const p=c.person;
 c.cancel();c.person=null;requests[0].done(null,{items:[work(3)],page:1,hasMore:false});assert.equal(p.items.length,0);assert.equal(requests[0].aborted,true);
});
test('retrying an actor profile cannot accept the previous profile response',()=>{
 const {c,requests}=harness();c.root={scrollTop:0,innerHTML:'',querySelector:()=>({innerHTML:''})};
 let rendered=0;c.renderPerson=()=>{rendered++;};c.loadPersonCredits=()=>{};
 c.loadPerson();const previous=requests[0];c.loadPerson();assert.equal(previous.aborted,true);
 previous.done(null,{id:10297,name:'Stale profile',movieCount:1});assert.equal(rendered,0);
 requests[1].done(null,{id:10297,name:'Current profile',movieCount:1});assert.equal(rendered,1);assert.equal(c.person.data.name,'Current profile');
});
test('Down at the last filmography row continues into the appended page without stealing later focus',()=>{
 const {c,requests,grid,prefs,focus}=harness();c.loadPersonCredits(false);
 requests[0].done(null,{items:Array.from({length:6},(_,i)=>work(i+1)),page:1,hasMore:true});
 prefs.focus='person-work-movie-1';c.movePerson(grid.children[0],'down');
 requests[1].done(null,{items:[work(7)],page:2,hasMore:false});assert.equal(focus.at(-1),'person-work-movie-7');
});
test('Retry and Load More keep focus while loading and enter the added works only if focus stayed',()=>{
 const {c,requests,prefs,focus}=harness();prefs.focus='person-credits-retry';c.loadPersonCredits(false,true);
 assert.equal(focus.at(-1),'person-kind-movie');requests[0].done(null,{items:[work(1)],page:1,hasMore:true});assert.equal(focus.at(-1),'person-work-movie-1');
 prefs.focus='person-load-more';c.loadPersonCredits(true,true);assert.equal(focus.at(-1),'person-kind-movie');
 requests[1].done(null,{items:[work(2)],page:2,hasMore:true});assert.equal(focus.at(-1),'person-work-movie-2');
 prefs.focus='person-load-more';c.loadPersonCredits(true,true);prefs.focus='person-back';const count=focus.length;
 requests[2].done(new Error('offline'));assert.equal(focus.length,count,'a failed request must not pull focus back from another control');
});

function box(){return {children:[],get firstChild(){return this.children[0];},appendChild(n){if(n.fragment){while(n.firstChild)this.appendChild(n.firstChild);return;}if(n.owner)n.owner.children.splice(n.owner.children.indexOf(n),1);n.owner=this;this.children.push(n);},get innerHTML(){return '';},set innerHTML(v){this.children=[];}};}
test('actor → TV work → actor → movie restores DOM, category, scroll and original list identity',()=>{
 const {c,prefs}=harness(),root=box(),film={kind:'movie',tmdbId:157336},view={scroll:300,focus:'catalog-movie-157336'};
 const filmNode={name:'movie'},personNode={name:'actor'},workNode={name:'tv'};root.appendChild(filmNode);
 root.querySelector=()=>null;root.querySelectorAll=()=>[];root.scrollTop=640;
 global.document={createDocumentFragment:()=>Object.assign(box(),{fragment:true})};
 Object.assign(c,{root,kind:'movie',detail:film,person:null,view,castFocus:'catalog-cast-0',selectedEpisode:{episode:2},closeSourceFilter:()=>false,closeSources:()=>false,loadPerson(){root.appendChild(personNode);},loadDetail(id){this.detail={kind:this.kind,tmdbId:id};root.appendChild(workNode);}});
 prefs.focus='catalog-cast-0';c.openPerson(10297);const p=c.person;p.data={tvCount:2,movieCount:1};p.kind='tv';p.loaded=true;p.items=[work(1396,'tv')];root.scrollTop=420;prefs.focus='person-work-tv-1396';
 c.openPersonWork('tv',1396);assert.equal(c.kind,'tv');assert.equal(c.detail.tmdbId,1396);assert.equal(view.scroll,300);
 c.back();assert.equal(c.person,p);assert.equal(c.person.kind,'tv');assert.equal(root.firstChild,personNode);assert.equal(root.scrollTop,420);assert.equal(prefs.focus,'person-work-tv-1396');
 c.back();assert.equal(c.detail,film);assert.equal(c.kind,'movie');assert.equal(c.view,view);assert.equal(root.firstChild,filmNode);assert.equal(root.scrollTop,640);assert.equal(prefs.focus,'catalog-cast-0');assert.equal(c.frames.length,0);
});

test('nested work back button names the actor page it will return to',()=>{
 const {c}=harness();c.kind='movie';c.frames=[{person:{id:10297}}];c.detail={id:157336};
 c.root={innerHTML:'',scrollTop:0,querySelector:()=>({})};c.loadDetail(157336);
 assert.match(c.root.innerHTML,/返回演员/);assert.doesNotMatch(c.root.innerHTML,/返回片库/);
});

test('Android actor profile loading and Up boundaries never focus the hidden return button',()=>{
 const {c,focus}=harness();let loadingFocused=false;
 const region={setAttribute(){},focus(){loadingFocused=true;}};
 c.root={innerHTML:'',scrollTop:0,querySelector:s=>s==='.catalog-detail-state'?region:s==='[data-focus="person-back"]'?{}:null};
 window.FlickTVApp={getPlatform:()=> 'android'};
 c.loadPerson();assert.equal(loadingFocused,true);assert.deepEqual(focus,[]);assert.match(c.root.innerHTML,/catalog-detail-toolbar" hidden/);
 for(const id of ['person-retry','person-bio-toggle','person-kind-movie'])c.movePerson({getAttribute:()=>id},'up');
 assert.deepEqual(focus,[]);
 window.FlickTVApp={getPlatform:()=> 'desktop'};c.loadPerson();assert.equal(focus.at(-1),'person-back');assert.doesNotMatch(c.root.innerHTML,/catalog-detail-toolbar" hidden/);
 delete window.FlickTVApp;
});

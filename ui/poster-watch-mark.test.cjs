const test=require('node:test'),assert=require('node:assert/strict'),M=require('./poster-watch-mark');
const title=(kind,id)=>({kind,tmdbId:id,id:'tmdb-'+kind+'-'+id});
test('only authoritative watched titles or effective resume history prove playback',()=>{
 const watched=[title('movie',41),title('tv',42)];
 const history=[
  {...title('movie',41),position:0,started:false},
  {...title('movie',241),started:true},
  {...title('movie',242),position:2},
  {...title('movie',243),completed:true},
  {...title('movie',244),position:0,started:false,saved:true},
  {...title('movie',245),browsed:true},
  {...title('movie',246),downloaded:true},
  {subtitleContext:{kind:'tv',tmdbId:41},position:20},
  {id:'torrent:1',position:20}
 ];
 const set=M.index(watched,history);
 assert.deepEqual(Object.keys(set).sort(),['tmdb-movie-241','tmdb-movie-242','tmdb-movie-243','tmdb-movie-41','tmdb-tv-41','tmdb-tv-42']);
 assert.ok(!set['tmdb-movie-244']&&!set['tmdb-movie-245']&&!set['tmdb-movie-246']);
 assert.equal(M.key({id:'bad',kind:'person',tmdbId:41}),'');
 assert.ok(M.same(set,M.index(watched,history.reverse())));
 assert.ok(!M.same(set,M.index([],history)));
});
test('markup is a non-interactive centered SVG decoration, hidden if never played',()=>{
 assert.match(M.markup('tmdb-movie-41',true),/class="poster-watch-mark"[^>]*aria-hidden="true"><svg[^>]*focusable="false"/);
 assert.match(M.markup('tmdb-movie-41',false),/aria-hidden="true" hidden><\/span>/);
 assert.doesNotMatch(M.markup('tmdb-movie-41',true),/button|tabindex|data-focus|onclick/i);
 assert.equal(M.markup('bad key',true),'');
});
test('in-place update changes only changed markers, not cards or focus',()=>{
 const writes=[];
 const node={getAttribute(){return 'tmdb-movie-41';}};
 let hidden=true,html='';
 Object.defineProperties(node,{hidden:{get(){return hidden},set(v){hidden=v;writes.push('hidden')}},innerHTML:{get(){return html},set(v){html=v;writes.push('html')}}});
 const root={querySelectorAll(){return [node]}};
 M.paint(root,{});assert.deepEqual(writes,[]);
 M.paint(root,{'tmdb-movie-41':true});assert.deepEqual(writes,['hidden','html']);assert.match(html,/<svg/);
 M.paint(root,{'tmdb-movie-41':true});assert.equal(writes.length,2);
 M.paint(root,{});assert.equal(html,'');assert.equal(hidden,true);
});

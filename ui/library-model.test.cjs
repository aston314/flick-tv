const test=require('node:test'),assert=require('node:assert/strict'),M=require('./library-model');
test('all media groups resources by kind and TMDB ID and retains every underlying member for deletion',()=>{
 const first={id:'a:0',updatedAt:1,subtitleContext:{kind:'tv',tmdbId:42,displayTitle:'旧名',season:1,episode:1}};
 const second={id:'b:0',updatedAt:2,subtitleContext:{kind:'tv',tmdbId:42,displayTitle:'旧名',season:1,episode:2}};
 const movie={id:'c:0',subtitleContext:{kind:'movie',tmdbId:42,displayTitle:'同名电影'}};
 const manual={id:'manual:0',title:'本地视频'};
 const items=M.all([first,second,movie,manual],[{id:'tmdb-tv-42',title:'中文剧名',year:'2026',posterUrl:'poster',backdropThumbnailUrl:'landscape'}]);
 const tv=items.find(i=>i.kind==='tv');
 assert.equal(items.length,3);assert.equal(items[0].title,'中文剧名');assert.equal(tv.backdropThumbnailUrl,'landscape');assert.equal(tv.latest.id,'b:0');assert.deepEqual(tv.memberIds,['a:0','b:0']);
 assert.ok(items.some(i=>i.kind==='movie'));assert.ok(items.includes(manual));assert.deepEqual(M.mediaIDs(items).sort(),['a:0','b:0','c:0','manual:0']);assert.equal(first.title,undefined);
});
test('legacy online context still opens the right title and return order stays stable as visits arrive',()=>{
 assert.equal(M.identity({id:'online-tv-42-s1-e2',subtitleContext:{tmdbId:42}}).kind,'tv');
 assert.equal(M.identity({subtitleContext:{kind:'person',tmdbId:42}}),null);
 assert.deepEqual(M.order([{id:'b'},{id:'c'},{id:'a'}],['a','b']).map(i=>i.id),['a','b','c']);
});
test('detail entry mode follows the latest playback source for the same movie or series',()=>{
 const online={id:'online-tv-42-s1-e2',updatedAt:20,subtitleContext:{kind:'tv',tmdbId:42},playbackSource:{type:'online'}};
 const torrent={id:'seed:0',updatedAt:30,subtitleContext:{kind:'tv',tmdbId:42,season:1,episode:3},playbackSource:{type:'torrent'}};
 const unrelated={id:'online-tv-43-s1-e1',updatedAt:100,subtitleContext:{kind:'tv',tmdbId:43},playbackSource:{type:'online'}};
 assert.equal(M.playbackMode({kind:'tv',tmdbId:42},[online,torrent,unrelated]),'torrent');
 assert.equal(M.playbackMode({kind:'tv',tmdbId:42},[online,unrelated]),'online');
 assert.equal(M.playbackMode({kind:'tv',tmdbId:43,latest:online},[torrent]),'online','grouped library rows prefer their own latest member');
 assert.equal(M.playbackMode({kind:'tv',tmdbId:99},[]),'');
});

test('recent episode badge selects the latest retained actually watched title, not an unplayed file',()=>{
 const record=(id,updatedAt,season,episode,position)=>({id,updatedAt,position,subtitleContext:{kind:'tv',tmdbId:42,season,episode}});
 const first=record('a',10,1,1,45), latest=record('b',20,2,4,70), unplayed=record('c',50,3,1,0);
 assert.equal(M.latestByTitle([unplayed,first,latest])['tmdb-tv-42'],latest);
 assert.equal(M.latestByTitle([unplayed])['tmdb-tv-42'],undefined);
});

test('media type filters classify trusted metadata, legacy episodes, and unknown locals without filename guesses',()=>{
 const movie={id:'a',subtitleContext:{kind:'movie',tmdbId:1}};
 const tv={id:'b',kind:'tv',tmdbId:2};
 const legacy={id:'online-tv-9-s1-e1'};
 const localEpisode={id:'c',series:'Sample',season:1,episode:4};
 const local={id:'d',title:'S01E02.mkv'};
 const rows=[movie,tv,legacy,localEpisode,local];
 assert.deepEqual(M.filterType(rows,'all'),rows);
 assert.deepEqual(M.filterType(rows,'movie'),[movie]);
 assert.deepEqual(M.filterType(rows,'tv'),[tv,legacy,localEpisode]);
 assert.deepEqual(M.filterType(rows,'other'),[local]);
 assert.equal(M.mediaKind({subtitleContext:{kind:'tv'},kind:'movie'}),'tv');
});

test('home continue row picks newest actual viewing per exact title, type separated, hides completed and unplayed',()=>{
 const rec=(id,kind,tmdbId,position,updatedAt,completed=false,episode=1)=>({id,position,duration:100,updatedAt,completed,subtitleContext:{kind,tmdbId,season:1,episode}});
 const old=rec('old','tv',1,20,10),newest=rec('new','tv',1,50,30,false,3),other=rec('other','tv',2,10,20),movie=rec('movie','movie',1,25,90),finished=rec('complete','tv',3,100,80,true),stale=rec('stale','tv',3,10,60),download=rec('download','tv',1,0,100);
 const rows=[old,newest,other,movie,finished,stale,download,{id:'unknown',position:40,updatedAt:999}];
 assert.deepEqual(M.continueWatching(rows,'tv').map(x=>x.id),['new','other']);
 assert.deepEqual(M.continueWatching(rows,'movie').map(x=>x.id),['movie']);
 assert.deepEqual(M.continueWatching([finished,download],'tv'),[]);
});

test('home title removal includes earlier watched episodes, never other media types or unplayed files',()=>{
 const r=(id,kind,tid,position,completed=false,started=false)=>({id,position,completed,started,subtitleContext:{kind,tmdbId:tid}});
 const rows=[r('old','tv',42,100,true),r('new','tv',42,30),r('download','tv',42,0),r('started','tv',42,0,false,true),r('movie','movie',42,20),r('other','tv',43,20),{id:'local',position:50}];
 assert.deepEqual(M.titleHistoryIDs(rows,'tmdb-tv-42'),['old','new','started']);
 assert.deepEqual(M.titleHistoryIDs(rows,'tmdb-movie-42'),['movie']);
 assert.deepEqual(M.titleHistoryIDs(rows,'tmdb-tv-999'),[]);
});

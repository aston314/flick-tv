const test=require('node:test'),assert=require('node:assert/strict');
const Art=require('./library-artwork.js');
function item(id,season,episode,kind='tv'){return {subtitleContext:{tmdbId:id,season,episode,kind}};}
function row(key){return {key};}
function result(id,season,episodes){return {tmdbId:id,season,kind:'tv',episodes:episodes.map(([number,url])=>({episode_number:number,stillUrl:url}))};}
const img=n=>'https://image.tmdb.org/t/p/w300/'+n+'.jpg';
test('exact identity only; missing season, non-TV, or inferred filename never fetches art',()=>{
 assert.equal(Art.key(item(42,1,206)),'42:1:206');
 assert.equal(Art.key(item(42,0,3)),'42:0:3');
 assert.equal(Art.key(item(42,undefined,3)),'');assert.equal(Art.key(item(42,1,0)),'');
 assert.equal(Art.key(item(42,1,3,'movie')),'');assert.equal(Art.key({title:'S02E03',season:2,episode:3}), '');
});
test('visible seasons coalesce, limit concurrent metadata, reject wrong identity, reuse missing and cached results',()=>{
 const calls=[],painted=[],rescan=[];
 const loader=new Art.Loader({request(path,done){calls.push({path,done});},paint(r,url){painted.push([r.key,url]);},rescan(){rescan.push(1);},now:()=>0});
 let rows=[row('77:1:2'),row('77:1:3'),row('77:2:7'),row('88:9:1')];
 loader.scan(rows);loader.scan(rows);assert.deepEqual(calls.map(x=>x.path),['/api/catalog/tv/77/season/1','/api/catalog/tv/77/season/2']);
 calls[0].done(null,result(77,1,[[2,img(2)],[3,img(3)],[4,'https://wrong.example/still.jpg']]));
 loader.scan(rows);assert.deepEqual(painted,[['77:1:2',img(2)],['77:1:3',img(3)]]);
 assert.equal(calls[2].path,'/api/catalog/tv/88/season/9');
 calls[1].done(null,result(77,3,[[7,img(7)]]));calls[2].done(null,result(88,9,[]));
 loader.scan([row('77:2:7'),row('88:9:1'),row('77:1:4')]);assert.equal(calls.length,3);assert.equal(painted.length,2);assert.equal(rescan.length,3);
});
test('metadata cache bounds and error cooldown; only currently visible target joins after completion',()=>{
 let now=0,calls=[];
 const loader=new Art.Loader({limit:1,seasons:2,stills:3,request(path,done){calls.push({path,done});},paint(){},rescan(){},now:()=>now});
 loader.scan([row('1:1:1'),row('2:1:1')]);calls[0].done(null,result(1,1,[[1,img(1)],[2,img(2)]]));
 loader.scan([row('3:1:1')]);assert.match(calls[1].path,/\/3\//);calls[1].done(null,result(3,1,[[1,img(3)],[2,img(4)]]));assert.equal(loader.total,2);assert.equal(loader.cache['1:1'],undefined);
 loader.scan([row('4:1:1')]);calls[2].done({retryAfter:120},null);loader.scan([row('4:1:1')]);assert.equal(calls.length,3);
 now=120001;loader.scan([row('4:1:1')]);assert.equal(calls.length,4);
});
function mockNode(fallback){
 const attrs={}, classes=new Set(fallback?['has-poster']:[]),img={onload:null,onerror:null,complete:false,naturalWidth:0,src:fallback,getAttribute(){return this.src;},setAttribute(k,v){this.src=v;}};
 const node={firstChild:null,querySelector:()=>fallback?img:null,classList:{add:x=>classes.add(x),remove:x=>classes.delete(x)},setAttribute:(k,v)=>attrs[k]=v,insertBefore(i){i.parentNode=node;node.firstChild=i;},removeChild(i){i.parentNode=null;node.firstChild=null;}};
 return {node,img,attrs,classes};
}
test('image loading is bounded and failure restores original art without replacing card identity',()=>{
 const a=mockNode('/old.jpg'),b=mockNode('/second.jpg'),c=mockNode('/third.jpg');let scans=0;
 const painter=new Art.Painter({limit:1,createImage(){throw Error('unexpected new image');},now:()=>0,setTimer:()=>1,clearTimer(){},rescan(){scans++;}});
 painter.paint(a,img(1));painter.paint(b,img(2));assert.equal(a.img.src,img(1));assert.equal(b.img.src,'/second.jpg');assert.equal(painter.active,1);
 a.img.onerror();assert.equal(a.img.src,'/old.jpg');assert.equal(painter.active,0);assert.equal(a.attrs['data-episode-art-loaded'],undefined);
 painter.paint(c,img(1));assert.equal(c.img.src,'/third.jpg','same failed still is not retried on re-render');
 painter.paint(b,img(2));b.img.onload();assert.equal(b.attrs['data-episode-art-loaded'],'true');assert.equal(b.img.src,img(2));assert.equal(scans,2);
});
test('viewport intersection excludes cards below current scroll or clipped sideways',()=>{
 const root={getBoundingClientRect:()=>({top:0,left:0,right:100,bottom:100})};
 const node=(rect)=>({getBoundingClientRect:()=>rect});
 assert.equal(Art.visibleIn(root,node({top:90,bottom:150,left:10,right:50,width:40,height:60})),true);
 assert.equal(Art.visibleIn(root,node({top:100,bottom:150,left:10,right:50,width:40,height:50})),false);
 assert.equal(Art.visibleIn(root,node({top:0,bottom:50,left:110,right:150,width:40,height:50})),false);
});

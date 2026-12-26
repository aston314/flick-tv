const test=require('node:test'),assert=require('node:assert/strict'),{spawnSync}=require('node:child_process'),path=require('node:path');
global.window={};require('./catalog.js');const Catalog=window.FlickCatalog;

test('calendar context uses device dates even without Intl support',()=>{
 for(const [zone,instant,expected,legacy] of [
  ['Asia/Shanghai','2026-12-06T16:15:00Z','2026-12-07',false],
  ['America/Los_Angeles','2026-12-07T02:15:00Z','2026-12-06',false],
  ['Asia/Shanghai','2026-12-06T16:15:00Z','2026-12-07',true]
 ]){
  const script=`global.window={};${legacy?'global.Intl=undefined;':''}require('./ui/catalog.js');process.stdout.write(JSON.stringify(window.FlickCatalog.calendarContext(new Date('${instant}'))));`;
  const child=spawnSync(process.execPath,['-e',script],{cwd:path.resolve(__dirname,'..'),env:{...process.env,TZ:zone},encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);const got=JSON.parse(child.stdout);assert.equal(got.date,expected);if(legacy)assert.equal(got.timezone,'');
 }
});
test('all twenty Today shelves have adjacent Week-to-date shelves within lazy batches',()=>{
 const sections=[],batches=[];
 const c=Object.assign(Object.create(Catalog.prototype),{tvHome:{rows:{},nextIndex:0,loading:false},appendTVHomeRow(section){sections.push(section);},fetchTVHomeRow(section,done){this.tvHome.rows[section[0]].loaded=true;done();},scheduleMore(){},options:{currentFocus:()=>''}});
 for(let i=0;i<20;i++){const count=sections.length;c.loadTVHomeBatch();batches.push(sections.length-count);}
 const daily=sections.filter(s=>s[0].endsWith('_today'));assert.equal(daily.length,20);assert.equal(sections.length,61);
 assert.ok(batches.every(count=>count<=6));
 for(const row of daily){const index=sections.indexOf(row);assert.equal(sections[index+1][0],row[0].replace(/_today$/,'_week'));assert.match(sections[index+1][1],/本周播放$/);}
});
test('weekly More pagination retains the feed calendar across a new Monday',()=>{
 const old={date:'2026-12-10',timezone:'Asia/Shanghai'};
 const c=Object.assign(Object.create(Catalog.prototype),{kind:'tv',view:{mode:'feed'},tvHome:{calendar:old,homeScroll:0,rows:{},nextIndex:6},root:{scrollTop:0},options:{currentFocus:()=> 'tv-home-more-zh_week'},cancel(){},renderList(){},load(){},calendarContext:()=>({date:'2026-12-14',timezone:'Asia/Shanghai'})});
 c.openTVHomeSection('zh_week');
 for(const page of [1,2]){const q=new URL(c.listPath(page),'http://localhost').searchParams;assert.equal(q.get('date'),'2026-12-10');assert.equal(q.get('page'),String(page));assert.equal(q.get('section'),'zh_week');}
});
test('re-entering a new local day cancels stale rows and rejects late callbacks',()=>{
 let completed=0;
 const requests=[],painted=[],c=Object.assign(Object.create(Catalog.prototype),{active:true,kind:'tv',view:{mode:'feed'},tvHome:{calendar:{date:'2026-12-10',timezone:'Asia/Shanghai'},rows:{},generation:0,nextIndex:6,homeScroll:300},paintTVHomeRow(section,row){painted.push(row.items);},calendarContext:()=>({date:'2026-12-14',timezone:'Asia/Shanghai'}),options:{request(path,method,body,done){const r={path,done,abort(){this.aborted=true;done(new Error('aborted'));}};requests.push(r);return r;}}});
 c.fetchTVHomeRow(['zh_week','本周播放'],()=>completed++);assert.match(requests[0].path,/date=2026-12-10/);
 c.syncTVHomeCalendar();assert.equal(requests[0].aborted,true);assert.equal(c.tvHome.nextIndex,0);assert.equal(c.view.focus,'catalog-provider-home');
 requests[0].done(null,{items:[{tmdbId:99}]});assert.deepEqual(c.tvHome.rows,{});assert.equal(painted.length,1);assert.equal(completed,0);
 c.fetchTVHomeRow(['zh_week','本周播放']);assert.match(requests[1].path,/date=2026-12-14/);
});
test('platform Week filter pagination keeps its date until a new first page is requested',()=>{
 const c=Object.assign(Object.create(Catalog.prototype),{kind:'tv',view:{mode:'filtered',provider:'iqiyi',category:'week',query:''},calendarContext:()=>({date:'2026-12-10',timezone:'Asia/Shanghai'})});
 const first=new URL(c.listPath(1),'http://localhost').searchParams;assert.equal(first.get('provider'),'iqiyi');assert.equal(first.get('category'),'week');
 c.calendarContext=()=>({date:'2026-12-14',timezone:'Asia/Shanghai'});
 assert.equal(new URL(c.listPath(2),'http://localhost').searchParams.get('date'),'2026-12-10');
 c.view.calendar=null;assert.equal(new URL(c.listPath(1),'http://localhost').searchParams.get('date'),'2026-12-14');
});
test('a detail page does not dispatch additional home batches in the background',()=>{
 const original=window.requestAnimationFrame;window.requestAnimationFrame=fn=>fn();let loads=0;
 try{
  const c=Object.assign(Object.create(Catalog.prototype),{active:true,kind:'tv',detail:{tmdbId:42},view:{mode:'feed'},root:{scrollHeight:500,scrollTop:0,clientHeight:500,querySelector:()=>null},loadTVHomeBatch(){loads++;}});
  c.scheduleMore();assert.equal(loads,0);c.detail=null;c.scheduleMore();assert.equal(loads,1);
 }finally{window.requestAnimationFrame=original;}
});

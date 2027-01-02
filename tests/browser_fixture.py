import json, time, re, threading, urllib.parse
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
ROOT=Path(__file__).resolve().parents[1]
A='a'*40;B='b'*40
started=False
history={}
control={'update':0,'updateDownload':'','notified':0,'blockUpdate':False,'blockUpdatePoll':False,'releaseProviders':False,'releaseDownload':False,'historyFail':False,'attempt':0,'clockOffset':0,'desktop':False,'libraryBadges':False,'blockBackdrop':False,'blockDetail':False,'blockLibrary':False,'blockMovies':False,'blockTVHome':False,'prepare':False,'prepareFailed':False,'mediaInfoFail':False,'mediaInfoFailOnce':0,'cachedSubtitles':False,'cachedPreview':'Synthetic preview'}
def wait_control(name, desired=True):
 # Deterministic asynchronous barriers; a failing test still lets handler exit.
 deadline=time.monotonic()+20
 while time.monotonic()<deadline:
  with lock:
   if control[name]==desired: return True
  time.sleep(.025)
 return False
def update_status():
 platform='macos-arm64' if control['desktop'] else 'android'; name='Flick-v0.1.99-macos-arm64.zip' if control['desktop'] else 'flick-tv-0.1.99-android-arm64-armv7.apk'
 return {'supported':True,'platform':platform,'currentVersion':'synthetic','currentCode':57,'attempt':control['attempt'],'notified':control['notified'],'known':({'versionCode':control['update'],'versionName':'fixture-'+str(control['update']),'releaseUrl':'http://127.0.0.1/release','asset':{'file_name':name,'sha256':'a'*64,'size':100,'download_url':'https://github.com/aston314/flick-tv/releases/download/v0.1.99/'+name}} if control['update'] else None),'download':{'active':control['updateDownload']=='downloading','state':control['updateDownload'],'versionCode':control['update'],'downloaded':30,'size':100,'name':name}}
lock=threading.Lock()
metrics={'catalogLanguages':{},'backdropSmall':0,'backdropLarge':0,'backdropPreview':0,'seasonCalls':{},'downloads':0,'transferCalls':0,'transferConcurrent':0,'transferPeak':0,'resolveCalls':0,'mediaInfoCalls':0,'sourceCalls':0,'startCalls':0,'historyCalls':0,'updateChecks':0,'updateDownloads':0,'updatePollHeld':0,'updatePollReleased':0,'updateCancels':0,'updateSeen':0,'history':{},'starts':[]}
prefs={'uiLanguage':'zh-CN','tmdbConnection':'auto','updateProxy':'https://gh-proxy.com/','sidebarMode':'icons','downloadClient':'aria2','defaultRegionalProvider':'ffzy','defaultOnlineProvider':'vidrock','episodePlaybackMode':'torrent','episodeListMode':'cards','smartAutoSkip':False,'resume':True,'subtitleDelay':0,'subtitleSize':28,'subtitleLanguages':'en','subtitleTranslationMode':'bilingual','subtitleTranslationTarget':'zh'}
def title(kind):
 return {'kind':kind,'tmdbId':42 if kind=='tv' else 41,'title':'测试剧集' if kind=='tv' else '测试电影','originalTitle':'Synthetic Sample','year':2025,'score':8.0,'overview':'合成测试样本，不含真实媒体。','seasons':[{'season_number':2,'name':'第二季'}] if kind=='tv' else [],'runtime':45,'genres':['测试'],'countries':['测试']}
def prepare_status(request_id):
 return {'requestId':request_id,'phase':'failed' if control['prepareFailed'] else 'preparing','progress':22,'bufferedBytes':256*1024,'targetBytes':48*1024*1024,'downloadBytesPerSecond':482*1024,'peers':8,'error':'合成错误：资源暂不可用，请尝试重新准备。' if control['prepareFailed'] else ''}
def badge_library():
 rows=[]
 for n,season,ep,kind,tid,updated in [(1,1,2,'tv',77,20),(2,2,7,'tv',77,30),(3,0,0,'movie',78,10),(4,0,0,'tv',88,15)]:
  name={77:'星光旅程',78:'测试电影',88:'季集未知剧集'}[tid]
  rows.append({'id':'fixture-'+str(n),'title':name,'position':300,'duration':900,'progress':1/3,'started':True,'updatedAt':updated,'posterUrl':'/fixture-poster/%d.svg'%tid,'subtitleContext':{'kind':kind,'tmdbId':tid,'title':name,'displayTitle':name,'season':season,'episode':ep,'episodeName':'片刻星光' if n==1 else '', 'year':2025,'score':8,'posterUrl':'/fixture-poster/%d.svg'%tid,'backdropThumbnailUrl':'/fixture-poster/%d.svg'%tid},'playbackSource':{'type':'online','provider':'Fixture','line':'测试'}})
 rows.append({'id':'fixture-local','title':'未分类本地视频','position':90,'duration':180,'progress':.5,'started':True,'updatedAt':5,'posterUrl':'/fixture-poster/93.svg'})
 return rows
def badge_watched():
 return [{'id':'tmdb-%s-%d'%(kind,tid),'kind':kind,'tmdbId':tid,'title':name,'posterUrl':'/fixture-poster/%d.svg'%tid,'backdropThumbnailUrl':'/fixture-poster/%d.svg'%tid,'score':8,'year':2025} for kind,tid,name in [('tv',77,'星光旅程'),('movie',78,'测试电影'),('tv',88,'季集未知剧集')]]
def items(kind,provider):
 if kind=='tv':
  if provider=='eztv':
   return [{'hash':A,'magnet':'magnet:?xt=urn:btih:'+A,'title':'Synthetic Sample S02 1080p 季合集','filename':'Synthetic Sample S02 1080p','quality':'1080p','codec':'HEVC','release':'WEB-DL','size':'2 GB','provider':'EZTV','season':2,'pack':True,'seeders':16,'peers':3}]
  return [{'hash':format(i+100,'040x'),'magnet':'magnet:?xt=urn:btih:'+format(i+100,'040x'),'title':'Synthetic Sample S02E%02d 720p'%n,'quality':'720p','codec':'H264','release':'WEB-DL','size':'900 MB','provider':'API Bay','season':2,'episode':n,'seeders':3,'peers':1} for i,n in enumerate(range(1,21))]
 if provider=='yts':
  return [{'hash':B,'magnet':'magnet:?xt=urn:btih:'+B,'title':'Synthetic Sample 1080p','quality':'1080p','codec':'HEVC','release':'WEB-DL','size':'2 GB','provider':'YTS','seeders':12,'peers':3}]
 return [{'hash':B if i==0 else format(i+200,'040x'),'magnet':'magnet:?xt=urn:btih:'+(B if i==0 else format(i+200,'040x')),'title':'Synthetic Sample version %s 720p'%i,'quality':'720p','codec':'H264','release':'WEB-DL','size':'1 GB','provider':'API Bay','seeders':1,'peers':3} for i in range(15)]
class Handler(SimpleHTTPRequestHandler):
 def __init__(self,*args,**kw): super().__init__(*args,directory=str(ROOT),**kw)
 def log_message(self,*args):
  if self.path.startswith(("/api/","/fixture-control")):super().log_message(*args)
 def send_json(self,obj,status=200):
  if self.path.startswith('/api/catalog/') and self.headers.get('X-Flick-Language') in ('en-US','zh-TW'):
   locale=self.headers.get('X-Flick-Language')
   def localize(row):
    if isinstance(row,list):return [localize(x) for x in row]
    if not isinstance(row,dict):return row
    result={k:localize(v) for k,v in row.items()}
    if 'tmdbId' in result and 'title' in result and 'kind' in result:
     label=('Sample Movie ' if result['kind']=='movie' else 'Sample TV Show ') if locale=='en-US' else ('測試電影 ' if result['kind']=='movie' else '測試劇集 ')
     result['title']=label+str(result['tmdbId'])
    if 'overview' in result:result['overview']='Synthetic fixture. No real media.' if locale=='en-US' else '合成測試樣本，不含真實媒體。'
    return result
   obj=localize(obj)
  body=json.dumps(obj,ensure_ascii=False).encode()
  try:
   self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
  except (BrokenPipeError,ConnectionResetError): pass
 def do_GET(self):
  path=urllib.parse.urlsplit(self.path)
  p=path.path;q=urllib.parse.parse_qs(path.query)
  if p=='/': self.path='/ui/index.html';return super().do_GET()
  if p.startswith('/ui/'): return super().do_GET()
  if re.fullmatch(r'/fixture-poster/\d+\.svg',p):
   num=int(p.split('/')[-1].split('.')[0]);hue=num*37%360
   data=('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="360"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="hsl(%d,45%%,40%%)"/><stop offset="1" stop-color="hsl(%d,65%%,12%%)"/></linearGradient></defs><rect width="240" height="360" fill="url(#g)"/><circle cx="120" cy="140" r="62" stroke="#fff" stroke-opacity=".25" stroke-width="1" fill="none"/><path d="M120 85L164 162 120 200 76 162Z" fill="#fff" fill-opacity=".22"/><text x="120" y="284" text-anchor="middle" fill="#fff" font-size="24" font-family="sans-serif">SAMPLE %02d</text></svg>'%(hue,(hue+65)%360,num%100)).encode()
   self.send_response(200);self.send_header('Content-Type','image/svg+xml');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data);return
  if p in ('/fixture-backdrop.svg','/fixture-backdrop-small.svg','/fixture-backdrop-preview.svg'):
   small=p.endswith('-small.svg');preview=p.endswith('-preview.svg')
   with lock: metrics['backdropPreview' if preview else 'backdropSmall' if small else 'backdropLarge']+=1
   if not preview and not wait_control('blockBackdrop',False):return self.send_error(503)

   data=b'<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720"><defs><linearGradient id="sky" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#244262"/><stop offset=".58" stop-color="#dba56f"/><stop offset="1" stop-color="#704031"/></linearGradient></defs><rect width="1280" height="720" fill="url(#sky)"/><circle cx="1010" cy="178" r="100" fill="#ffd9a2" opacity=".88"/><path d="M0 590L275 350 515 540 806 273 1280 570V720H0Z" fill="#29384f"/><path d="M0 625L390 490 730 655 1010 470 1280 595V720H0Z" fill="#4c3544"/></svg>'
   if small:data=data.replace(b'width="1280" height="720"',b'width="780" height="439"',1)
   if preview:data=data.replace(b'width="1280" height="720"',b'width="200" height="113"',1)
   self.send_response(200);self.send_header('Content-Type','image/svg+xml');self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data);return
  if p=='/metrics':
   with lock: return self.send_json(dict(metrics))
  if p.startswith('/api/catalog/') and p != '/api/catalog/connection':
   language=self.headers.get('X-Flick-Language','')
   with lock: metrics['catalogLanguages'][language]=metrics['catalogLanguages'].get(language,0)+1
  if p=='/api/catalog/connection':return self.send_json({'mode':prefs.get('tmdbConnection','auto'),'api':{'active':'proxy' if prefs.get('tmdbConnection')=='proxy' else 'direct','state':'ok','fallback':False},'image':{'active':'direct','state':'ok','fallback':prefs.get('tmdbConnection')=='proxy'}})
  if p=='/api/settings':return self.send_json({'preferences':prefs,'onlineProviders':[{'id':id,'name':name,'group':group} for group,rows in [('regional',[('ffzy','非凡'),('maoyan','佚名'),('yzzy','优质'),('lzi','量子'),('rycj','如意')]),('online',[('vidrock','Vidrock'),('hexa','Hexa'),('cinejoy','Cinejoy')])] for id,name in rows],'downloaderProfiles':{'aria2':{}},'fixture':True})
  if p=='/api/player/online/providers':
   return self.send_json({'providers':[{'id':'vidrock','name':'Fixture','group':'online'}],'selectedProvider':'vidrock','defaultProvider':'vidrock'})
  if p=='/api/capabilities':return self.send_json({'fixture':True,'torrentSidecar':control['prepare']})
  if re.fullmatch(r'/api/torrent/[a-f0-9]+/prepare',p):
   return self.send_json(prepare_status(q.get('request_id',[''])[0]))
  if p=='/api/updates':
   with lock:
    snapshot=update_status()
    held=control['blockUpdatePoll'] and snapshot['download']['active']
    if held:metrics['updatePollHeld']+=1
   if held:
    if not wait_control('blockUpdatePoll',False):return self.send_json({'error':'Update poll barrier timeout'},503)
    with lock:metrics['updatePollReleased']+=1
   return self.send_json(snapshot)
  if p=='/api/transfers':
   with lock:
    metrics['transferCalls']+=1;metrics['transferConcurrent']+=1;metrics['transferPeak']=max(metrics['transferPeak'],metrics['transferConcurrent'])
   time.sleep(4.1)
   with lock: metrics['transferConcurrent']-=1
   return self.send_json({'items':[]})
  if p=='/api/library/watched' and control['libraryBadges']:return self.send_json({'items':badge_watched()})
  if p=='/api/library' and not wait_control('blockLibrary',False):return self.send_json({'error':'Library barrier timeout'},503)
  if p=='/api/library':return self.send_json({'items':(badge_library() if control['libraryBadges'] else [])+([dict({'id':A+':'+str(i),'torrentId':A,'index':i,'title':'Synthetic.Sample.S02E%02d.mp4'%(i+1),'position':900 if i==6 else 0,'duration':1000},**history.get(A+':'+str(i),{})) for i in range(10)] if started else [])})
  if p=='/api/catalog/source-providers':
   return self.send_json({'providers':[{'id':'eztv','name':'EZTV'},{'id':'apibay','name':'API Bay'}] if q.get('kind')==['tv'] else [{'id':'yts','name':'YTS'},{'id':'apibay','name':'API Bay'}]})
  if p in ('/api/catalog/tv','/api/catalog/movie'):
   k=p.split('/')[-1]
   if k=='movie' and not wait_control('blockMovies',False):return self.send_json({'error':'Movie barrier timeout'},503)
   if k=='tv' and q.get('section') and not wait_control('blockTVHome',False):return self.send_json({'error':'TV barrier timeout'},503)
   short=title(k)
   long=dict(short,tmdbId=short['tmdbId']+100,title='一场穿越漫长时光的星海之旅：梦境与未来的奇妙重逢以及遥远星球的故事')
   rows=[short,long]
   # Real overflow and multirow grids in TV tests, not a two-card mock.
   if control['desktop'] or k=='movie' or q.get('section')==['trending_week']:
    rows+= [dict(short,tmdbId=short['tmdbId']+200+i,title=('星海纪行' if k=='movie' else '时间之旅')+' · 测试作品 '+str(i+1)) for i in range(18)]
    rows=[dict(r,posterUrl='/fixture-poster/%d.svg'%r['tmdbId']) for r in rows]
   if k=='movie':rows[0]=dict(rows[0],backdropPreviewUrl='/fixture-backdrop-preview.svg')
   has_next=k=='tv' and q.get('section')==['trending_week'] and q.get('page',['1'])==['1']
   if k=='tv' and q.get('section')==['trending_week'] and q.get('page',['1'])!=['1']:
    return self.send_json({'items':[dict(short,tmdbId=999,title='下一页合成剧集')],'page':2,'total':21,'hasMore':False,'fixture':True})
   return self.send_json({'items':rows,'page':1,'total':len(rows)+(1 if has_next else 0),'hasMore':has_next,'fixture':True})
  if re.fullmatch(r'/api/catalog/(tv|movie)/\d+',p):
   if not wait_control('blockDetail',False):return self.send_json({'error':'Detail barrier timeout'},503)
   row=title(p.split('/')[3])
   row.update(backdropUrl='/fixture-backdrop.svg',backdropThumbnailUrl='/fixture-backdrop-small.svg',backdropPreviewUrl='/fixture-backdrop-preview.svg',posterUrl='/fixture-poster/%d.svg'%row['tmdbId'])
   if row['kind']=='movie':row['overview']='这是一份合成内容，用于验证长简介在较窄文字栏中的换行、展开和收起。'*7
   if control['desktop'] or row['kind']=='movie':row.update(cast=[{'id':91,'name':'测试演员','character':'角色'}])
   return self.send_json(row)
  if re.fullmatch(r'/api/catalog/person/\d+/credits',p):
   return self.send_json({'items':[dict(title('movie'),tmdbId=300+i,title='参演作品 '+str(i+1),posterUrl='/fixture-poster/%d.svg'%(300+i)) for i in range(20)],'page':1,'total':20,'hasMore':False})
  if re.fullmatch(r'/api/catalog/person/\d+',p):return self.send_json({'id':91,'name':'测试演员','movieCount':20,'tvCount':0,'biography':'合成演员资料，仅用于测试。'})
  if re.fullmatch(r'/api/catalog/tv/\d+/season/\d+',p):
   tid,season=int(p.split('/')[4]),int(p.split('/')[6])
   with lock: metrics['seasonCalls'][str(tid)+':'+str(season)]=metrics['seasonCalls'].get(str(tid)+':'+str(season),0)+1
   return self.send_json({'tmdbId':tid,'kind':'tv','season':season,'episodes':[{'episode_number':i,'name':'第%d集'%i,'air_date':'2024-01-01',**({'stillUrl':'/fixture-poster/%d.svg'%(season*100+i)} if tid==77 else {})} for i in range(1,261 if control.get('longEpisodes') else 21)]})
  if re.fullmatch(r'/api/catalog/movie/\d+/progress',p):return self.send_json({'latest':{'position':270,'duration':900,'progress':.3,'updatedAt':10}})
  if re.fullmatch(r'/api/catalog/tv/\d+/progress',p):
   entry={'season':2,'episode':7,'position':450,'duration':900,'progress':.5,'updatedAt':10}
   return self.send_json({'latest':entry,'episodes':{'7':entry} if q.get('season')==['2'] else {}})
  if p=='/api/subtitles/embedded' and control['cachedSubtitles']:
   tracks=[{'id':73,'uid':'fixture73','language':'eng','lang_bcp47':'en','title':'Test B','codec':'S_TEXT/UTF8','supported':True,'sample_line':control['cachedPreview']},{'id':74,'uid':'fixture74','language':'jpn','lang_bcp47':'ja','title':'Fixture Japanese','codec':'S_TEXT/UTF8','supported':True}]
   return self.send_json({'documentId':'fixture-subtitles','revision':1,'state':'ready','tracks':tracks,'cues':[]})
  if p=='/api/history':return self.send_json({'items':[],'epoch':0})
  if p.startswith('/api/'):return self.send_json({'items':[],'platforms':[]})
  return self.send_error(404)
 def do_PUT(self):
  p=urllib.parse.urlsplit(self.path).path; body=json.loads(self.rfile.read(int(self.headers.get('Content-Length',0))) or b'{}')
  if p=='/api/settings':prefs.update(body);return self.send_json({'preferences':prefs})
  if p=='/fixture-control':
   with lock:
    if body.pop('resetTransferMetrics',False):
     if metrics['transferConcurrent']: return self.send_json({'error':'Transfer request still active'},409)
     metrics['transferPeak']=0;metrics['transferCalls']=0
    control.update(body)
   return self.send_json(control)
  if p=='/api/history':
   with lock: metrics['historyCalls']+=1
   if control['historyFail']: return self.send_json({'error':'Synthetic unavailable'},503)
   with lock:
    history[body['id']]=body;metrics['history']=dict(history)
   return self.send_json(body)
  return self.send_json(body)
 def do_POST(self):
  global started
  path=urllib.parse.urlsplit(self.path);p=path.path;q=urllib.parse.parse_qs(path.query);body=json.loads(self.rfile.read(int(self.headers.get('Content-Length',0))) or b'{}')
  if p=='/api/catalog/connection':return self.send_json({'mode':prefs.get('tmdbConnection','auto'),'api':{'active':'proxy' if prefs.get('tmdbConnection')=='proxy' else 'direct','state':'ok','fallback':False},'image':{'active':'direct','state':'ok','fallback':prefs.get('tmdbConnection')=='proxy'}})
  if p=='/api/updates':
   if q.get('action')==['seen']:
    with lock: control['notified']=body['versionCode'];metrics['updateSeen']+=1
   elif q.get('action')==['download']:
    with lock: control['updateDownload']='downloading';metrics['updateDownloads']+=1
   elif q.get('action')==['cancel-download']:
    with lock: control['updateDownload']='canceled';metrics['updateCancels']+=1
   else:
    with lock:
     metrics['updateChecks']+=1;control['attempt']=int(time.time())+control['clockOffset']
    if not wait_control('blockUpdate',False):return self.send_json({'error':'Update barrier timeout'},503)
   return self.send_json(update_status())
  if p=='/api/catalog/sources':
   with lock: metrics['sourceCalls']+=1
   provider=q.get('provider',['yts'])[0];kind=body.get('kind','movie');rows=items(kind,provider)
   if provider=='apibay' and not wait_control('releaseProviders'):return self.send_json({'error':'Provider barrier timeout'},503)
   if provider==control.get('errorProvider'):return self.send_json({'items':[],'providers':[{'name':provider,'status':'error','message':'Synthetic source error'}],'imdbId':'tt0000000','fixture':True})
   return self.send_json({'items':rows,'providers':[{'name':provider,'status':'ok'}],'imdbId':'tt0000000','fixture':True})
  if p=='/api/catalog/source-progress':
   return self.send_json({'items':{A:[{'fileId':A+':6','season':2,'episode':7,'progress':.9,'position':900,'duration':1000,'updatedAt':10}] } if body.get('kind')=='tv' else {}})
  if p=='/api/downloaders/add':
   with lock: metrics['downloads']+=1
   if not wait_control('releaseDownload'):return self.send_json({'error':'Download barrier timeout'},503)
   return self.send_json({'client':'aria2'})
  if re.fullmatch(r'/api/torrent/[a-f0-9]+/prepare',p):
   status=prepare_status(body.get('requestId',''))
   if body.get('action')=='play' and not control['prepareFailed']:status.update(phase='ready',direct=True)
   return self.send_json(status)
  if p=='/api/subtitles/translate':
   cues=[{'id':c['id'],'text':'合成译文 A' if 'ORIGINAL A' in c['text'] else '合成译文 B'} for c in body.get('cues',[])]
   if self.headers.get('Accept')=='application/x-ndjson':
    payload=''.join(json.dumps(event,ensure_ascii=False)+'\n' for event in [{'type':'start'}]+[{'type':'cue','cue':c} for c in cues]+[{'type':'done'}]).encode()
    self.send_response(200);self.send_header('Content-Type','application/x-ndjson');self.send_header('Content-Length',str(len(payload)));self.end_headers();self.wfile.write(payload);return
   return self.send_json({'cues':cues})
  if p=='/api/player/online':
   return self.send_json({'items':[{'name':'合成视频','lineName':'合成线路','lineId':'fixture','source':'/ui/assets/fixture.mp4','format':'mp4','player':'media3'}],'lineId':'fixture'})
  if p=='/api/player/desktop-media':
   return self.send_json({'source':'/ui/assets/fixture.mp4','lease':'fixture-desktop-media'})
  if p=='/api/torrent/resolve':
   with lock: metrics['resolveCalls']+=1
   return self.send_json({'infohash':(B if body.get('purpose')=='media-info' and B in body.get('input','') else A),'name':'Synthetic Sample Season 2','files':[{'index':i-1,'relative_path':'Synthetic.Sample.S02E%02d.mp4'%i,'length':1000} for i in range(1,11)]})
  if p=='/api/torrent/media-info':
   with lock: metrics['mediaInfoCalls']+=1
   time.sleep(.5)
   with lock:
    fail=control['mediaInfoFail'] or control['mediaInfoFailOnce']>0
    if control['mediaInfoFailOnce']>0:control['mediaInfoFailOnce']-=1
   if fail:return self.send_json({'error':'Synthetic media info failure'},502)
   if body.get('hash') not in (A,B) or body.get('index')!=0:return self.send_json({'error':'Unexpected media hash/index'},400)
   return self.send_json({'tracks':[{'type':'video','codec':'h264','width':1920,'height':1080,'bitRate':8000000},{'type':'audio','codec':'aac','language':'eng','channels':2},{'type':'audio','codec':'ac3','language':'zho','channels':6},{'type':'subtitle','codec':'subrip','language':'zho'}]})
  if p=='/api/torrent/start':
   with lock: metrics['startCalls']+=1;metrics['starts'].append(body['files']);started=True
   return self.send_json({'infohash':A,'files':[]})
  return self.send_json({'items':[],'supported':False})
 def do_DELETE(self):
  return self.send_json({'ok':True})
http=ThreadingHTTPServer(('127.0.0.1',0),Handler)
print(http.server_port,flush=True)
http.serve_forever()

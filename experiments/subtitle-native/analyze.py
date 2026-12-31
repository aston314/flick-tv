#!/usr/bin/env python3
"""Independent correlation validator, never imports third-party plugin code."""
import csv,json,math,random,re,statistics,sys
from pathlib import Path
root=Path(sys.argv[1]); orig=json.loads((Path(__file__).parent/'cues.json').read_text())
def read_native(path):
    d=[]
    for block in path.read_text(errors='replace').split('frame:')[1:]:
        pts=re.search(r'pts_time:([-\d.]+)',block); e=re.search(r'lavfi\.astats\.Overall\.RMS_level=([^\n]+)',block); fl=re.findall(r'lavfi\.aspectralstats\.\d+\.flux=([^\n]+)',block)
        if pts and e and fl:
            try:d.append((float(pts[1]),max(-120.,float(e[1]))*math.log(10)/10,statistics.mean(float(x) for x in fl)))
            except ValueError:continue
    return d
def read_media3(path):
    with path.open() as f:return [tuple(map(float,r)) for r in list(csv.reader(f,delimiter='\t'))[1:] if len(r)==3]
def robust(samples, lo,hi):
    pts=[x for x in samples if lo-.2<=x[0]<=hi+.2]; by={}
    if not pts:return []
    for t,e,f in pts:
        if math.isfinite(t) and math.isfinite(e) and math.isfinite(f):by.setdefault(round(t*10),[]).append((e,f))
    arr=[]
    for k in range(round(lo*10),round(hi*10)):
        x=by.get(k)
        if x is None:continue
        arr.append((k/10,statistics.mean(e for e,f in x),statistics.mean(f for e,f in x)))
    return arr

def zscore(arr):
    m=statistics.mean(arr); sd=statistics.pstdev(arr) or 1.;return [(v-m)/sd for v in arr]

def correlation(samples,cues,lo,hi,limit=15):
    data=robust(samples,lo,hi)
    if len(data)<(hi-lo)*9:return None
    t=[x[0] for x in data]; e=[x[1] for x in data]; f=[x[2] for x in data]
    smooth=[v-statistics.median(e[max(0,i-30):min(len(e),i+31)]) for i,v in enumerate(e)]
    ef=[a+b for a,b in zip(zscore(smooth),zscore(f))]
    # Compare media speech activity with cue occupancy. Similarity is evaluated on fixed 100ms bins.
    max_steps=round(limit*10); start=round(lo*10)-max_steps; n=round(hi*10)-start+max_steps; mask=[0]*n
    for c in cues:
        a=max(0,round(c['start']*10)-start);b=min(n,round(c['end']*10)-start)
        if b>a:mask[a:b]=[1]*(b-a)
    bins=[round(v*10)-start for v in t]; scores=[]
    for shift in range(-max_steps,max_steps+1):
        scores.append(sum(v*mask[k-shift] for v,k in zip(ef,bins) if 0<=k-shift<n))
    m=statistics.mean(scores); sd=statistics.pstdev(scores) or 1.; best=max(range(len(scores)),key=scores.__getitem__); z=(scores[best]-m)/sd
    second=max((scores[i]-m)/sd for i in range(len(scores)) if abs(i-best)>20)
    shift=(best-max_steps)/10
    return {'shift':shift,'z':z,'second':second,'high':z>=4.0 and second<=z*.65 and abs(shift)<=limit-2}

def evaluate(samples,cues,lo,hi):
    narrow=correlation(samples,cues,lo,hi)
    if not narrow:return None
    # A wider search can veto a spurious local maximum. Both half-windows should favor the same correction.
    wide=correlation(samples,cues,lo,hi,90)
    a=correlation(samples,cues,lo,(lo+hi)/2);b=correlation(samples,cues,(lo+hi)/2,hi)
    narrow['high'] = narrow['high'] and not(wide and wide['high'] and abs(wide['shift']-narrow['shift'])>2)
    narrow['high'] = narrow['high'] and a is not None and b is not None and abs(a['shift']-narrow['shift'])<=.5 and abs(b['shift']-narrow['shift'])<=.5
    return narrow

rng=random.Random(92)
def unrelated():
    c=[];t=.9
    while t<105:
        d=rng.uniform(.7,3.0);c.append({'start':t,'end':t+d});t+=d+rng.uniform(.5,3.4)
    return c

def analyze_backend(backend,samples):
    print(backend,'RAW_PTS',len(samples),samples[0][0] if samples else None,samples[-1][0] if samples else None)
    if len(samples)>1:
        delta=[b[0]-a[0] for a,b in zip(samples,samples[1:])];print(backend,'RAW_PTS_INTERVAL_MS',round(statistics.median(delta)*1000,2),'backwards',sum(x<0 for x in delta),'maxgap',round(max(delta)*1000,2))
    out=[]
    for dur in (60,90):
        lo,hi=2,2+dur; counts={'correct':0,'rejected':0,'wrong':0,'negativeFalseAccept':0,'negativeTotal':20,'cutFalseAccept':0,'cutTotal':4}
        for off in (-4.7,0,2.3,11.2):
            for variant in ('exact','jitter'):
                cues=[]
                for i,x in enumerate(orig):
                    if variant=='jitter' and i%7==4:continue
                    jitter=rng.uniform(-.18,.18) if variant=='jitter' else 0
                    cues.append({'start':x['start']+off+jitter,'end':x['end']+off+jitter})
                v=evaluate(samples,cues,lo,hi); good=v and v['high']; err=(abs(v['shift']+off) if v else None)
                print(backend,dur,variant,off,'best',v)
                counts['correct' if good and err<=.3 else 'wrong' if good else 'rejected']+=1
        for _ in range(counts['negativeTotal']):
            v=evaluate(samples,unrelated(),lo,hi)
            counts['negativeFalseAccept']+=int(bool(v and v['high']))
        for off in (-4.7,0,2.3,11.2):
            c=[{'start':x['start']+off+(5 if x['start']>(lo+hi)/2 else 0),'end':x['end']+off+(5 if x['start']>(lo+hi)/2 else 0)} for x in orig]
            v=evaluate(samples,c,lo,hi);counts['cutFalseAccept']+=int(bool(v and v['high']))
        print(backend,'ACCURACY',dur,counts);out.append((dur,counts))
    return out
bad=False
for backend in ('media3','mpv'):
    reports={}
    for mode in ('baseline','probe','lifecycle'):
        p=root/f'{backend}-{mode}.report.json'
        if not p.exists():print('MISSING_REPORT',backend,mode);bad=True;continue
        j=json.loads(p.read_text());reports[mode]=j; short={k:v for k,v in j.items() if k!='observations'};print('NATIVE_REPORT',json.dumps(short,ensure_ascii=False))
        if not j.get('ok'):bad=True
    if not all(n in reports and reports[n].get('ok') for n in ('baseline','probe','lifecycle')):continue
    base=reports['baseline'];probe=reports['probe']
    print(backend,'DELTA',{'cpuMs':probe['cpuMs']-base['cpuMs'],'cpuSingleCorePercent':round((probe['cpuMs']-base['cpuMs'])/probe['wallMs']*100,3),'peakPssKiB':probe['pssPeakKiB']-base['pssPeakKiB'],'stallSamples':probe['stallSamples200ms']-base['stallSamples200ms'],'mediaStartEnd':[base['startMediaSec'],base['endMediaSec'],probe['startMediaSec'],probe['endMediaSec']]})
    if backend=='media3':
        match=(base['hashedBytes']==probe['hashedBytes'] and base['pcmFingerprint']==probe['pcmFingerprint'] and base['pcmFormat']==probe['pcmFormat'])
        print('MEDIA3_PCM_PREFIX_MATCH',match,'bytes',base['hashedBytes'],probe['hashedBytes']);bad|=not match
        samples=read_media3(root/'media3-probe.samples.tsv')
    else:
        match=(base['outParams']==probe['outParams'] and base['ao']==probe['ao'] and bool(probe['ao']));print('MPV_OUTPUT_FORMAT_MATCH',match);bad|=not match
        samples=read_native(root/'mpv-probe.samples.txt')
        if (root/'mpv-lifecycle.seek.txt').exists() and (root/'mpv-lifecycle.next.txt').exists():
            seek=read_native(root/'mpv-lifecycle.seek.txt');nxt=read_native(root/'mpv-lifecycle.next.txt');ok=bool(seek and nxt and seek[0][0]>=34 and -.5<=nxt[0][0]<=2)
            print('MPV_LIFECYCLE_PTS',ok,seek[0][0] if seek else None,nxt[0][0] if nxt else None);bad|=not ok
    if len(samples)<500: print('TOO_FEW_SAMPLES',backend);bad=True;continue
    for dur,c in analyze_backend(backend,samples):
        if c['correct']<6 or c['wrong'] or c['negativeFalseAccept'] or c['cutFalseAccept']:bad=True
print('EXPERIMENT_GATE', 'FAIL' if bad else 'PASS', '(bounded controlled fixture only; emulator does not certify TV HDMI/A/V)')
sys.exit(1 if bad else 0)

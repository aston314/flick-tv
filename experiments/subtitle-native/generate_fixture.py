#!/usr/bin/env python3
"""No copyrighted input. Offline text-to-speech and seeded noise only."""
import array, json, math, random, subprocess, tempfile, wave
from pathlib import Path
root=Path(__file__).parent.resolve(); assets=root/'app/src/main/assets'; assets.mkdir(parents=True,exist_ok=True)
rng=random.Random(6849); rate=48000; total=106
phrases=['The blue house was near the river.', 'Please put the green book on the desk.', 'We should leave before the rain arrives.', 'I wrote the address on a piece of paper.', 'Look at the bright window across the street.', 'The bus was already waiting at the station.', 'Today we will talk about a different plan.', 'I have not seen the small garden for weeks.', 'These simple examples are for testing only.', 'Why did the clock stop at the exact minute?', 'Take the second turning and walk to the library.', 'The orange box is still empty.']
clips=[]
with tempfile.TemporaryDirectory() as t:
    for i,p in enumerate(phrases):
        wav=f'{t}/utt-{i}.wav'
        subprocess.run(['espeak-ng','-s',str(rng.randrange(155,185)),'-w',wav,p],check=True)
        dat=subprocess.check_output(['ffmpeg','-v','error','-i',wav,'-f','s16le','-ac','1','-ar',str(rate),'-'])
        x=array.array('h',dat); k=[j for j,n in enumerate(x) if abs(n)>100]; clips.append(x[k[0]:k[-1]+1])
    n=rate*total; a=array.array('h',[0])*n; cues=[]; ts=1.1
    while ts<100:
        clip=rng.choice(clips); i=int(ts*rate); end=min(i+len(clip),n); a[i:end]=clip[:end-i]; cues.append({'start':i/rate,'end':end/rate}); ts=end/rate+rng.uniform(.6,3.8)
    # Original artificial sound effects and random noise; no music or existing media.
    # Short independent speech at known times is an adversarial distraction.
    effects=[(14,1.8),(31.2,1.3),(44.3,2.4),(68.1,2.5),(88.5,2.0)]
    for at,dur in effects:
        st=int(at*rate); count=int(dur*rate)
        for j in range(count):
            amp=.45*math.sin(math.pi*j/count)**2; val=int(amp*rng.randrange(-14000,14001)); k=st+j; a[k]=max(-32768,min(32767,a[k]+val))
    for at in (19.3,52.8,82.1):
        clip=rng.choice(clips); st=int(at*rate)
        for j,v in enumerate(clip):
            if st+j<n:a[st+j]=max(-32768,min(32767,a[st+j]+int(.36*v)))
    # Broad background noise and stereo decorrelation.
    wav=Path(t)/'mixed.wav'; raw=array.array('h')
    for i,v in enumerate(a):
        noise=rng.randrange(-380,381); raw.extend([max(-32768,min(32767,v+noise)),max(-32768,min(32767,int(.85*v)+rng.randrange(-380,381)))])
    with wave.open(str(wav),'wb') as w:w.setnchannels(2);w.setsampwidth(2);w.setframerate(rate);w.writeframes(raw.tobytes())
    subprocess.run(['ffmpeg','-v','error','-y','-i',str(wav),'-c:a','aac','-b:a','96k',str(assets/'speech.m4a')],check=True)
    # Distinct second file has a 5-second cut plus shifted timeline; used for lifecycle checks.
    subprocess.run(['ffmpeg','-v','error','-y','-ss','5','-i',str(wav),'-t','20','-c:a','aac','-b:a','96k',str(assets/'second.m4a')],check=True)
(root/'cues.json').write_text(json.dumps(cues));print('Synthetic original cue count',len(cues),'duration',total)

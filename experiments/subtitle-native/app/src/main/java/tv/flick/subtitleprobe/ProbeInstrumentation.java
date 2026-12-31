package tv.flick.subtitleprobe;

import android.app.Instrumentation;
import android.app.Activity;
import android.content.Context;
import android.net.Uri;
import android.os.Bundle;
import android.os.Debug;
import android.os.SystemClock;
import android.util.Log;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.Player;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.audio.AudioCapabilities;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.audio.ForwardingAudioSink;
import is.xyz.mpv.MPVLib;
import org.json.JSONObject;
import org.json.JSONArray;
import java.io.*;
import java.nio.ByteBuffer;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;

/** Separate package, no user data, no UI or networking. */
@UnstableApi public final class ProbeInstrumentation extends Instrumentation {
    static final String TAG="SubtitleProbe";
    Bundle args; File reportDir; FeatureCollector features;
    ExoPlayer player; volatile String exoError=""; volatile int underruns, audioDisabled, audioEnabled;
    volatile long streamOffset;
    volatile String mpvWarning=""; volatile boolean mpvInitialized, mpvLoaded;
    private MPVLib.EventObserver observer;
    private String mode,backend;
    @Override public void onCreate(Bundle arguments){super.onCreate(arguments);args=arguments;start();}
    @Override public void onStart(){
        Bundle result=new Bundle();JSONObject report=new JSONObject();int status=Activity.RESULT_OK;
        try {
            mode=args.getString("mode","baseline");backend=args.getString("backend","media3");
            reportDir=new File(getTargetContext().getFilesDir(),backend+"-"+mode); if(!reportDir.mkdirs()&&!reportDir.isDirectory())throw new IOException("report dir");
            File a=copyAsset("speech.m4a"), b=copyAsset("second.m4a");
            report.put("backend",backend);report.put("mode",mode);
            report.put("android",android.os.Build.VERSION.SDK_INT);report.put("abi",android.os.Build.SUPPORTED_ABIS[0]);
            if("mpv".equals(backend))runMpv(a,b,report);else runExo(a,b,report);
            report.put("ok",true);
        } catch(Throwable x){status=Activity.RESULT_CANCELED;Log.e(TAG,"probe failure",x);try{report.put("ok",false);report.put("error",x.toString());}catch(Exception ignored){} }
        finally{try{if(player!=null)runOnMainSync(()->{player.release();player=null;});}catch(Throwable t){Log.e(TAG,"release",t);}try{if(mpvInitialized)releaseMpv();}catch(Throwable t){Log.e(TAG,"release mpv",t);}}
        try(FileWriter w=new FileWriter(new File(reportDir,"report.json"))){w.write(report.toString(2));}catch(Throwable e){status=Activity.RESULT_CANCELED;Log.e(TAG,"write report",e);}
        result.putString("report",report.toString());finish(status,result);
    }
    File copyAsset(String name) throws IOException {
        File f=new File(getTargetContext().getFilesDir(),name);
        try(InputStream in=getTargetContext().getAssets().open(name);FileOutputStream out=new FileOutputStream(f)){byte[] buf=new byte[65536];int n;while((n=in.read(buf))!=-1)out.write(buf,0,n);}return f;
    }
    private static long cpu(){return android.os.Process.getElapsedCpuTime();}
    private interface Position {double get();}
    private static double waitPosition(Position p,double min,long timeoutMs){long end=SystemClock.elapsedRealtime()+timeoutMs;double last=-1;while(SystemClock.elapsedRealtime()<end){last=p.get();if(last>=min)return last;SystemClock.sleep(50);}throw new IllegalStateException("playback position timeout target="+min+", got="+last);}
    private void measured(Position p,double endSec,JSONObject j) throws Exception {
        double start=waitPosition(p,.35,30000); long wall0=SystemClock.elapsedRealtime(), cpu0=cpu();long initial=Debug.getPss(), peak=initial;
        double prev=start; int stalled=0;long next=0;JSONArray observations=new JSONArray();
        while(true){
            double at=p.get(); long elapsed=SystemClock.elapsedRealtime()-wall0;
            if(elapsed>130000)throw new IllegalStateException("stalled at "+at);
            if(at>=endSec)break;
            if(at-prev<.02&&elapsed>1000)stalled++;
            prev=at;
            if(elapsed>=next){long pss=Debug.getPss();peak=Math.max(peak,pss);JSONObject one=new JSONObject();one.put("wallMs",elapsed);one.put("position",at);one.put("pssKiB",pss);observations.put(one);next=elapsed+5000;}
            SystemClock.sleep(200);
        }
        j.put("startMediaSec",start);j.put("endMediaSec",p.get());j.put("wallMs",SystemClock.elapsedRealtime()-wall0);j.put("cpuMs",cpu()-cpu0);j.put("pssStartKiB",initial);j.put("pssPeakKiB",peak);j.put("pssEndKiB",Debug.getPss());j.put("stallSamples200ms",stalled);j.put("observations",observations);
    }
    private double exoPosition(){if(!exoError.isEmpty())throw new IllegalStateException(exoError);AtomicLong v=new AtomicLong();runOnMainSync(()->v.set(player.getCurrentPosition()));return v.get()/1000.0;}
    private void runExo(File a,File b,JSONObject j) throws Exception {
        boolean probe=!"baseline".equals(mode); features=new FeatureCollector();
        Context ctx=getTargetContext();
        runOnMainSync(()->{
            DefaultRenderersFactory renderers=new DefaultRenderersFactory(ctx){@Override protected AudioSink buildAudioSink(Context c,boolean f,boolean p){
                AudioSink sink=new DefaultAudioSink.Builder().setAudioCapabilities(AudioCapabilities.DEFAULT_AUDIO_CAPABILITIES).setEnableFloatOutput(f).setEnableAudioOutputPlaybackParameters(p).build();
                return new CaptureSink(sink,probe);
            }};
            player=new ExoPlayer.Builder(ctx,renderers).build();player.setAudioAttributes(AudioAttributes.DEFAULT,true);
            player.addListener(new Player.Listener(){@Override public void onPlayerError(PlaybackException e){exoError=e.toString();Log.e(TAG,"media3",e);}});
            player.addAnalyticsListener(new AnalyticsListener(){
                @Override public void onAudioUnderrun(EventTime e,int size,long dur,long elapsed){underruns++;}
                @Override public void onAudioEnabled(EventTime e,androidx.media3.exoplayer.DecoderCounters c){audioEnabled++;}
                @Override public void onAudioDisabled(EventTime e,androidx.media3.exoplayer.DecoderCounters c){audioDisabled++;}
            });
            player.setMediaItem(MediaItem.fromUri(Uri.fromFile(a)));player.prepare();player.play();
        });
        if("lifecycle".equals(mode)){
            waitPosition(this::exoPosition,5,30000);int genA=features.generation();double oldLast=features.last();
            runOnMainSync(()->player.seekTo(35000));waitPosition(this::exoPosition,39,25000);int genB=features.generation();double seekFirst=features.first(),seekLast=features.last();
            runOnMainSync(()->{player.setMediaItem(MediaItem.fromUri(Uri.fromFile(b)));player.prepare();player.play();});
            waitPosition(this::exoPosition,4,25000);int genC=features.generation();double nextFirst=features.first(),nextLast=features.last();
            j.put("oldLast",oldLast).put("seekFirst",seekFirst).put("seekLast",seekLast).put("nextFirst",nextFirst).put("nextLast",nextLast).put("generationA",genA).put("generationB",genB).put("generationC",genC);
            if(genB<=genA||genC<=genB||seekFirst<34||nextFirst<-.3||nextFirst>1||nextLast>7)throw new IllegalStateException("stale or invalid PTS after seek/source reset");
        } else measured(this::exoPosition,96,j);
        // Pause then snapshot outside the renderer thread; decoder fingerprint remains read-only.
        runOnMainSync(()->player.pause());SystemClock.sleep(250);
        j.put("pcmFormat",features.format()).put("decodedBytes",features.decodedBytes()).put("pcmFingerprint",Long.toHexString(features.digest())).put("hashedBytes",features.hashedBytes());
        j.put("count",features.count()).put("firstPTS",features.first()).put("lastPTS",features.last()).put("analysisCpuMs",features.cpuNs()/1000000.0).put("badFrames",features.unsupported).put("backwards",features.backwards).put("gaps",features.gaps).put("resetCount",features.resets).put("streamOffsetUs",streamOffset).put("audioUnderruns",underruns).put("audioEnabled",audioEnabled).put("audioDisabledBeforeRelease",audioDisabled);
        if(probe)features.dump(new File(reportDir,"samples.tsv"));
        if(probe&&features.count()<25)throw new IllegalStateException("too few PCM/PTS samples");
        runOnMainSync(()->{player.release();player=null;});j.put("audioDisabledAfterRelease",audioDisabled);
    }
    private final class CaptureSink extends ForwardingAudioSink {
        final boolean analyze; ByteBuffer previous;int originalStart;long offset;
        CaptureSink(AudioSink sink,boolean enabled){super(sink);analyze=enabled;}
        @Override public void configure(Format f,int sz,int[] channels) throws ConfigurationException {super.configure(f,sz,channels);features.configure(f.sampleRate,f.channelCount,f.pcmEncoding);previous=null;}
        @Override public void setOutputStreamOffsetUs(long v){super.setOutputStreamOffsetUs(v);if(offset!=v){features.clear();previous=null;}offset=v;streamOffset=v;}
        @Override public boolean handleBuffer(ByteBuffer b,long pts,int count) throws InitializationException, WriteException {
            int from=b.position();if(b!=previous){previous=b;originalStart=from;}
            boolean consumed=super.handleBuffer(b,pts,count);int to=b.position();
            features.accept(b,from,to,originalStart,pts-offset,analyze);if(consumed)previous=null;return consumed;
        }
        @Override public void flush(){super.flush();features.clear();previous=null;}
        @Override public void reset(){super.reset();features.clear();previous=null;}
        @Override public void handleDiscontinuity(){super.handleDiscontinuity();features.clear();previous=null;}
    }
    private void setOption(String name,String value){int r=MPVLib.setOptionString(name,value);if(r<0)throw new IllegalStateException("mpv option "+name+"="+value+": "+r);}
    private String filter(File log){return "@subtitleprobe:lavfi=[asplit[main][probe];[probe]bandpass=f=1850:width_type=h:w=3100,aspectralstats=win_size=1024:overlap=0:measure=flux,astats=metadata=1:reset=1:measure_perchannel=none:measure_overall=RMS_level,ametadata=print:file="+log.getAbsolutePath()+":direct=1,anullsink;[main]anull]";}
    private double mpvPosition(){Double x=MPVLib.getPropertyDouble("time-pos");return x==null?-1:x;}
    private void runMpv(File a,File b,JSONObject j) throws Exception {
        boolean probe=!"baseline".equals(mode);File probeFile=new File(reportDir,"samples.txt");
        observer=new MPVLib.EventObserver(){public void eventProperty(String x){}public void eventProperty(String x,long v){}public void eventProperty(String x,boolean v){}public void eventProperty(String x,double v){}public void eventProperty(String x,String v){}
            public void event(int e){if(e==MPVLib.MpvEvent.MPV_EVENT_FILE_LOADED)mpvLoaded=true;}
            public void logMessage(String prefix,int level,String text){if(level<=20){mpvWarning=text;Log.w(TAG,"mpv "+prefix+" "+text);}}
        };
        runOnMainSync(()->{
            MPVLib.create(getTargetContext().getApplicationContext());
            setOption("config","no");setOption("terminal","no");setOption("vo","null");setOption("video","no");setOption("ao","audiotrack");setOption("cache","no");setOption("idle","yes");setOption("keep-open","yes");setOption("audio-buffer","0.2");setOption("msg-level","all=warn");setOption("audio-spdif","");
            if(probe)setOption("af",filter(probeFile));MPVLib.init();mpvInitialized=true;MPVLib.addObserver(observer);MPVLib.command(new String[]{"loadfile",a.getAbsolutePath(),"replace"});
        });
        if("lifecycle".equals(mode)){
            waitPosition(this::mpvPosition,5,30000);
            MPVLib.setPropertyString("af","");SystemClock.sleep(200);long oldBytes=probeFile.length();File seekFile=new File(reportDir,"seek.txt");
            MPVLib.command(new String[]{"seek","35","absolute+exact"});waitPosition(this::mpvPosition,35,15000);MPVLib.setPropertyString("af",filter(seekFile));waitPosition(this::mpvPosition,39,25000);
            MPVLib.setPropertyString("af","");SystemClock.sleep(200);long seekBytes=seekFile.length();File nextFile=new File(reportDir,"next.txt");mpvLoaded=false;
            MPVLib.command(new String[]{"loadfile",b.getAbsolutePath(),"replace"});long until=SystemClock.elapsedRealtime()+20000;while((!mpvLoaded||mpvPosition()>2)&&SystemClock.elapsedRealtime()<until)SystemClock.sleep(50);
            MPVLib.setPropertyString("af",filter(nextFile));waitPosition(this::mpvPosition,4,25000);
            j.put("oldBytes",oldBytes).put("oldBytesAfter",probeFile.length()).put("seekBytes",seekBytes).put("seekBytesAfter",seekFile.length()).put("nextBytes",nextFile.length()).put("nextPosition",mpvPosition());
            if(oldBytes<=0||seekBytes<=0||nextFile.length()<=0||probeFile.length()!=oldBytes||seekFile.length()!=seekBytes)throw new IllegalStateException("stale MPV feature stream or missing result");
        }else measured(this::mpvPosition,96,j);
        j.put("ao",MPVLib.getPropertyString("current-ao")).put("audioParams",MPVLib.getPropertyString("audio-params")).put("outParams",MPVLib.getPropertyString("audio-out-params")).put("audioPTS",MPVLib.getPropertyString("audio-pts")).put("filter",MPVLib.getPropertyString("af")).put("warning",mpvWarning).put("sampleFileBytes",probeFile.length());
        if(probe&&probeFile.length()<1000)throw new IllegalStateException("MPV did not return metadata");
        releaseMpv();j.put("closedSampleFileBytes",probeFile.length());
    }
    private void releaseMpv(){runOnMainSync(()->{if(mpvInitialized){MPVLib.removeObserver(observer);MPVLib.command(new String[]{"stop"});MPVLib.destroy();mpvInitialized=false;}});}
}

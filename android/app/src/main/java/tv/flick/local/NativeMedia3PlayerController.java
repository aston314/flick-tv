package tv.flick.local;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.hardware.display.DisplayManager;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.Gravity;
import android.view.Display;
import android.view.PixelCopy;
import android.view.SurfaceView;
import android.view.View;
import android.widget.FrameLayout;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.Format;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.TrackSelectionOverride;
import androidx.media3.common.Tracks;
import androidx.media3.common.VideoSize;
import androidx.media3.common.text.Cue;
import androidx.media3.common.text.CueGroup;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.HttpDataSource;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.analytics.AnalyticsListener;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.audio.AudioCapabilities;
import androidx.media3.exoplayer.audio.AudioSink;
import androidx.media3.exoplayer.audio.DefaultAudioSink;
import androidx.media3.exoplayer.hls.HlsMediaSource;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.Map;

/** Media3 video/audio only. Focus, controls and text captions stay in WebView. */
@UnstableApi
final class NativeMedia3PlayerController {
    private static final String PREFS = "media3_playback";
    private static final String PREF_VOLUME_PERCENT = "volume_percent";
    private final Context context;
    private final FrameLayout surfaceFrame;
    private SurfaceView videoSurface;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final NativeMpvPlayerController.Listener listener;
    private final SharedPreferences preferences;
    private final Map<Integer, TrackSelectionOverride> trackChoices = new HashMap<>();
    private final Map<Integer, Integer> trackTypes = new HashMap<>();
    private int qualityId = -1;
    private int videoSurfaceGeneration;
    private int volumePercent;
    private ExoPlayer player;
    private String session = "", subtitleToken = "";
    private volatile String diagnosticsJson = "{\"available\":false}";
    private String sourceFormat = "", videoDecoder = "", lastError = "";
    private String cachedDecoderMime = "", cachedDecoderCandidates = "[]";
    private boolean sourceHdrHint, audioOffload, audioTunneling;
    private int audioEncoding = C.ENCODING_INVALID, audioChannelConfig, audioSampleRate;
    private long lastDiagnosticsUpdate;
    private int subtitleId = -1;
    private long openedAt;
    private boolean firstFrame, muted;
    private boolean audioTrackKnown, systemPassthrough;
    private float volume = 1;
    private double loopA = -1, loopB = -1;
    private VideoSize size = VideoSize.UNKNOWN;
    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            if (player == null) return;
            long duration = player.getDuration();
            emit("time", Double.toString(player.getCurrentPosition() / 1000d));
            if (duration != C.TIME_UNSET && duration > 0) emit("duration", Double.toString(duration / 1000d));
            if (loopA >= 0 && loopB > loopA && player.getCurrentPosition() / 1000d >= loopB) seek(loopA);
            if (SystemClock.elapsedRealtime() - lastDiagnosticsUpdate >= 2000) updateDiagnostics(player);
            main.postDelayed(this, 250);
        }
    };

    NativeMedia3PlayerController(Context context, FrameLayout root, NativeMpvPlayerController.Listener listener) {
        this.context = context.getApplicationContext(); this.listener = listener;
        preferences = this.context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        volumePercent = clampPercent(preferences.getInt(PREF_VOLUME_PERCENT, 70));
        volume = volumePercent / 100f;
        surfaceFrame = new FrameLayout(context);
        surfaceFrame.setClipChildren(true);
        surfaceFrame.setVisibility(View.INVISIBLE);
        // SurfaceView is also the HDR path on Android 6 vendor boxes (e.g. Zidoo).
        // Android 6 cannot enumerate display HDR capabilities through the public API,
        // but the OS/vendor codec pipeline can still perform HDR output on this surface.
        videoSurface = createVideoSurface();
        surfaceFrame.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob) -> fitVideo());
        root.addView(surfaceFrame,0,new FrameLayout.LayoutParams(-1,-1));
    }
    String diagnosticsSnapshot() { return diagnosticsJson; }
    private SurfaceView createVideoSurface() {
        SurfaceView surface = new SurfaceView(surfaceFrame.getContext());
        surface.setZOrderOnTop(false);
        surfaceFrame.addView(surface, new FrameLayout.LayoutParams(-1, -1));
        videoSurfaceGeneration++;
        return surface;
    }
    private void recreateVideoSurface() {
        if (videoSurface != null) surfaceFrame.removeView(videoSurface);
        videoSurface = createVideoSurface();
        Log.i("FlickMedia3Video", "recreated output surface generation=" + videoSurfaceGeneration);
    }
    void open(String url, String token, double position, JSONObject options) {
        close(); session=token; openedAt=SystemClock.elapsedRealtime(); firstFrame=false; size=VideoSize.UNKNOWN; qualityId=-1;
        sourceFormat=options.optString("format", "");sourceHdrHint=options.optBoolean("hdr",false);lastError="";videoDecoder="";
        audioEncoding=C.ENCODING_INVALID;audioOffload=false;audioTunneling=false;audioChannelConfig=0;audioSampleRate=0;
        cachedDecoderMime="";cachedDecoderCandidates="[]";lastDiagnosticsUpdate=0;
        try {
            Map<String,String> headers = new HashMap<>();
            JSONObject supplied = options.optJSONObject("headers");
            if (supplied != null) {
                Iterator<String> names = supplied.keys();
                while (names.hasNext() && headers.size() < 16) {
                    String name=names.next(), value=supplied.optString(name, "");
                    if (name.matches("(?i)Referer|Origin|User-Agent|Accept|Accept-Language|Authorization|Cookie") && value.length() <= 8192 && !value.contains("\r") && !value.contains("\n")) headers.put(name,value);
                }
            }
            DefaultHttpDataSource.Factory http = new DefaultHttpDataSource.Factory()
                    .setConnectTimeoutMs(15000).setReadTimeoutMs(30000)
                    .setDefaultRequestProperties(headers);
            if (headers.containsKey("User-Agent")) http.setUserAgent(headers.get("User-Agent"));
            DefaultHttpDataSource.Factory hlsProbeHttp = new DefaultHttpDataSource.Factory()
                    .setConnectTimeoutMs(1000).setReadTimeoutMs(1500)
                    .setDefaultRequestProperties(headers);
            if (headers.containsKey("User-Agent")) hlsProbeHttp.setUserAgent(headers.get("User-Agent"));
            boolean filterHlsAds = HlsAdFilter.enabledForProvider(options.optString("providerId", ""));
            HlsMediaSource.Factory hlsSources = filterHlsAds
                    ? new HlsMediaSource.Factory(http).setPlaylistParserFactory(new HlsAdPlaylistParserFactory(hlsProbeHttp, headers))
                    : null;
            // Size takes priority over duration: no SimpleCache or disk writer.
            DefaultLoadControl load = new DefaultLoadControl.Builder()
                    .setBufferDurationsMsForStreaming(15000,45000,1500,4000)
                    .setTargetBufferBytes(32*1024*1024)
                    .setPrioritizeTimeOverSizeThresholdsForStreaming(false)
                    .setBackBuffer(5000,false).build();
            DefaultRenderersFactory renderers = new DefaultRenderersFactory(context) {
                @Override protected AudioSink buildAudioSink(Context rendererContext, boolean enableFloatOutput, boolean enablePlaybackParameters) {
                    // Report PCM-only output capabilities so compressed tracks such as E-AC-3 are
                    // decoded by MediaCodec instead of being sent to HDMI as passthrough. This
                    // keeps ExoPlayer gain and the remote volume controls effective per source.
                    return new DefaultAudioSink.Builder()
                            .setAudioCapabilities(AudioCapabilities.DEFAULT_AUDIO_CAPABILITIES)
                            .setEnableFloatOutput(enableFloatOutput)
                            .setEnableAudioOutputPlaybackParameters(enablePlaybackParameters)
                            .build();
                }
            };
            ExoPlayer owner = new ExoPlayer.Builder(context,renderers)
                    .setMediaSourceFactory(new DefaultMediaSourceFactory(http))
                    .setLoadControl(load).setAudioAttributes(AudioAttributes.DEFAULT,true)
                    .setHandleAudioBecomingNoisy(true).build();
            player=owner;
            audioTrackKnown=false; systemPassthrough=false;
            updateDiagnostics(owner);
            owner.setTrackSelectionParameters(owner.getTrackSelectionParameters().buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT,true).build());
            owner.addListener(new Player.Listener() {
                private boolean current() { return player==owner; }
                @Override public void onPlaybackStateChanged(int state) {
                    if (!current()) return;
                    if (state==Player.STATE_BUFFERING) { emit("buffering",""); log("buffering",owner); }
                    else if (state==Player.STATE_READY) {
                        emit("cache-ready",""); emit(owner.getPlayWhenReady()?"playing":"paused",""); log("ready",owner);
                    } else if (state==Player.STATE_ENDED) emit("ended","");
                    updateDiagnostics(owner);
                }
                @Override public void onPlayWhenReadyChanged(boolean ready,int reason) { if(current()) emit(ready?"playing":"paused",""); }
                @Override public void onRenderedFirstFrame() {
                    if(current()&&!firstFrame){firstFrame=true;emit("first-frame","");log("first-frame",owner);updateDiagnostics(owner);}
                }
                @Override public void onPlayerError(PlaybackException error) {
                    if(current()){
                        int httpStatus=playbackHttpStatus(error);
                        lastError=error.getErrorCodeName()+(httpStatus>0?":HTTP_"+httpStatus:"");
                        updateDiagnostics(owner);
                        String message=httpStatus==404||httpStatus==410?"播放链接已失效，请重新获取播放资源":"在线视频播放失败（"+error.getErrorCodeName()+"）";
                        emit("failed",message);log("error:"+lastError,owner);
                    }
                }
                @Override public void onVideoSizeChanged(VideoSize videoSize) {
                    if(!current())return;size=videoSize;fitVideo();
                    try {emit("video-size",new JSONObject().put("width",size.width).put("height",size.height).toString());}catch(Exception ignored){}
                    updateDiagnostics(owner);
                }
                @Override public void onTracksChanged(Tracks tracks) { if(current()){publishTracks();updateDiagnostics(owner);} }
                @Override public void onTrackSelectionParametersChanged(androidx.media3.common.TrackSelectionParameters parameters) { if(current()){publishTracks();updateDiagnostics(owner);} }
                @Override public void onCues(CueGroup group) {
                    if(!current())return;
                    StringBuilder text=new StringBuilder();
                    for(Cue cue:group.cues) if(cue.text!=null){if(text.length()>0)text.append('\n');text.append(cue.text);}
                    try {emit("subtitle-cue",new JSONObject().put("trackId",subtitleId).put("token",subtitleToken).put("text",text.toString()).put("secondary","").toString());}catch(Exception ignored){}
                }
                @Override public void onPositionDiscontinuity(Player.PositionInfo oldPosition,Player.PositionInfo newPosition,int reason) {
                    if(current()&&reason==Player.DISCONTINUITY_REASON_SEEK){emit("cache-ready","");emit("time",Double.toString(newPosition.positionMs/1000d));}
                }
            });
            owner.addAnalyticsListener(new AnalyticsListener() {
                private boolean current() { return player==owner; }
                @Override public void onVideoDecoderInitialized(AnalyticsListener.EventTime eventTime, String decoderName, long initializedTimestampMs, long initializationDurationMs) {
                    if(current()){videoDecoder=decoderName;Log.i("FlickMedia3Video","decoder="+decoderName+" initMs="+initializationDurationMs);updateDiagnostics(owner);}
                }
                @Override public void onAudioTrackInitialized(AnalyticsListener.EventTime eventTime, AudioSink.AudioTrackConfig config) {
                    if(current()) NativeMedia3PlayerController.this.onAudioTrackInitialized(owner,config);
                }
                @Override public void onAudioTrackReleased(AnalyticsListener.EventTime eventTime, AudioSink.AudioTrackConfig config) {
                    if(current()) NativeMedia3PlayerController.this.onAudioTrackReleased(owner,config);
                }
            });
            MediaItem.Builder item=new MediaItem.Builder().setUri(url);
            if("hls".equals(options.optString("format")))item.setMimeType(MimeTypes.APPLICATION_M3U8);
            // SurfaceView lets Android carry HDR color metadata from the video
            // decoder to the display compositor, including vendor HDR output on API 23.
            surfaceFrame.setVisibility(View.VISIBLE);
            owner.setVideoSurfaceView(videoSurface);
            applyPlayerVolume(owner);
            Log.i("FlickMedia3Audio", "pre-prepare volumePercent="+volumePercent+" playerVolume="+owner.getVolume()+" muted="+muted);
            emit("volume",Integer.toString(volumePercent));
            MediaItem mediaItem = item.build();
            long startPositionMs = Math.max(0, (long) (position * 1000));
            if ("hls".equals(options.optString("format")) && hlsSources != null) {
                owner.setMediaSource(hlsSources.createMediaSource(mediaItem), startPositionMs);
            } else {
                owner.setMediaItem(mediaItem, startPositionMs);
            }
            updateDiagnostics(owner);
            emit("preparing","");emit("chapters","[]");owner.prepare();owner.play();
            main.post(ticker);
        } catch(Exception error) {lastError="初始化失败："+error.getClass().getSimpleName();if(player!=null)updateDiagnostics(player);emit("failed","Media3 初始化失败："+error.getClass().getSimpleName());closePlayer();}
    }
    private void updateDiagnostics(ExoPlayer owner) {
        if(owner==null||owner!=player)return;
        try {
            Format selected=null;
            for(Tracks.Group group:owner.getCurrentTracks().getGroups()) {
                if(group.getType()!=C.TRACK_TYPE_VIDEO)continue;
                for(int i=0;i<group.length;i++)if(group.isTrackSelected(i)){selected=group.getTrackFormat(i);break;}
                if(selected!=null)break;
            }
            JSONObject video=new JSONObject();String mime="";boolean hdrSignalKnown=false,hdrSignalActive=false;
            if(selected!=null){
                mime=selected.sampleMimeType==null?"":selected.sampleMimeType;
                androidx.media3.common.ColorInfo color=selected.colorInfo;
                if(color!=null&&color.colorTransfer!=Format.NO_VALUE){
                    hdrSignalKnown=true;
                    hdrSignalActive=color.colorTransfer==C.COLOR_TRANSFER_ST2084||color.colorTransfer==C.COLOR_TRANSFER_HLG;
                }
                video.put("mime",mime).put("codec",selected.codecs==null?mime:selected.codecs)
                        .put("width",selected.width).put("height",selected.height).put("frameRate",selected.frameRate)
                        .put("colorSpace",color==null?"":colorSpaceLabel(color.colorSpace))
                        .put("colorRange",color==null?"":colorRangeLabel(color.colorRange))
                        .put("colorTransfer",color==null?"":colorTransferLabel(color.colorTransfer))
                        .put("hdrStaticInfo",color!=null&&color.hdrStaticInfo!=null);
            }
            JSONArray candidates=new JSONArray(decoderCandidates(mime));
            JSONArray displayHdr=new JSONArray();String displayHdrStatus="";
            if(Build.VERSION.SDK_INT>=Build.VERSION_CODES.N){
                DisplayManager displays=(DisplayManager)context.getSystemService(Context.DISPLAY_SERVICE);
                Display display=displays==null?null:displays.getDisplay(Display.DEFAULT_DISPLAY);
                if(display!=null&&display.getHdrCapabilities()!=null)for(int type:display.getHdrCapabilities().getSupportedHdrTypes())displayHdr.put(hdrTypeLabel(type));
                if(displayHdr.length()==0)displayHdrStatus="系统未报告显示设备 HDR 能力";
            }else displayHdrStatus="Android API 23 无法枚举 HDR 能力；视频仍通过 SurfaceView 直出";
            String state;
            switch(owner.getPlaybackState()){
                case Player.STATE_BUFFERING:state="缓冲中";break;
                case Player.STATE_READY:state=owner.getPlayWhenReady()?"播放中":"已暂停";break;
                case Player.STATE_ENDED:state="已结束";break;
                default:state="准备中";break;
            }
            JSONObject audio=new JSONObject();
            if(audioEncoding!=C.ENCODING_INVALID)audio.put("encoding",audioEncodingLabel(audioEncoding));
            audio.put("offload",audioOffload).put("tunneling",audioTunneling).put("channelConfig",audioChannelConfig).put("sampleRate",audioSampleRate);
            diagnosticsJson=new JSONObject().put("available",true).put("device",Build.MANUFACTURER+" "+Build.MODEL)
                    .put("android",Build.VERSION.RELEASE+" (API "+Build.VERSION.SDK_INT+")").put("displayHdrTypes",displayHdr)
                    .put("displayHdrStatus",displayHdrStatus)
                    .put("sourceFormat",sourceFormat).put("sourceHdrHint",sourceHdrHint)
                    .put("hdrSignalKnown",hdrSignalKnown).put("hdrSignalActive",hdrSignalActive)
                    .put("surface","SurfaceView").put("surfaceGeneration",videoSurfaceGeneration).put("firstFrame",firstFrame)
                    .put("state",state).put("positionMs",Math.max(0,owner.getCurrentPosition()))
                    .put("bufferedMs",Math.max(0,owner.getTotalBufferedDuration())).put("videoDecoder",videoDecoder)
                    .put("video",video).put("decoderCandidates",candidates).put("audio",audio).put("error",lastError).toString();
            lastDiagnosticsUpdate=SystemClock.elapsedRealtime();
        }catch(Exception ignored){}
    }
    private String decoderCandidates(String mime){
        if(mime==null||mime.isEmpty())return "[]";
        if(mime.equals(cachedDecoderMime))return cachedDecoderCandidates;
        JSONArray result=new JSONArray();
        try{
            for(MediaCodecInfo info:new MediaCodecList(MediaCodecList.REGULAR_CODECS).getCodecInfos()){
                if(info.isEncoder())continue;boolean supports=false;
                for(String type:info.getSupportedTypes())if(mime.equalsIgnoreCase(type)){supports=true;break;}
                if(!supports)continue;
                String name=info.getName(),lower=name.toLowerCase(Locale.ROOT);
                boolean hardware=Build.VERSION.SDK_INT>=29?info.isHardwareAccelerated():!(lower.startsWith("omx.google.")||lower.startsWith("c2.android.")||lower.startsWith("c2.google.")||lower.contains(".sw"));
                result.put(new JSONObject().put("name",name).put("hardware",hardware));
                if(result.length()>=8)break;
            }
        }catch(Exception ignored){}
        cachedDecoderMime=mime;cachedDecoderCandidates=result.toString();return cachedDecoderCandidates;
    }
    private static String colorSpaceLabel(int value){switch(value){case C.COLOR_SPACE_BT709:return "BT.709";case C.COLOR_SPACE_BT601:return "BT.601";case C.COLOR_SPACE_BT2020:return "BT.2020";default:return value==Format.NO_VALUE?"未知":"色彩空间 "+value;}}
    private static String colorRangeLabel(int value){switch(value){case C.COLOR_RANGE_FULL:return "全范围";case C.COLOR_RANGE_LIMITED:return "有限范围";default:return value==Format.NO_VALUE?"未知":"范围 "+value;}}
    private static String colorTransferLabel(int value){switch(value){case C.COLOR_TRANSFER_ST2084:return "PQ (ST 2084)";case C.COLOR_TRANSFER_HLG:return "HLG";case C.COLOR_TRANSFER_SDR:return "SDR";default:return value==Format.NO_VALUE?"未知":"传递函数 "+value;}}
    private static String hdrTypeLabel(int value){switch(value){case 1:return "Dolby Vision";case 2:return "HDR10";case 3:return "HLG";case 4:return "HDR10+";default:return "HDR类型 "+value;}}
    private static String audioEncodingLabel(int value){switch(value){case C.ENCODING_AAC_LC:return "AAC";case C.ENCODING_AC3:return "AC-3";case C.ENCODING_E_AC3:return "E-AC-3";case C.ENCODING_E_AC3_JOC:return "E-AC-3 JOC";case C.ENCODING_DTS:return "DTS";case C.ENCODING_DTS_HD:return "DTS-HD";case C.ENCODING_DOLBY_TRUEHD:return "TrueHD";case C.ENCODING_PCM_16BIT:return "PCM 16-bit";case C.ENCODING_PCM_FLOAT:return "PCM float";default:return "编码 "+value;}}
    static int playbackHttpStatus(Throwable error) {
        for(int depth=0;error!=null&&depth<16;depth++) {
            if(error instanceof HttpDataSource.InvalidResponseCodeException)return ((HttpDataSource.InvalidResponseCodeException)error).responseCode;
            Throwable next=error.getCause();if(next==error)break;error=next;
        }
        return 0;
    }
    private static int clampPercent(int value) { return Math.max(0,Math.min(100,value)); }
    private static boolean isPassthroughEncoding(int encoding) {
        return encoding==C.ENCODING_AC3 || encoding==C.ENCODING_E_AC3 || encoding==C.ENCODING_E_AC3_JOC
                || encoding==C.ENCODING_AC4 || encoding==C.ENCODING_DTS || encoding==C.ENCODING_DTS_HD
                || encoding==C.ENCODING_DTS_UHD_P2 || encoding==C.ENCODING_DOLBY_TRUEHD;
    }
    private void applyPlayerVolume(ExoPlayer owner) {
        owner.setVolume(systemPassthrough ? 1f : muted ? 0f : volume);
    }
    private void onAudioTrackInitialized(ExoPlayer owner, AudioSink.AudioTrackConfig config) {
        audioTrackKnown=true;
        systemPassthrough=!config.offload && isPassthroughEncoding(config.encoding);
        audioEncoding=config.encoding;audioOffload=config.offload;audioTunneling=config.tunneling;audioChannelConfig=config.channelConfig;audioSampleRate=config.sampleRate;
        applyPlayerVolume(owner);
        Log.i("FlickMedia3Audio", "track initialized encoding="+config.encoding+" offload="+config.offload
                +" passthrough="+systemPassthrough+" tunneling="+config.tunneling+" channelConfig="+config.channelConfig
                +" sampleRate="+config.sampleRate+" playerVolume="+owner.getVolume()+" savedVolumePercent="+volumePercent);
        updateDiagnostics(owner);
    }
    private void onAudioTrackReleased(ExoPlayer owner, AudioSink.AudioTrackConfig config) {
        Log.i("FlickMedia3Audio", "track released encoding="+config.encoding+" offload="+config.offload
                +" tunneling="+config.tunneling+" channelConfig="+config.channelConfig+" sampleRate="+config.sampleRate);
        audioTrackKnown=false;
        systemPassthrough=false;
        audioEncoding=C.ENCODING_INVALID;audioOffload=false;audioTunneling=false;audioChannelConfig=0;audioSampleRate=0;
        updateDiagnostics(owner);
    }
    private void setVolumePercent(int value, String reason) {
        volumePercent=clampPercent(value);
        volume=volumePercent/100f;
        preferences.edit().putInt(PREF_VOLUME_PERCENT,volumePercent).apply();
        ExoPlayer owner=player;
        if(owner!=null){applyPlayerVolume(owner);Log.i("FlickMedia3Audio", "volume source="+reason+" requestedPercent="+volumePercent+" playerVolume="+owner.getVolume()+" muted="+muted+" audioKnown="+audioTrackKnown+" passthrough="+systemPassthrough);}
        emit("volume",Integer.toString(volumePercent));
    }
    void adjustVolumeByKey(int direction) {
        if(player==null || systemPassthrough)return;
        if(direction>0 && muted)muted=false;
        setVolumePercent(volumePercent+(direction<0?-10:10),"remote-key");
        try { emit("volume-key",new JSONObject().put("volume",volumePercent).put("muted",muted).toString()); }
        catch(Exception ignored) {}
    }
    private void log(String phase,ExoPlayer owner) {
        Log.i("FlickMedia3",phase+" elapsedMs="+(SystemClock.elapsedRealtime()-openedAt)+" positionMs="+owner.getCurrentPosition()+" bufferedMs="+owner.getTotalBufferedDuration());
    }
    private void emit(String event,String detail) {listener.onPlaybackEvent(event,detail,session);}
    private void fitVideo() {
        int w=surfaceFrame.getWidth(),h=surfaceFrame.getHeight();if(w<=0||h<=0||size.width<=0||size.height<=0)return;
        float videoAspect=size.width*size.pixelWidthHeightRatio/size.height,viewAspect=w/(float)h;
        int fitW=w,fitH=h;
        if(videoAspect>viewAspect)fitH=Math.max(1,Math.round(w/videoAspect));
        else fitW=Math.max(1,Math.round(h*videoAspect));
        videoSurface.setLayoutParams(new FrameLayout.LayoutParams(fitW,fitH,Gravity.CENTER));
    }
    private void publishTracks() {
        if(player==null)return;
        try {
            trackChoices.clear();trackTypes.clear();JSONArray result=new JSONArray();int id=0;
            for(Tracks.Group group:player.getCurrentTracks().getGroups()) {
                int type=group.getType();
                for(int i=0;i<group.length;i++) {
                    int key=++id;if(type!=C.TRACK_TYPE_AUDIO&&type!=C.TRACK_TYPE_TEXT&&type!=C.TRACK_TYPE_VIDEO)continue;
                    if(!group.isTrackSupported(i))continue;
                    Format format=group.getTrackFormat(i);trackChoices.put(key,new TrackSelectionOverride(group.getMediaTrackGroup(),i));trackTypes.put(key,type);
                    if(type==C.TRACK_TYPE_VIDEO){
                        androidx.media3.common.ColorInfo color=format.colorInfo;
                        Log.i("FlickMedia3Video", "track selected="+group.isTrackSelected(i)
                                +" mime="+format.sampleMimeType+" codecs="+format.codecs+" size="+format.width+"x"+format.height
                                +" colorSpace="+(color==null?"unknown":color.colorSpace)
                                +" colorRange="+(color==null?"unknown":color.colorRange)
                                +" colorTransfer="+(color==null?"unknown":color.colorTransfer)
                                +" hdrStaticInfo="+(color!=null&&color.hdrStaticInfo!=null));
                    }
                    if(type==C.TRACK_TYPE_AUDIO){
                        Log.i("FlickMedia3Audio", "source audio track selected="+group.isTrackSelected(i)
                                +" mime="+format.sampleMimeType+" codecs="+format.codecs+" channels="+format.channelCount
                                +" sampleRate="+format.sampleRate+" bitrate="+format.bitrate);
                    }
                    result.put(new JSONObject().put("id",key).put("type",type==C.TRACK_TYPE_VIDEO?"video":type==C.TRACK_TYPE_AUDIO?"audio":"sub")
                            .put("title",format.label==null?"":format.label).put("language",format.language==null?"":format.language)
                            .put("width",format.width).put("height",format.height).put("bitrate",format.bitrate)
                            .put("codec",format.sampleMimeType==null?"":format.sampleMimeType).put("image",false)
                            .put("default",(format.selectionFlags&C.SELECTION_FLAG_DEFAULT)!=0).put("forced",(format.selectionFlags&C.SELECTION_FLAG_FORCED)!=0)
                            .put("selected",group.isTrackSelected(i)));
                }
            }
            emit("tracks",result.toString());emit("quality",Integer.toString(qualityId));
        }catch(Exception ignored){}
    }
    void command(String name,String json) {
        if(player==null)return;
        try {
            Object value=new org.json.JSONTokener(json).nextValue();
            if("pause".equals(name)){if(Boolean.TRUE.equals(value))player.pause();else player.play();}
            else if("buffer-status".equals(name))emit("buffer-status",new JSONObject().put("bufferSeconds",Math.max(0,player.getTotalBufferedDuration())/1000d).put("positionSeconds",player.getCurrentPosition()/1000d).toString());
            else if("seek".equals(name))seek(((Number)value).doubleValue());
            else if("speed".equals(name)){float rate=(float)Math.max(.25,Math.min(3,((Number)value).doubleValue()));player.setPlaybackSpeed(rate);emit("speed",Float.toString(rate));}
            else if("volume".equals(name)){setVolumePercent((int)Math.round(((Number)value).doubleValue()),"web-control");}
            else if("mute".equals(name)){muted=Boolean.TRUE.equals(value);player.setVolume(muted?0:volume);emit("muted",Boolean.toString(muted));}
            else if("repeat".equals(name))player.setRepeatMode(Boolean.TRUE.equals(value)?Player.REPEAT_MODE_ONE:Player.REPEAT_MODE_OFF);
            else if("ab-loop".equals(name)){JSONObject loop=(JSONObject)value;loopA=loop.optDouble("a",-1);loopB=loop.optDouble("b",-1);}
            else if("quality".equals(name)) {
                int id=((Number)value).intValue();
                TrackSelectionOverride choice=trackChoices.get(id);
                if(id>=0&&(choice==null||!Integer.valueOf(C.TRACK_TYPE_VIDEO).equals(trackTypes.get(id))))throw new IllegalArgumentException();
                androidx.media3.common.TrackSelectionParameters.Builder prefs=player.getTrackSelectionParameters().buildUpon().clearOverridesOfType(C.TRACK_TYPE_VIDEO);
                if(choice!=null)prefs.setOverrideForType(choice);
                qualityId=id;player.setTrackSelectionParameters(prefs.build());emit("quality",Integer.toString(qualityId));
            }
            else if("audio".equals(name)||"subtitle".equals(name)) {
                boolean text="subtitle".equals(name);int id=text?((JSONObject)value).getInt("id"):((Number)value).intValue();
                int type=text?C.TRACK_TYPE_TEXT:C.TRACK_TYPE_AUDIO;
                androidx.media3.common.TrackSelectionParameters.Builder prefs=player.getTrackSelectionParameters().buildUpon().clearOverridesOfType(type).setTrackTypeDisabled(type,id<0);
                TrackSelectionOverride selected=trackChoices.get(id);if(id>=0&&(selected==null||!Integer.valueOf(type).equals(trackTypes.get(id))))throw new IllegalArgumentException();
                if(selected!=null)prefs.setOverrideForType(selected);
                if(text){subtitleId=id;subtitleToken=((JSONObject)value).optString("token","");emit("subtitle-cue",new JSONObject().put("trackId",id).put("token",subtitleToken).put("text","").toString());}
                player.setTrackSelectionParameters(prefs.build());
            }
        }catch(Exception error){emit("command-error","操作未完成，请重试");}
    }
    void toggle(){if(player!=null){if(player.getPlayWhenReady())player.pause();else player.play();}}
    boolean isActive(){return player!=null;}
    boolean handlesVolumeKeys(){return player!=null&&!systemPassthrough;}
    boolean isAudioTrackKnown(){return audioTrackKnown;}
    boolean isSystemPassthrough(){return player!=null&&audioTrackKnown&&systemPassthrough;}
    void pause(){if(player!=null)player.pause();}
    void seekBy(double seconds){if(player!=null)seek(player.getCurrentPosition()/1000d+seconds);}
    void seekPercent(double percent){if(player!=null&&player.getDuration()>0)seek(player.getDuration()/1000d*Math.max(0,Math.min(100,percent))/100);}
    private void seek(double seconds){if(player!=null&&!Double.isNaN(seconds)&&!Double.isInfinite(seconds)){emit("seeking","");player.seekTo(Math.max(0,(long)(seconds*1000)));}}
    void setBounds(float x,float y,float width,float height,int rw,int rh){FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(Math.max(1,Math.round(width*rw)),Math.max(1,Math.round(height*rh)));p.leftMargin=Math.round(x*rw);p.topMargin=Math.round(y*rh);surfaceFrame.setLayoutParams(p);}
    void capturePoster(String token,NativePlayerController.PosterCallback callback){
        if(player==null||!firstFrame||!session.equals(token)){callback.onCaptured(null);return;}
        if(Build.VERSION.SDK_INT<24){callback.onCaptured(null);return;}
        int width=400,height=Math.max(1,Math.round(width*size.height/Math.max(1,size.width*size.pixelWidthHeightRatio)));
        Bitmap frame=Bitmap.createBitmap(width,height,Bitmap.Config.ARGB_8888);
        try{
            PixelCopy.request(videoSurface,frame,result->{
                if(result==PixelCopy.SUCCESS&&player!=null&&session.equals(token))callback.onCaptured(frame);
                else{frame.recycle();callback.onCaptured(null);}
            },main);
        }catch(RuntimeException error){frame.recycle();callback.onCaptured(null);}
    }
    private void closePlayer(){main.removeCallbacks(ticker);surfaceFrame.setVisibility(View.INVISIBLE);ExoPlayer old=player;player=null;if(old!=null){old.clearVideoSurfaceView(videoSurface);old.release();}recreateVideoSurface();trackChoices.clear();trackTypes.clear();}
    void close(){closePlayer();session="";subtitleToken="";subtitleId=-1;firstFrame=false;loopA=-1;loopB=-1;audioTrackKnown=false;systemPassthrough=false;sourceFormat="";sourceHdrHint=false;videoDecoder="";lastError="";audioEncoding=C.ENCODING_INVALID;audioOffload=false;audioTunneling=false;audioChannelConfig=0;audioSampleRate=0;diagnosticsJson="{\"available\":false}";}
}

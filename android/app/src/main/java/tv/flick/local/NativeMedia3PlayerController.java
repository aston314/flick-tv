package tv.flick.local;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Matrix;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;
import android.view.TextureView;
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
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.exoplayer.DefaultLoadControl;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.HashMap;
import java.util.Iterator;
import java.util.Map;

/** Media3 video/audio only. Focus, controls and text captions stay in WebView. */
final class NativeMedia3PlayerController {
    private final Context context;
    private final TextureView texture;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final NativeMpvPlayerController.Listener listener;
    private final Map<Integer, TrackSelectionOverride> trackChoices = new HashMap<>();
    private final Map<Integer, Integer> trackTypes = new HashMap<>();
    private int qualityId = -1;
    private ExoPlayer player;
    private String session = "", subtitleToken = "";
    private int subtitleId = -1;
    private long openedAt;
    private boolean firstFrame, muted;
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
            main.postDelayed(this, 250);
        }
    };

    NativeMedia3PlayerController(Context context, FrameLayout root, NativeMpvPlayerController.Listener listener) {
        this.context = context.getApplicationContext(); this.listener = listener;
        texture = new TextureView(context); texture.setOpaque(false); texture.setAlpha(0f); texture.setVisibility(View.INVISIBLE);
        texture.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob) -> fitVideo());
        root.addView(texture,0,new FrameLayout.LayoutParams(-1,-1));
    }
    void open(String url, String token, double position, JSONObject options) {
        close(); session=token; openedAt=SystemClock.elapsedRealtime(); firstFrame=false; size=VideoSize.UNKNOWN; qualityId=-1;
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
            // Size takes priority over duration: no SimpleCache or disk writer.
            DefaultLoadControl load = new DefaultLoadControl.Builder()
                    .setBufferDurationsMsForStreaming(15000,45000,1500,4000)
                    .setTargetBufferBytes(32*1024*1024)
                    .setPrioritizeTimeOverSizeThresholdsForStreaming(false)
                    .setBackBuffer(5000,false).build();
            ExoPlayer owner = new ExoPlayer.Builder(context)
                    .setMediaSourceFactory(new DefaultMediaSourceFactory(http))
                    .setLoadControl(load).setAudioAttributes(AudioAttributes.DEFAULT,true)
                    .setHandleAudioBecomingNoisy(true).build();
            player=owner;
            owner.setTrackSelectionParameters(owner.getTrackSelectionParameters().buildUpon().setTrackTypeDisabled(C.TRACK_TYPE_TEXT,true).build());
            owner.addListener(new Player.Listener() {
                private boolean current() { return player==owner; }
                @Override public void onPlaybackStateChanged(int state) {
                    if (!current()) return;
                    if (state==Player.STATE_BUFFERING) { emit("buffering",""); log("buffering",owner); }
                    else if (state==Player.STATE_READY) {
                        emit("cache-ready",""); emit(owner.getPlayWhenReady()?"playing":"paused",""); log("ready",owner);
                    } else if (state==Player.STATE_ENDED) emit("ended","");
                }
                @Override public void onPlayWhenReadyChanged(boolean ready,int reason) { if(current()) emit(ready?"playing":"paused",""); }
                @Override public void onRenderedFirstFrame() {
                    if(current()&&!firstFrame){firstFrame=true;texture.setAlpha(1f);emit("first-frame","");log("first-frame",owner);}
                }
                @Override public void onPlayerError(PlaybackException error) {
                    if(current()){emit("failed","在线视频播放失败（"+error.getErrorCodeName()+"）");log("error:"+error.getErrorCodeName(),owner);}
                }
                @Override public void onVideoSizeChanged(VideoSize videoSize) {
                    if(!current())return;size=videoSize;fitVideo();
                    try {emit("video-size",new JSONObject().put("width",size.width).put("height",size.height).toString());}catch(Exception ignored){}
                }
                @Override public void onTracksChanged(Tracks tracks) { if(current()) publishTracks(); }
                @Override public void onTrackSelectionParametersChanged(androidx.media3.common.TrackSelectionParameters parameters) { if(current()) publishTracks(); }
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
            MediaItem.Builder item=new MediaItem.Builder().setUri(url);
            if("hls".equals(options.optString("format")))item.setMimeType(MimeTypes.APPLICATION_M3U8);
            // Keep the surface attached for decoding, but conceal any frame
            // retained by TextureView until this owner presents its first frame.
            texture.setAlpha(0f); texture.setVisibility(View.VISIBLE); owner.setVideoTextureView(texture);
            owner.setMediaItem(item.build(),Math.max(0,(long)(position*1000)));
            owner.setVolume(muted?0:volume);emit("preparing","");emit("chapters","[]");owner.prepare();owner.play();
            main.post(ticker);
        } catch(Exception error) {emit("failed","Media3 初始化失败："+error.getClass().getSimpleName());closePlayer();}
    }
    private void log(String phase,ExoPlayer owner) {
        Log.i("FlickMedia3",phase+" elapsedMs="+(SystemClock.elapsedRealtime()-openedAt)+" positionMs="+owner.getCurrentPosition()+" bufferedMs="+owner.getTotalBufferedDuration());
    }
    private void emit(String event,String detail) {listener.onPlaybackEvent(event,detail,session);}
    private void fitVideo() {
        int w=texture.getWidth(),h=texture.getHeight();if(w<=0||h<=0||size.width<=0||size.height<=0)return;
        float videoAspect=size.width*size.pixelWidthHeightRatio/size.height,viewAspect=w/(float)h;
        Matrix matrix=new Matrix();matrix.setScale(videoAspect>viewAspect?1:videoAspect/viewAspect,videoAspect>viewAspect?viewAspect/videoAspect:1,w/2f,h/2f);texture.setTransform(matrix);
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
            else if("seek".equals(name))seek(((Number)value).doubleValue());
            else if("speed".equals(name)){float rate=(float)Math.max(.25,Math.min(3,((Number)value).doubleValue()));player.setPlaybackSpeed(rate);emit("speed",Float.toString(rate));}
            else if("volume".equals(name)){volume=(float)Math.max(0,Math.min(100,((Number)value).doubleValue()))/100;player.setVolume(muted?0:volume);emit("volume",Float.toString(volume*100));}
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
    void pause(){if(player!=null)player.pause();}
    void seekBy(double seconds){if(player!=null)seek(player.getCurrentPosition()/1000d+seconds);}
    void seekPercent(double percent){if(player!=null&&player.getDuration()>0)seek(player.getDuration()/1000d*Math.max(0,Math.min(100,percent))/100);}
    private void seek(double seconds){if(player!=null&&!Double.isNaN(seconds)&&!Double.isInfinite(seconds)){emit("seeking","");player.seekTo(Math.max(0,(long)(seconds*1000)));}}
    void setBounds(float x,float y,float width,float height,int rw,int rh){FrameLayout.LayoutParams p=new FrameLayout.LayoutParams(Math.max(1,Math.round(width*rw)),Math.max(1,Math.round(height*rh)));p.leftMargin=Math.round(x*rw);p.topMargin=Math.round(y*rh);texture.setLayoutParams(p);}
    Bitmap capturePoster(String token){if(player==null||!firstFrame||!session.equals(token)||!texture.isAvailable())return null;return texture.getBitmap(400,Math.max(1,Math.round(400f*size.height/Math.max(1,size.width))));}
    private void closePlayer(){texture.setAlpha(0f);main.removeCallbacks(ticker);ExoPlayer old=player;player=null;if(old!=null){old.clearVideoTextureView(texture);old.release();}texture.setVisibility(View.INVISIBLE);trackChoices.clear();trackTypes.clear();}
    void close(){closePlayer();session="";subtitleToken="";subtitleId=-1;firstFrame=false;loopA=-1;loopB=-1;}
}

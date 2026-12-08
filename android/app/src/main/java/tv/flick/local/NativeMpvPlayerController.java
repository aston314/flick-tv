package tv.flick.local;

import android.content.Context;
import android.graphics.SurfaceTexture;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Surface;
import android.view.TextureView;
import android.widget.FrameLayout;
import org.json.JSONArray;
import org.json.JSONObject;
import is.xyz.mpv.MPVLib;

/** Android output adapter. Behavior and controls live in the shared WebView. */
final class NativeMpvPlayerController {
    interface Listener { void onPlaybackEvent(String event, String detail, String session); }
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Listener listener;
    private final TextureView texture;
    private Surface surface;
    private volatile boolean initialized, destroyed, active, fileLoaded, videoConfigured;
    private volatile String session = "", expectedUrl = "";
    private String pendingUrl;
    private boolean firstFrame;
    private double startAt;
    private Runnable pendingStopCallback;
    private Runnable pendingStopFallback;
    private volatile String lastError = "";
    private String subtitleText = "";
    private String secondarySubtitleText = "";
    private volatile String subtitleToken = "";

    private final MPVLib.EventObserver observer = new MPVLib.EventObserver() {
        @Override public void eventProperty(String property) {}
        @Override public void eventProperty(String property, long value) {
            if ("track-list/count".equals(property) || "chapter-list/count".equals(property)) publishMetadata();
        }
        @Override public void eventProperty(String property, boolean value) {
            if (!active || !fileLoaded) return;
            if ("pause".equals(property)) emit(value ? "paused" : "playing", "");
            else if ("paused-for-cache".equals(property)) emit(value ? "buffering" : "cache-ready", "");
            else if ("eof-reached".equals(property) && value) emit("ended", "");
            else if ("mute".equals(property)) emit("muted", Boolean.toString(value));
        }
        @Override public void eventProperty(String property, String value) {
            if (!active || !fileLoaded) return;
            if ("sub-text".equals(property)) {
                requestSubtitleCue();
            } else if ("secondary-sub-text".equals(property)) {
                requestSubtitleCue();
            }
        }
        @Override public void eventProperty(String property, double value) {
            if (!active || !fileLoaded) return;
            if ("time-pos".equals(property)) emit("time", Double.toString(value));
            else if ("duration".equals(property) || "speed".equals(property) || "volume".equals(property)) emit(property, Double.toString(value));
            else if ("sub-start".equals(property) || "sub-end".equals(property)) requestSubtitleCue();
        }
        @Override public void event(int eventId) {
            if (!initialized) return;
            if (eventId == MPVLib.MpvEvent.MPV_EVENT_END_FILE) {
                finishPendingStop();
                if (!active) return;
            }
            if (!active) return;
            if (eventId == MPVLib.MpvEvent.MPV_EVENT_FILE_LOADED) {
                String path = MPVLib.getPropertyString("path");
                if (path == null || !path.equals(expectedUrl)) return;
                fileLoaded = true;
                subtitleText = "";
                secondarySubtitleText = "";
                publishMetadata();
                Double duration = MPVLib.getPropertyDouble("duration");
                if (duration != null) emit("duration", duration.toString());
                Boolean paused = MPVLib.getPropertyBoolean("pause");
                emit(Boolean.TRUE.equals(paused) ? "paused" : "playing", "");
            } else if (eventId == MPVLib.MpvEvent.MPV_EVENT_VIDEO_RECONFIG && fileLoaded) {
                videoConfigured = true;
                publishVideoSize();
            } else if (eventId == MPVLib.MpvEvent.MPV_EVENT_SEEK && fileLoaded) emit("seeking", "");
            else if (eventId == MPVLib.MpvEvent.MPV_EVENT_PLAYBACK_RESTART && fileLoaded) {
                videoConfigured = true;
                emit("cache-ready", "");
            } else if (eventId == MPVLib.MpvEvent.MPV_EVENT_END_FILE) {
                // stop/replacement also emits END_FILE. Only EOF means a
                // completed episode; an open/decode failure must not auto-next.
                if (Boolean.TRUE.equals(MPVLib.getPropertyBoolean("eof-reached"))) emit("ended", "");
                else if (!lastError.isEmpty()) emit("failed", lastError);
            }
        }
        @Override public void logMessage(String prefix, int level, String text) {
            if (!active || text == null) return;
            if (level <= 20) lastError = text.trim();
            if (level <= 30) Log.w("FlickMPV", prefix + ": " + text.trim());
        }
    };

    NativeMpvPlayerController(Context context, FrameLayout root, Listener listener) {
        this.listener = listener;
        texture = new TextureView(context);
        texture.setOpaque(false);
        texture.setVisibility(TextureView.INVISIBLE);
        texture.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override public void onSurfaceTextureAvailable(SurfaceTexture value, int width, int height) {
                surface = new Surface(value);
                if (initialized) { attach(width, height); loadPending(); }
            }
            @Override public void onSurfaceTextureSizeChanged(SurfaceTexture value, int width, int height) {
                if (initialized) MPVLib.setPropertyString("android-surface-size", width + "x" + height);
            }
            @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture value) {
                if (initialized) {
                    MPVLib.setPropertyString("vo", "null");
                    MPVLib.setPropertyString("force-window", "no");
                    MPVLib.detachSurface();
                }
                if (surface != null) { surface.release(); surface = null; }
                return true;
            }
            @Override public void onSurfaceTextureUpdated(SurfaceTexture value) {
                // Metadata and a ticking audio clock do not prove video. Wait
                // for an actual texture update after this file's video setup.
                if (active && fileLoaded && videoConfigured && !firstFrame) {
                    firstFrame = true;
                    emit("first-frame", "");
                }
            }
        });
        root.addView(texture, 0, new FrameLayout.LayoutParams(-1, -1));
    }
    private void attach(int width, int height) {
        MPVLib.attachSurface(surface);
        MPVLib.setPropertyString("force-window", "yes");
        MPVLib.setPropertyString("vo", "gpu");
        MPVLib.setPropertyString("android-surface-size", width + "x" + height);
    }
    private void initialize() {
        if (initialized || destroyed) return;
        MPVLib.create(texture.getContext().getApplicationContext());
        MPVLib.setOptionString("config", "no");
        MPVLib.setOptionString("terminal", "no");
        MPVLib.setOptionString("msg-level", "all=warn");
        MPVLib.setOptionString("vo", "gpu");
        MPVLib.setOptionString("gpu-api", "opengl");
        MPVLib.setOptionString("hwdec", "auto-safe");
        MPVLib.setOptionString("osd-level", "0");
        MPVLib.setOptionString("sub-auto", "no");
        // libmpv parses the selected subtitle track and exposes sub-text, but
        // the visible subtitle surface belongs to the WebView.
        MPVLib.setOptionString("sub-visibility", "no");
        MPVLib.setOptionString("sid", "no");
        MPVLib.setOptionString("secondary-sid", "no");
        MPVLib.setOptionString("cache", "no");
        MPVLib.setOptionString("force-window", "no");
        MPVLib.setOptionString("idle", "yes");
        MPVLib.setOptionString("keep-open", "yes");
        MPVLib.init();
        MPVLib.addObserver(observer);
        for (String property : new String[]{"time-pos", "duration", "speed", "volume", "sub-start", "sub-end"}) MPVLib.observeProperty(property, MPVLib.MpvFormat.MPV_FORMAT_DOUBLE);
        for (String property : new String[]{"pause", "paused-for-cache", "eof-reached", "mute"}) MPVLib.observeProperty(property, MPVLib.MpvFormat.MPV_FORMAT_FLAG);
        for (String property : new String[]{"track-list/count", "chapter-list/count"}) MPVLib.observeProperty(property, MPVLib.MpvFormat.MPV_FORMAT_INT64);
        for (String property : new String[]{"sub-text", "secondary-sub-text"}) MPVLib.observeProperty(property, MPVLib.MpvFormat.MPV_FORMAT_STRING);
        initialized = true;
        if (surface != null) attach(texture.getWidth(), texture.getHeight());
    }
    void open(String url, String title, String token, double position) {
        main.post(() -> {
            if (destroyed) return;
            try {
                active = false;
                initialize();
                MPVLib.command(new String[]{"stop"});
                session = token; expectedUrl = url; pendingUrl = url;
                subtitleToken = "";
                startAt = Math.max(0, position); firstFrame = false; fileLoaded = false; videoConfigured = false; lastError = "";
                MPVLib.setPropertyString("ab-loop-a", "no"); MPVLib.setPropertyString("ab-loop-b", "no");
                MPVLib.setPropertyString("loop-file", "no"); MPVLib.setPropertyDouble("speed", 1);
                MPVLib.setPropertyBoolean("pause", false);
                active = true; texture.setVisibility(TextureView.VISIBLE); loadPending();
            } catch (RuntimeException | UnsatisfiedLinkError error) {
                active = true; session = token; emit("failed", "播放器初始化失败：" + error.getClass().getSimpleName());
            }
        });
    }
    private void loadPending() {
        if (!initialized || surface == null || pendingUrl == null) return;
        String url = pendingUrl; pendingUrl = null;
        // Give the demuxer its resume time before opening. Seeking only after
        // FILE_LOADED first pulled opening video frames despite target prebuffer.
        MPVLib.setPropertyString("start", startAt > 0 ? Double.toString(startAt) : "none");
        startAt = 0;
        emit("preparing", ""); MPVLib.command(new String[]{"loadfile", url, "replace"});
    }
    void toggle() { main.post(() -> { if (initialized && active) MPVLib.command(new String[]{"cycle", "pause"}); }); }
    void seekBy(double seconds) { main.post(() -> { if (initialized && active) MPVLib.command(new String[]{"seek", Double.toString(seconds), "relative+exact"}); }); }
    void seekPercent(double percent) { main.post(() -> { if (initialized && active) MPVLib.setPropertyDouble("percent-pos", Math.max(0, Math.min(100, percent))); }); }
    void pause() { main.post(() -> { if (initialized && active) MPVLib.setPropertyBoolean("pause", true); }); }
    void command(String name, String json) {
        main.post(() -> {
            if (!initialized || !active) return;
            try {
                Object value = new org.json.JSONTokener(json).nextValue();
                if ("speed".equals(name)) MPVLib.setPropertyDouble("speed", clamp(((Number)value).doubleValue(), .25, 3));
                else if ("volume".equals(name)) MPVLib.setPropertyDouble("volume", clamp(((Number)value).doubleValue(), 0, 100));
                else if ("mute".equals(name) || "pause".equals(name)) MPVLib.setPropertyBoolean(name, (Boolean)value);
                else if ("audio".equals(name)) { MPVLib.setPropertyInt("aid", ((Number)value).intValue()); publishMetadata(); }
                else if ("subtitle-buffer".equals(name)) publishSubtitleBuffer();
                else if ("buffer-status".equals(name)) {
                    // Read once on demand; do not observe per-packet cache events.
                    try {
                        Double seconds = MPVLib.getPropertyDouble("demuxer-cache-duration");
                        Double position = MPVLib.getPropertyDouble("time-pos");
                        JSONObject status = new JSONObject();
                        if (seconds != null && !Double.isNaN(seconds) && !Double.isInfinite(seconds) && seconds >= 0)
                            status.put("bufferSeconds", seconds);
                        if (position != null) status.put("positionSeconds", position);
                        emit("buffer-status", status.toString());
                    } catch (Exception ignored) { /* Optional telemetry must not interrupt playback. */ }
                }
                else if ("subtitle".equals(name)) {
                    JSONObject selection = value instanceof JSONObject ? (JSONObject)value : new JSONObject().put("id", ((Number)value).intValue()).put("image", false);
                    int id = selection.getInt("id");
                    boolean image = selection.optBoolean("image", false);
                    subtitleToken = selection.optString("token", "");
                    if (id < 0) {
                        MPVLib.setPropertyString("sid", "no");
                        MPVLib.setPropertyBoolean("sub-visibility", false);
                    } else {
                        MPVLib.setPropertyInt("sid", id);
                        // PGS and other bitmap tracks cannot be converted to
                        // text cues. Let libmpv composite those image subtitles
                        // into its video surface; text tracks remain in WebView.
                        MPVLib.setPropertyBoolean("sub-visibility", image);
                    }
                    subtitleText = "";
                    secondarySubtitleText = "";
                    // Selection can precede the decoder's first new cue. Clear
                    // explicitly instead of relabelling its old text as new.
                    emit("subtitle-cue", new JSONObject().put("text", "").put("secondary", "")
                            .put("trackId", id).put("token", subtitleToken).toString());
                    // The shared UI already owns the selected row. Changing
                    // sid does not change the track inventory or chapters;
                    // rereading them here blocks the Android UI thread with
                    // hundreds of synchronous libmpv calls on multi-track files.
                }
                else if ("seek".equals(name)) MPVLib.command(new String[]{"seek", Double.toString(Math.max(0, ((Number)value).doubleValue())), "absolute+exact"});
                else if ("repeat".equals(name)) MPVLib.setPropertyString("loop-file", Boolean.TRUE.equals(value) ? "inf" : "no");
                else if ("ab-loop".equals(name)) {
                    JSONObject loop = (JSONObject)value;
                    MPVLib.setPropertyString("ab-loop-a", loop.isNull("a") ? "no" : Double.toString(loop.getDouble("a")));
                    MPVLib.setPropertyString("ab-loop-b", loop.isNull("b") ? "no" : Double.toString(loop.getDouble("b")));
                }
            } catch (Exception error) { emit("command-error", "操作未完成，请重试"); }
        });
    }
    private static double clamp(double value, double min, double max) { return Double.isNaN(value) || Double.isInfinite(value) ? min : Math.max(min, Math.min(max, value)); }
    void setBounds(float x, float y, float width, float height, int rootWidth, int rootHeight) {
        main.post(() -> {
            FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(Math.max(1, Math.round(width * rootWidth)), Math.max(1, Math.round(height * rootHeight)));
            params.leftMargin = Math.round(x * rootWidth); params.topMargin = Math.round(y * rootHeight); texture.setLayoutParams(params);
        });
    }
    Bitmap capturePoster(String token) {
        if (!active || !firstFrame || !token.equals(session) || !texture.isAvailable()) return null;
        int width = 400, height = Math.max(1, Math.min(400, Math.round(400f * texture.getHeight() / Math.max(1, texture.getWidth()))));
        Bitmap frame = texture.getBitmap(width, height);
        if (frame == null) return null;
        Integer videoWidth = MPVLib.getPropertyInt("video-params/w"), videoHeight = MPVLib.getPropertyInt("video-params/h");
        if (videoWidth != null && videoHeight != null && videoWidth > 0 && videoHeight > 0) {
            float aspect = videoWidth / (float)videoHeight;
            int cropWidth = Math.max(1, Math.min(width, Math.round(height * aspect)));
            int cropHeight = Math.max(1, Math.min(height, Math.round(width / aspect)));
            Bitmap cropped = Bitmap.createBitmap(frame, (width - cropWidth) / 2, (height - cropHeight) / 2, cropWidth, cropHeight);
            if (cropped != frame) { frame.recycle(); frame = cropped; }
        }
        long light = 0; int count = 0;
        for (int y = 0; y < frame.getHeight(); y += 8) for (int x = 0; x < frame.getWidth(); x += 8) {
            int pixel = frame.getPixel(x,y); light += ((pixel >> 16) & 255) + ((pixel >> 8) & 255) + (pixel & 255); count++;
        }
        if (count == 0 || light / (3 * count) < 12) { frame.recycle(); return null; }
        return frame;
    }
    private void publishVideoSize() {
        try {
            Integer width = MPVLib.getPropertyInt("video-params/w"), height = MPVLib.getPropertyInt("video-params/h");
            if (width != null && height != null) emit("video-size", new JSONObject().put("width", width).put("height", height).toString());
        } catch (Exception ignored) {}
    }
    private void publishMetadata() {
        if (!initialized || !active || !fileLoaded) return;
        try {
            JSONArray tracks = new JSONArray(), chapters = new JSONArray();
            Integer count = MPVLib.getPropertyInt("track-list/count");
            for (int i = 0; count != null && i < Math.min(128, count); i++) {
                String base = "track-list/" + i + "/";
                String type = MPVLib.getPropertyString(base + "type");
                if (!"audio".equals(type) && !"sub".equals(type)) continue;
                String codec = MPVLib.getPropertyString(base + "codec");
                Integer sourceId = MPVLib.getPropertyInt(base + "src-id");
                tracks.put(new JSONObject().put("id", MPVLib.getPropertyInt(base + "id"))
                        .put("sourceId", sourceId != null && sourceId > 0 ? sourceId : 0)
                        .put("type", type)
                        .put("title", MPVLib.getPropertyString(base + "title"))
                        .put("language", MPVLib.getPropertyString(base + "lang"))
                        .put("codec", codec)
                        .put("image", "sub".equals(type) && isBitmapSubtitle(codec))
                        .put("forced", MPVLib.getPropertyBoolean(base + "forced"))
                        .put("hearingImpaired", MPVLib.getPropertyBoolean(base + "hearing-impaired"))
                        .put("default", MPVLib.getPropertyBoolean(base + "default"))
                        .put("selected", MPVLib.getPropertyBoolean(base + "selected")));
            }
            count = MPVLib.getPropertyInt("chapter-list/count");
            for (int i = 0; count != null && i < Math.min(1000, count); i++) {
                String base = "chapter-list/" + i + "/";
                chapters.put(new JSONObject().put("title", MPVLib.getPropertyString(base + "title")).put("time", MPVLib.getPropertyDouble(base + "time")));
            }
            emit("tracks", tracks.toString()); emit("chapters", chapters.toString()); publishVideoSize();
        } catch (Exception error) { Log.w("FlickMPV", "Could not read track metadata", error); }
    }
    private static boolean isBitmapSubtitle(String codec) {
        if (codec == null) return false;
        String value = codec.toLowerCase(java.util.Locale.ROOT);
        return value.contains("pgs") || value.contains("dvd_subtitle") || value.contains("dvb_subtitle")
                || value.contains("vobsub") || value.contains("xsub") || value.contains("hdmv");
    }
    private void requestSubtitleCue() {
        final String token = subtitleToken;
        main.post(() -> { if (token.equals(subtitleToken)) publishSubtitleCue(); });
    }
    private void publishSubtitleCue() {
        if (!initialized || !active || !fileLoaded) return;
        try {
            // Read a fresh snapshot, not a queued old track's property value.
            subtitleText = MPVLib.getPropertyString("sub-text");
            secondarySubtitleText = MPVLib.getPropertyString("secondary-sub-text");
            JSONObject cue = new JSONObject()
                    .put("text", subtitleText == null ? "" : subtitleText)
                    .put("secondary", secondarySubtitleText == null ? "" : secondarySubtitleText)
                    .put("token", subtitleToken)
                    .put("trackId", MPVLib.getPropertyInt("sid"));
            Double start = MPVLib.getPropertyDouble("sub-start"), end = MPVLib.getPropertyDouble("sub-end");
            if (start != null && end != null && !Double.isNaN(start) && !Double.isInfinite(start) && !Double.isNaN(end) && !Double.isInfinite(end) && end > start) {
                cue.put("start", start).put("end", end);
            }
            emit("subtitle-cue", cue.toString());
        } catch (Exception error) { Log.w("FlickMPV", "Could not publish subtitle cue", error); }
    }
    private void publishSubtitleBuffer() {
        if (!initialized || !active || !fileLoaded) return;
        try {
            // MPV_FORMAT_STRING serializes this NODE property as JSON. It only
            // describes text already demuxed by MPV; no extraction or disk job.
            String raw = MPVLib.getPropertyString("sub-lines");
            if (raw == null || raw.length() > 2 * 1024 * 1024) return;
            Double position = MPVLib.getPropertyDouble("time-pos");
            if (position == null) return;
            JSONArray source = new JSONArray(raw), cues = new JSONArray();
            for (int i = 0; i < source.length() && cues.length() < 256; i++) {
                JSONObject cue = source.optJSONObject(i);
                if (cue == null) continue;
                double start = cue.optDouble("start", Double.NaN), end = cue.optDouble("end", Double.NaN);
                String text = cue.optString("text", "");
                if (Double.isNaN(start) || Double.isNaN(end) || end <= start || end < position - 15 || start > position + 90 || text.isEmpty() || text.length() > 2200) continue;
                cues.put(new JSONObject().put("start", start).put("end", end).put("text", text));
            }
            emit("subtitle-buffer", new JSONObject().put("trackId", MPVLib.getPropertyInt("sid")).put("token", subtitleToken).put("cues", cues).toString());
        } catch (Exception ignored) { /* Older MPV: timed live cues remain available. */ }
    }
    void close() {
        close(null);
    }
    void close(Runnable afterStop) {
        main.post(() -> {
            if (pendingStopFallback != null) main.removeCallbacks(pendingStopFallback);
            pendingStopCallback = afterStop;
            active = false; fileLoaded = false; firstFrame = false; pendingUrl = null; session = "";
            subtitleToken = "";
            subtitleText = ""; secondarySubtitleText = "";
            if (initialized) {
                MPVLib.command(new String[]{"stop"});
                pendingStopFallback = this::finishPendingStop;
                main.postDelayed(pendingStopFallback, 750);
            } else finishPendingStop();
            texture.setVisibility(TextureView.INVISIBLE);
        });
    }
    private void finishPendingStop() {
        Runnable callback = pendingStopCallback;
        if (callback == null) return;
        pendingStopCallback = null;
        if (pendingStopFallback != null) main.removeCallbacks(pendingStopFallback);
        pendingStopFallback = null;
        main.post(callback);
    }
    void destroy() {
        main.post(() -> {
            if (destroyed) return;
            destroyed = true; active = false; pendingUrl = null;
            if (initialized) {
                try { MPVLib.removeObserver(observer); if (surface != null) MPVLib.detachSurface(); MPVLib.destroy(); }
                catch (RuntimeException error) { Log.w("FlickTV", "libmpv destroy failed", error); }
                initialized = false;
            }
            if (surface != null) { surface.release(); surface = null; }
        });
    }
    private void emit(String event, String detail) {
        final String token = session;
        main.post(() -> { if (!destroyed && active && token.equals(session)) listener.onPlaybackEvent(event, detail, token); });
    }
}

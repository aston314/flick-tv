package tv.flick.local;

import android.content.Context;
import android.graphics.SurfaceTexture;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.Surface;
import android.view.TextureView;
import android.widget.FrameLayout;

import is.xyz.mpv.MPVLib;

/**
 * Real libmpv boundary for Android.
 *
 * MPV owns video/audio/clock. WebView owns controls and subtitle rendering.
 * Native subtitle tracks are disabled so translated and bilingual subtitles
 * remain entirely in the WebView overlay.
 */
final class NativeMpvPlayerController {
    interface Listener {
        void onPlaybackEvent(String event, String detail);
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Listener listener;
    private final TextureView textureView;
    private Surface surface;
    private String pendingUrl;
    private boolean initialized;
    private boolean destroyed;

    private final MPVLib.EventObserver observer = new MPVLib.EventObserver() {
        @Override public void eventProperty(String property) {
            if ("eof-reached".equals(property)) emit("ended", "");
        }

        @Override public void eventProperty(String property, long value) {}

        @Override public void eventProperty(String property, boolean value) {
            if ("pause".equals(property)) emit(value ? "paused" : "playing", "");
            else if ("paused-for-cache".equals(property)) emit(value ? "buffering" : "playing", "");
            else if ("eof-reached".equals(property) && value) emit("ended", "");
        }

        @Override public void eventProperty(String property, String value) {}

        @Override public void eventProperty(String property, double value) {
            if ("time-pos".equals(property)) emit("time", Double.toString(value));
            else if ("duration".equals(property)) emit("duration", Double.toString(value));
        }

        @Override public void event(int eventId) {
            if (eventId == MPVLib.MpvEvent.MPV_EVENT_VIDEO_RECONFIG
                    || eventId == MPVLib.MpvEvent.MPV_EVENT_PLAYBACK_RESTART) {
                emit("first-frame", "");
            } else if (eventId == MPVLib.MpvEvent.MPV_EVENT_END_FILE) {
                emit("ended", "");
            } else if (eventId == MPVLib.MpvEvent.MPV_EVENT_START_FILE) {
                emit("preparing", "");
            }
        }
    };

    NativeMpvPlayerController(Context context, FrameLayout root, Listener listener) {
        this.listener = listener;
        textureView = new TextureView(context);
        textureView.setOpaque(false);
        textureView.setVisibility(TextureView.INVISIBLE);
        textureView.setSurfaceTextureListener(new TextureView.SurfaceTextureListener() {
            @Override public void onSurfaceTextureAvailable(SurfaceTexture texture, int width, int height) {
                surface = new Surface(texture);
                if (initialized) {
                    MPVLib.attachSurface(surface);
                    MPVLib.setOptionString("force-window", "yes");
                    MPVLib.setPropertyString("vo", "gpu");
                    MPVLib.setPropertyString("android-surface-size", width + "x" + height);
                    loadPending();
                }
            }

            @Override public void onSurfaceTextureSizeChanged(SurfaceTexture texture, int width, int height) {
                if (initialized) MPVLib.setPropertyString("android-surface-size", width + "x" + height);
            }

            @Override public boolean onSurfaceTextureDestroyed(SurfaceTexture texture) {
                if (initialized) {
                    MPVLib.setPropertyString("vo", "null");
                    MPVLib.setOptionString("force-window", "no");
                    MPVLib.detachSurface();
                }
                if (surface != null) {
                    surface.release();
                    surface = null;
                }
                return true;
            }

            @Override public void onSurfaceTextureUpdated(SurfaceTexture texture) {}
        });
        root.addView(textureView, 0, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT));
    }

    private void initialize() {
        if (initialized || destroyed) return;
        MPVLib.create(textureView.getContext().getApplicationContext());
        MPVLib.setOptionString("config", "no");
        MPVLib.setOptionString("terminal", "no");
        MPVLib.setOptionString("msg-level", "all=warn");
        MPVLib.setOptionString("vo", "gpu");
        MPVLib.setOptionString("gpu-api", "opengl");
        MPVLib.setOptionString("hwdec", "auto-safe");
        MPVLib.setOptionString("osd-level", "0");
        MPVLib.setOptionString("sub-auto", "no");
        MPVLib.setOptionString("sid", "no");
        MPVLib.setOptionString("force-window", "no");
        MPVLib.setOptionString("idle", "once");
        MPVLib.setOptionString("keep-open", "yes");
        MPVLib.init();
        MPVLib.addObserver(observer);
        MPVLib.observeProperty("time-pos", MPVLib.MpvFormat.MPV_FORMAT_DOUBLE);
        MPVLib.observeProperty("duration", MPVLib.MpvFormat.MPV_FORMAT_DOUBLE);
        MPVLib.observeProperty("pause", MPVLib.MpvFormat.MPV_FORMAT_FLAG);
        MPVLib.observeProperty("paused-for-cache", MPVLib.MpvFormat.MPV_FORMAT_FLAG);
        MPVLib.observeProperty("eof-reached", MPVLib.MpvFormat.MPV_FORMAT_FLAG);
        initialized = true;
        if (surface != null) {
            MPVLib.attachSurface(surface);
            MPVLib.setOptionString("force-window", "yes");
            MPVLib.setPropertyString("vo", "gpu");
            loadPending();
        }
    }

    void open(String url, String title) {
        if (destroyed) return;
        main.post(() -> {
            initialize();
            textureView.setVisibility(TextureView.VISIBLE);
            pendingUrl = url;
            loadPending();
        });
    }

    private void loadPending() {
        if (!initialized || surface == null || pendingUrl == null) return;
        String url = pendingUrl;
        pendingUrl = null;
        emit("preparing", "");
        MPVLib.command(new String[]{"stop"});
        MPVLib.command(new String[]{"loadfile", url, "replace"});
    }

    void toggle() {
        main.post(() -> {
            if (initialized) MPVLib.command(new String[]{"cycle", "pause"});
        });
    }

    void seekBy(double seconds) {
        main.post(() -> {
            if (initialized) MPVLib.command(new String[]{"seek", Double.toString(seconds), "relative", "exact"});
        });
    }

    void seekPercent(double percent) {
        main.post(() -> {
            if (initialized) MPVLib.setPropertyDouble("percent-pos", percent);
        });
    }

    void pause() {
        main.post(() -> {
            if (initialized) MPVLib.setPropertyBoolean("pause", true);
        });
    }

    void close() {
        main.post(() -> {
            pendingUrl = null;
            if (initialized) MPVLib.command(new String[]{"stop"});
            textureView.setVisibility(TextureView.INVISIBLE);
            emit("closed", "");
        });
    }

    void destroy() {
        main.post(() -> {
            if (destroyed) return;
            destroyed = true;
            pendingUrl = null;
            if (initialized) {
                try {
                    MPVLib.removeObserver(observer);
                    if (surface != null) MPVLib.detachSurface();
                    MPVLib.destroy();
                } catch (RuntimeException error) {
                    Log.w("FlickTV", "libmpv destroy failed", error);
                }
                initialized = false;
            }
            if (surface != null) {
                surface.release();
                surface = null;
            }
        });
    }

    private void emit(String event, String detail) {
        main.post(() -> {
            if (!destroyed && listener != null) listener.onPlaybackEvent(event, detail);
        });
    }
}

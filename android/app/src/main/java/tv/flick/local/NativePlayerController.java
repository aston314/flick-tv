package tv.flick.local;

import android.content.Context;
import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.view.KeyEvent;
import android.widget.FrameLayout;
import org.json.JSONObject;

/** One active output; the existing bridge remains the mpv/TorrServer path. */
final class NativePlayerController {
    interface PosterCallback { void onCaptured(Bitmap bitmap); }
    private final Handler main = new Handler(Looper.getMainLooper());
    private final NativeMpvPlayerController mpv;
    private final NativeMedia3PlayerController media3;
    private volatile boolean useMedia3;
    private boolean destroyed;
    private float x, y, width = 1, height = 1;
    private int rootWidth = 1, rootHeight = 1;

    NativePlayerController(Context context, FrameLayout root, NativeMpvPlayerController.Listener listener) {
        mpv = new NativeMpvPlayerController(context, root, listener);
        media3 = new NativeMedia3PlayerController(context, root, listener);
    }
    void open(String url, String title, String session, double position) {
        open(url, title, session, position, "{}");
    }
    void open(String url, String title, String session, double position, String options) {
        main.post(() -> {
            if (destroyed) return;
            JSONObject config;
            try { config = new JSONObject(options); }
            catch (Exception error) { config = new JSONObject(); }
            boolean next = "media3".equals(config.optString("player"));
            if (useMedia3) media3.close(); else mpv.close();
            useMedia3 = next;
            if (next) media3.open(url, session, position, config);
            else mpv.open(url, title, session, position);
            applyBounds();
        });
    }
    void command(String name, String value) { main.post(() -> { if (useMedia3) media3.command(name, value); else mpv.command(name, value); }); }
    void toggle() { main.post(() -> { if (useMedia3) media3.toggle(); else mpv.toggle(); }); }
    boolean handlesVolumeKeys() { return useMedia3 && media3.handlesVolumeKeys(); }
    boolean isMedia3Active() { return useMedia3 && media3.isActive(); }
    String playbackDiagnostics() { return useMedia3 ? media3.diagnosticsSnapshot() : "{\"available\":false}"; }
    boolean isAudioTrackKnown() { return useMedia3 && media3.isAudioTrackKnown(); }
    boolean isSystemPassthrough() { return useMedia3 && media3.isSystemPassthrough(); }
    void adjustMedia3VolumeByKey(int keyCode) {
        main.post(() -> {
            if (!useMedia3 || !media3.handlesVolumeKeys()) return;
            media3.adjustVolumeByKey(keyCode == KeyEvent.KEYCODE_VOLUME_DOWN ? -1 : 1);
        });
    }
    void pause() { main.post(() -> { if (useMedia3) media3.pause(); else mpv.pause(); }); }
    void seekBy(double value) { main.post(() -> { if (useMedia3) media3.seekBy(value); else mpv.seekBy(value); }); }
    void seekPercent(double value) { main.post(() -> { if (useMedia3) media3.seekPercent(value); else mpv.seekPercent(value); }); }
    void close() { close(null); }
    void close(Runnable done) {
        main.post(() -> { if (useMedia3) { media3.close(); if (done != null) main.post(done); } else mpv.close(done); });
    }
    void setBounds(float x, float y, float width, float height, int rootWidth, int rootHeight) {
        main.post(() -> {
            this.x=x; this.y=y; this.width=width; this.height=height;
            this.rootWidth=rootWidth; this.rootHeight=rootHeight; applyBounds();
        });
    }
    private void applyBounds() {
        if (useMedia3) media3.setBounds(x,y,width,height,rootWidth,rootHeight);
        else mpv.setBounds(x,y,width,height,rootWidth,rootHeight);
    }
    void capturePoster(String session, PosterCallback callback) {
        if (useMedia3) media3.capturePoster(session, callback);
        else callback.onCaptured(mpv.capturePoster(session));
    }
    void destroy() { main.post(() -> { destroyed=true; media3.close(); mpv.destroy(); }); }
}

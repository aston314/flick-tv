package tv.flick.local;

import android.content.Context;
import android.view.Surface;

/**
 * Native playback boundary for the upcoming libmpv Android adapter.
 *
 * The WebView owns controls and focus. This class will own the Surface,
 * libmpv command queue, first-frame events and teardown. The Rust transferd
 * sidecar remains independent and exposes verified Torrent bytes.
 */
final class NativeMpvPlayerController {
    interface Listener { void onPlaybackEvent(String event, String detail); }

    NativeMpvPlayerController(Context context, Listener listener) {}
    void attachSurface(Surface surface) {}
    void open(String url, String title) {}
    void toggle() {}
    void seekBy(double seconds) {}
    void seekPercent(double percent) {}
    void pause() {}
    void close() {}
    void destroy() {}
}

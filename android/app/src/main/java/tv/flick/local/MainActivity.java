package tv.flick.local;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PictureInPictureParams;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.graphics.Color;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.os.Build;
import android.content.res.Configuration;
import android.util.Rational;
import android.util.Log;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import org.json.JSONObject;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private FrameLayout root;
    private StartupView startup;
    private WebView web;
    private NativeMpvPlayerController nativePlayer;
    private CoreEndpoint endpoint;
    private CoreService service;
    private boolean bound;
    private boolean destroyed;
    private boolean confirming;
    private volatile boolean textEditing;
    private volatile boolean textCaretAtStart;
    private volatile boolean textCaretAtEnd;
    private volatile boolean selectFocused;

    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            service = ((CoreService.LocalBinder) binder).service();
            waitForCore();
        }
        @Override public void onServiceDisconnected(ComponentName name) { service = null; }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        immersive();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root = new FrameLayout(this);
        nativePlayer = new NativeMpvPlayerController(this, root, this::dispatchPlaybackEvent);
        startup = new StartupView(this, this::startCore);
        root.addView(startup);
        setContentView(root);
        bindCore();
    }

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(5894);
    }

    private void bindCore() {
        if (bound) return;
        bound = bindService(new Intent(this, CoreService.class), connection, Context.BIND_AUTO_CREATE);
    }

    private void startCore() {
        startup.setStatus("正在重启 Flick TV…", true);
        if (service != null) service.ensureRunning();
        waitForCore();
    }

    private void waitForCore() {
        worker.execute(() -> {
            long deadline = System.currentTimeMillis() + 15000;
            while (!destroyed && System.currentTimeMillis() < deadline) {
                CoreEndpoint endpoint = service == null ? null : service.endpoint();
                if (endpoint != null && healthy(endpoint)) {
                    main.post(() -> load(endpoint));
                    return;
                }
                try { Thread.sleep(160); } catch (InterruptedException ignored) { return; }
            }
            main.post(() -> startup.setStatus("Flick TV 启动失败", false));
        });
    }

    private boolean healthy(CoreEndpoint endpoint) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(endpoint.url + "health").openConnection();
            connection.setConnectTimeout(700);
            connection.setReadTimeout(700);
            if (connection.getResponseCode() != 200) return false;
            try (InputStream input = connection.getInputStream()) {
                return input.read() >= 0;
            }
        } catch (Exception ignored) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private void load(CoreEndpoint endpoint) {
        this.endpoint = endpoint;
        if (web != null) {
            root.removeView(web);
            web.destroy();
        }
        web = new WebView(this);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setFocusable(true);
        web.setFocusableInTouchMode(true);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new AppBridge(), "FlickTVApp");
        web.setWebViewClient(new WebViewClient());
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        web.loadUrl(endpoint.url);
        startup.setVisibility(View.GONE);
        web.requestFocus();
    }

    private final class AppBridge {
        @JavascriptInterface public void diagnostics(String value) {}
        @JavascriptInterface public void setTextEditing(boolean editing) {
            textEditing = editing;
            if (!editing) { textCaretAtStart = false; textCaretAtEnd = false; }
        }
        @JavascriptInterface public void setTextSelection(boolean atStart, boolean atEnd) {
            textCaretAtStart = atStart;
            textCaretAtEnd = atEnd;
        }
        @JavascriptInterface public void setSelectFocused(boolean focused) { selectFocused = focused; }
        @JavascriptInterface public void openSource(String url, String title) {
            if (nativePlayer != null) nativePlayer.open(absoluteSource(url), title, "legacy", 0);
        }
        @JavascriptInterface public void openSourceSession(String url, String title, String session, double position) {
            if (nativePlayer != null) nativePlayer.open(absoluteSource(url), title, session, position);
        }
        @JavascriptInterface public void playerCommand(String name, String value) {
            if (nativePlayer != null) nativePlayer.command(name, value);
        }
        @JavascriptInterface public void setVideoBounds(float x, float y, float width, float height) {
            main.post(() -> {
                if (nativePlayer != null && root != null) nativePlayer.setBounds(x, y, width, height, root.getWidth(), root.getHeight());
            });
        }
        @JavascriptInterface public void capturePoster(String id, String token) {
            main.post(() -> {
                if (destroyed || nativePlayer == null || endpoint == null || id == null || id.length() > 256) return;
                Bitmap frame = nativePlayer.capturePoster(token);
                if (frame == null) return;
                CoreEndpoint target = endpoint;
                worker.execute(() -> {
                    HttpURLConnection connection = null;
                    try {
                        ByteArrayOutputStream image = new ByteArrayOutputStream();
                        frame.compress(Bitmap.CompressFormat.JPEG, 85, image);
                        byte[] bytes = image.toByteArray();
                        connection = (HttpURLConnection)new URL(target.url + "api/posters?id=" + URLEncoder.encode(id, "UTF-8")).openConnection();
                        connection.setConnectTimeout(1500); connection.setReadTimeout(3000);
                        connection.setRequestMethod("POST"); connection.setDoOutput(true);
                        connection.setRequestProperty("Content-Type", "image/jpeg"); connection.setFixedLengthStreamingMode(bytes.length);
                        try (java.io.OutputStream output = connection.getOutputStream()) { output.write(bytes); }
                        if (connection.getResponseCode() == 200) {
                            ByteArrayOutputStream response = new ByteArrayOutputStream();
                            try (InputStream input = connection.getInputStream()) {
                                byte[] buffer = new byte[1024]; int count;
                                while ((count = input.read(buffer)) > 0 && response.size() < 8192) response.write(buffer, 0, count);
                            }
                            dispatchPlaybackEvent("poster", response.toString("UTF-8"), token);
                        }
                    } catch (Exception ignored) { /* Keep the existing poster and retry after another video frame. */ }
                    finally { frame.recycle(); if (connection != null) connection.disconnect(); }
                });
            });
        }
        @JavascriptInterface public void enterPip() {
            main.post(() -> {
                if (Build.VERSION.SDK_INT >= 26 && getPackageManager().hasSystemFeature("android.software.picture_in_picture")) {
                    web.evaluateJavascript("window.FlickTVPipMode&&window.FlickTVPipMode(true)", null);
                    try { enterPictureInPictureMode(new PictureInPictureParams.Builder().setAspectRatio(new Rational(16, 9)).build()); }
                    catch (RuntimeException error) { web.evaluateJavascript("window.FlickTVPipMode&&window.FlickTVPipMode(false)", null); }
                }
            });
        }
        @JavascriptInterface public void closeSource() {
            if (nativePlayer != null) nativePlayer.close();
        }
        @JavascriptInterface public void closeSourceAndRelease(String torrentId) {
            if (nativePlayer == null || torrentId == null || !torrentId.matches("(?i)[a-f0-9]{40}")) {
                if (nativePlayer != null) nativePlayer.close();
                return;
            }
            CoreEndpoint target = endpoint;
            if (target == null) { nativePlayer.close(); return; }
            nativePlayer.close(() -> worker.execute(() -> {
                HttpURLConnection connection = null;
                try {
                    connection = (HttpURLConnection) new URL(target.url + "api/torrent/" + torrentId + "/release").openConnection();
                    connection.setRequestMethod("POST"); connection.setConnectTimeout(2500); connection.setReadTimeout(5000);
                    connection.setDoOutput(true); connection.setFixedLengthStreamingMode(0);
                    if (connection.getResponseCode() != 200) Log.w("FlickTV", "torrent cache release returned HTTP " + connection.getResponseCode());
                } catch (Exception error) { Log.w("FlickTV", "torrent cache release failed", error); }
                finally { if (connection != null) connection.disconnect(); }
            }));
        }
        @JavascriptInterface public void toggleSource() {
            if (nativePlayer != null) nativePlayer.toggle();
        }
        @JavascriptInterface public void seekSource(double seconds) {
            if (nativePlayer != null) nativePlayer.seekBy(seconds);
        }
        @JavascriptInterface public void seekPercentSource(double percent) {
            if (nativePlayer != null) nativePlayer.seekPercent(percent);
        }
    }

    private String absoluteSource(String source) {
        if (source == null || source.startsWith("http://") || source.startsWith("https://")) {
            return source;
        }
        if (endpoint == null) return source;
        return endpoint.url + (source.startsWith("/") ? source.substring(1) : source);
    }

    private void dispatchPlaybackEvent(String event, String detail, String session) {
        if (web == null) return;
        String eventJSON = JSONObject.quote(event);
        String detailJSON = JSONObject.quote(detail == null ? "" : detail);
        String sessionJSON = JSONObject.quote(session);
        main.post(() -> {
            if (web != null) {
                web.evaluateJavascript(
                        "window.FlickTVPlayerEvent&&window.FlickTVPlayerEvent(" + eventJSON + "," + detailJSON + "," + sessionJSON + ")",
                        null);
            }
        });
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (web != null && event.getAction() == KeyEvent.ACTION_DOWN) {
            int code = event.getKeyCode();
            if (selectFocused && (code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN
                    || code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT
                    || code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER)) {
                return super.dispatchKeyEvent(event);
            }
            if (textEditing && (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT)) {
                boolean atBoundary = code == KeyEvent.KEYCODE_DPAD_LEFT ? textCaretAtStart : textCaretAtEnd;
                if (!atBoundary) return super.dispatchKeyEvent(event);
                web.evaluateJavascript("window.FlickTVKey&&window.FlickTVKey(" + code + ")", null);
                return true;
            }
            if (textEditing && (code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER)) {
                return super.dispatchKeyEvent(event);
            }
            if (code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN
                    || code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT
                    || code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER
                    || code == KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE || code == KeyEvent.KEYCODE_MEDIA_PLAY
                    || code == KeyEvent.KEYCODE_MEDIA_PAUSE || code == KeyEvent.KEYCODE_MEDIA_REWIND
                    || code == KeyEvent.KEYCODE_MEDIA_FAST_FORWARD) {
                if (code == KeyEvent.KEYCODE_ENTER && web.hasFocus()) return super.dispatchKeyEvent(event);
                web.evaluateJavascript("window.FlickTVKey&&window.FlickTVKey(" + code + ")", null);
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    @Override public void onBackPressed() {
        if (web == null) { confirmExit(); return; }
        web.evaluateJavascript("window.FlickTVBack&&window.FlickTVBack()", value -> {
            if (!"true".equals(value)) confirmExit();
        });
    }

    private void confirmExit() {
        if (confirming) return;
        confirming = true;
        AlertDialog exitDialog = new AlertDialog.Builder(this)
                .setTitle("退出 Flick TV？")
                .setNegativeButton("取消", (dialog, which) -> confirming = false)
                .setPositiveButton("退出", (dialog, which) -> { confirming = false; finish(); })
                .setOnCancelListener(dialog -> confirming = false)
                .create();
        exitDialog.setOnShowListener(ignored -> exitDialog.getButton(AlertDialog.BUTTON_NEGATIVE).requestFocus());
        exitDialog.show();
    }

    @Override public void onPictureInPictureModeChanged(boolean inPip, Configuration config) {
        super.onPictureInPictureModeChanged(inPip, config);
        if (web != null) web.evaluateJavascript("window.FlickTVPipMode&&window.FlickTVPipMode(" + inPip + ")", null);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        immersive();
    }

    @Override protected void onStop() {
        if (Build.VERSION.SDK_INT < 26 || !isInPictureInPictureMode()) {
            if (nativePlayer != null) nativePlayer.pause();
        }
        super.onStop();
    }

    @Override protected void onDestroy() {
        destroyed = true;
        worker.shutdownNow();
        if (nativePlayer != null) {
            nativePlayer.destroy();
            nativePlayer = null;
        }
        if (web != null) { root.removeView(web); web.destroy(); web = null; }
        if (bound) unbindService(connection);
        super.onDestroy();
    }
}

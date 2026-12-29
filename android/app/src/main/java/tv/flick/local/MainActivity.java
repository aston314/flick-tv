package tv.flick.local;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.PictureInPictureParams;
import android.content.ComponentName;
import android.content.ClipData;
import android.content.ClipboardManager;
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
import android.view.inputmethod.InputMethodManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.widget.FrameLayout;
import android.widget.Toast;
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
    private final ExecutorService startupWorker = Executors.newSingleThreadExecutor();
    private FrameLayout root;
    private StartupView startup;
    private volatile WebView web;
    private NativePlayerController nativePlayer;
    private CoreEndpoint endpoint;
    private volatile CoreService service;
    private boolean bound;
    private volatile boolean destroyed;
    private final java.util.concurrent.atomic.AtomicBoolean verifyingUpdate = new java.util.concurrent.atomic.AtomicBoolean();
    private boolean confirming;
    private boolean uiReady;
    private int startupGeneration;
    private boolean waitingForCore, resumed;
    private int coreWaitGeneration;
    private final Runnable healthMonitor = new Runnable() {
        @Override public void run() {
            if (destroyed || !resumed) return;
            CoreService active = service;
            if (!waitingForCore && endpoint != null && (active == null || active.endpoint() != endpoint)) {
                endpoint = null;
                // Do not silently reload a WebView underneath native playback.
                // Its journal already persists checkpoints before sending to core.
                if (nativePlayer != null) nativePlayer.close();
                if (web != null) { root.removeView(web); web.destroy(); web = null; }
                startupGeneration++;
                startup.setVisibility(View.VISIBLE);
                failStartup("服务已中断，请重试");
            }
            main.postDelayed(this, 1000);
        }
    };
    private Runnable startupTimeout;
    private volatile boolean textEditing;
    private volatile boolean selectFocused;
    private int capturedVolumeKey;

    private final ServiceConnection connection = new ServiceConnection() {
        @Override public void onServiceConnected(ComponentName name, IBinder binder) {
            if (destroyed) return;
            service = ((CoreService.LocalBinder) binder).service();
            if (web == null && !waitingForCore) startCoreWait();
        }
        @Override public void onServiceDisconnected(ComponentName name) { service = null; }
    };

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        immersive();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        nativePlayer = new NativePlayerController(this, root, this::dispatchPlaybackEvent);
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
        if (waitingForCore) return;
        startup.setVisibility(View.VISIBLE);
        startup.setStatus(getString(R.string.startup_loading, getString(R.string.product_name)), true);
        if (service != null) {
            if (endpoint == null && service.endpoint() != null && !waitingForCore) service.restart();
            else service.ensureRunning();
        } else bindCore();
        startCoreWait();
    }

    private void startCoreWait() {
        if (destroyed || waitingForCore) return;
        waitingForCore = true;
        final int generation = ++coreWaitGeneration;
        startup.setVisibility(View.VISIBLE);
        uiReady = false;
        startup.setStatus(getString(R.string.startup_loading, getString(R.string.product_name)), true);
        if (startupTimeout != null) main.removeCallbacks(startupTimeout);
        startupWorker.execute(() -> {
            long deadline = android.os.SystemClock.elapsedRealtime() + 45000;
            while (!destroyed && android.os.SystemClock.elapsedRealtime() < deadline) {
                CoreService active = service;
                CoreEndpoint candidate = active == null ? null : active.endpoint();
                if (candidate != null && healthy(candidate)) {
                    main.post(() -> {
                        if (destroyed || generation != coreWaitGeneration) return;
                        waitingForCore = false;
                        if (service != active || active.endpoint() != candidate) { startCoreWait(); return; }
                        load(candidate);
                    });
                    return;
                }
                if (active != null && active.failed()) break;
                try { Thread.sleep(160); } catch (InterruptedException ignored) { return; }
            }
            final boolean timedOut = android.os.SystemClock.elapsedRealtime() >= deadline;
            main.post(() -> {
                if (destroyed || generation != coreWaitGeneration) return;
                waitingForCore = false;
                if (timedOut && service != null) service.invalidate();
                failStartup(getString(R.string.product_name) + " 启动失败，请重试");
            });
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
        if (destroyed) return;
        this.endpoint = endpoint;
        if (web != null) {
            root.removeView(web);
            web.destroy();
        }
        web = new WebView(this);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.setFocusable(false);
        web.setFocusableInTouchMode(false);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.addJavascriptInterface(new AppBridge(web), "FlickTVApp");
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (view == web) showStartup(view);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (view == web && request.isForMainFrame()) failStartup("界面加载失败，请重试");
            }
        });
        // The native startup stays above the live WebView until its first
        // ready frame. Hiding the WebView would prevent visual-state delivery.
        root.addView(web, root.indexOfChild(startup), new FrameLayout.LayoutParams(-1, -1));
        showStartup(web);
        web.loadUrl(endpoint.url);
    }

    private void showStartup(WebView owner) {
        uiReady = false;
        int generation = ++startupGeneration;
        startup.setStatus(getString(R.string.startup_loading, getString(R.string.product_name)), true);
        startup.setVisibility(View.VISIBLE);
        owner.setFocusable(false);
        owner.setFocusableInTouchMode(false);
        textEditing = false;
        selectFocused = false;
        owner.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
        if (startupTimeout != null) main.removeCallbacks(startupTimeout);
        startupTimeout = () -> {
            if (!destroyed && web == owner && generation == startupGeneration && startup.getVisibility() == View.VISIBLE) failStartup("界面加载超时，请重试");
        };
        main.postDelayed(startupTimeout, 30000);
    }

    private void failStartup(String message) {
        if (destroyed || startup.getVisibility() != View.VISIBLE) return;
        uiReady = false;
        if (startupTimeout != null) main.removeCallbacks(startupTimeout);
        startup.setStatus(message, false);
    }

    private void finishStartup(WebView owner) {
        final int generation = startupGeneration;
        uiReady = true;
        owner.postVisualStateCallback(generation, new WebView.VisualStateCallback() {
            @Override public void onComplete(long requestId) {
                if (destroyed || web != owner || generation != startupGeneration || !uiReady) return;
                if (startupTimeout != null) main.removeCallbacks(startupTimeout);
                startup.setVisibility(View.GONE);
                owner.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
                owner.setFocusableInTouchMode(true);
                owner.setFocusable(true);
                owner.requestFocus();
                Log.i("FlickTV", "Startup ready: native cover released after WebView frame");
            }
        });
    }

    private final class AppBridge {
        private final WebView owner;
        AppBridge(WebView owner) { this.owner = owner; }
        @JavascriptInterface public String getPlatform() { return "android"; }
        // WebView loopback origins change after a core restart. Keep the
        // pending history journal in app-private, origin-independent storage.
        @JavascriptInterface public String getPendingHistory() {
            if (destroyed || web != owner) return null;
            try { return getSharedPreferences("flick_pending_history", Context.MODE_PRIVATE).getString("journal", ""); }
            catch (RuntimeException error) { return null; }
        }
        @JavascriptInterface public boolean setPendingHistory(String value) {
            if (destroyed || web != owner || value == null || value.length() > 512 * 1024) return false;
            // JavascriptInterface calls run on the bridge thread, not the UI thread.
            // commit() confirms the write; apply() could lose it during process exit.
            try { return getSharedPreferences("flick_pending_history", Context.MODE_PRIVATE).edit().putString("journal", value).commit(); }
            catch (RuntimeException error) { return false; }
        }
        @JavascriptInterface public String lanAddress() { return PhoneInputNetwork.address(MainActivity.this); }
        @JavascriptInterface public void startupState(String state, String message) {
            main.post(() -> {
                if (destroyed || web != owner || startup.getVisibility() != View.VISIBLE) return;
                if ("ready".equals(state)) finishStartup(owner);
                else if ("error".equals(state)) failStartup(message == null || message.length() > 160 ? "界面加载失败，请重试" : message);
            });
        }
        @JavascriptInterface public void diagnostics(String value) {}
        @JavascriptInterface public String playbackDiagnostics() {
            return nativePlayer == null ? "{\"available\":false}" : nativePlayer.playbackDiagnostics();
        }
        @JavascriptInterface public void copyText(String value) {
            if (value == null || value.length() > 16000) return;
            String text = value;
            main.post(() -> {
                ClipboardManager clipboard = (ClipboardManager)getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard != null) {
                    clipboard.setPrimaryClip(ClipData.newPlainText("Flick 播放诊断", text));
                    Toast.makeText(MainActivity.this, "诊断信息已复制", Toast.LENGTH_SHORT).show();
                }
            });
        }
        @JavascriptInterface public void installUpdate(String name) {
            if (destroyed || web != owner || !UpdateInstaller.validName(name) || !verifyingUpdate.compareAndSet(false,true)) return;
            try {
                worker.execute(() -> {
                    java.io.File verified = null;
                    try { verified = UpdateInstaller.verify(MainActivity.this,name); }
                    catch (Exception ignored) {}
                    final java.io.File apk = verified;
                    main.post(() -> {
                        if (destroyed || web != owner || !resumed) { verifyingUpdate.set(false); return; }
                        if (apk == null) {
                            verifyingUpdate.set(false);
                            Toast.makeText(MainActivity.this,"更新包校验失败，未安装。请重新下载。",Toast.LENGTH_LONG).show();
                            return;
                        }
                        // Verification can outlive the settings page. Never open the
                        // installer over playback or after the user has navigated away.
                        owner.evaluateJavascript("!!(window.FlickUpdateCanInstall&&window.FlickUpdateCanInstall("+JSONObject.quote(name)+"))", allowed -> {
                            verifyingUpdate.set(false);
                            if (!"true".equals(allowed) || destroyed || web != owner || !resumed) return;
                            try { UpdateInstaller.handoff(MainActivity.this,apk); }
                            catch (Exception error) { Toast.makeText(MainActivity.this,"当前设备无法打开系统安装器",Toast.LENGTH_LONG).show(); }
                        });
                    });
                });
            } catch (java.util.concurrent.RejectedExecutionException closed) { verifyingUpdate.set(false); }
        }
        @JavascriptInterface public void copyUpdateLink(String value) {
            if (value == null || value.length() > 2048) return;
            String official = "https://github.com/aston314/flick-tv/releases/";
            String[] routes = {"", "https://gh-proxy.com/", "https://v4.gh-proxy.org/", "https://gh-proxy.org/", "https://ghfast.top/"};
            boolean allowed = false;
            for (String route : routes) if (value.startsWith(route + official)) { allowed = true; break; }
            if (!allowed) return;
            main.post(() -> {
                ClipboardManager clipboard = (ClipboardManager)getSystemService(Context.CLIPBOARD_SERVICE);
                if (clipboard != null) {
                    clipboard.setPrimaryClip(ClipData.newPlainText("Flick 发行页", value));
                    Toast.makeText(MainActivity.this, "发行页地址已复制", Toast.LENGTH_SHORT).show();
                }
            });
        }
        @JavascriptInterface public void setTextEditing(boolean editing) { textEditing = editing; }
        @JavascriptInterface public void finishTextEditing() {
            textEditing = false;
            main.post(() -> {
                if (destroyed || web != owner) return;
                InputMethodManager input = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
                if (input != null) input.hideSoftInputFromWindow(owner.getWindowToken(), 0);
            });
        }
        @JavascriptInterface public void setSelectFocused(boolean focused) { selectFocused = focused; }
        @JavascriptInterface public void openSource(String url, String title) {
            if (nativePlayer != null) nativePlayer.open(absoluteSource(url), title, "legacy", 0);
        }
        @JavascriptInterface public void openSourceSession(String url, String title, String session, double position) {
            if (nativePlayer != null) nativePlayer.open(absoluteSource(url), title, session, position);
        }
        @JavascriptInterface public void openSourceSessionWithOptions(String url, String title, String session, double position, String options) {
            if (nativePlayer != null) nativePlayer.open(absoluteSource(url), title, session, position, options);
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
                nativePlayer.capturePoster(token, frame -> {
                    if (frame == null) return;
                    if (destroyed || endpoint == null) { frame.recycle(); return; }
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
            });
        }
        @JavascriptInterface public boolean supportsPip() {
            return Build.VERSION.SDK_INT >= 26 && getPackageManager().hasSystemFeature("android.software.picture_in_picture");
        }
        @JavascriptInterface public void enterPip() {
            main.post(() -> {
                if (supportsPip()) {
                    web.evaluateJavascript("window.FlickTVPipMode&&window.FlickTVPipMode(true)", null);
                    try { if (!enterPictureInPictureMode(new PictureInPictureParams.Builder().setAspectRatio(new Rational(16, 9)).build())) web.evaluateJavascript("window.FlickTVPipMode&&window.FlickTVPipMode(false)", null); }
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
        if (startup != null && startup.getVisibility() == View.VISIBLE) return super.dispatchKeyEvent(event);
        int key = event.getKeyCode();
        if (key == KeyEvent.KEYCODE_VOLUME_UP || key == KeyEvent.KEYCODE_VOLUME_DOWN) {
            boolean media3Active = nativePlayer != null && nativePlayer.isMedia3Active();
            boolean audioTrackKnown = nativePlayer != null && nativePlayer.isAudioTrackKnown();
            boolean passthrough = nativePlayer != null && nativePlayer.isSystemPassthrough();
            boolean allowCapture = (Build.VERSION.SDK_INT < 26 || !isInPictureInPictureMode())
                    && media3Active && nativePlayer.handlesVolumeKeys();
            if (event.getAction() == KeyEvent.ACTION_UP && capturedVolumeKey == key) {
                capturedVolumeKey = 0;
                Log.i("FlickVolumeKey", "keyCode="+key+" action=UP media3Active="+media3Active+" audioTrackKnown="+audioTrackKnown
                        +" passthrough="+passthrough+" captured=true consumed=true");
                return true;
            }
            if (event.getAction() == KeyEvent.ACTION_DOWN &&
                    (capturedVolumeKey == key || allowCapture)) {
                capturedVolumeKey = key;
                if (nativePlayer != null) nativePlayer.adjustMedia3VolumeByKey(key);
                Log.i("FlickVolumeKey", "keyCode="+key+" action=DOWN repeat="+event.getRepeatCount()
                        +" media3Active="+media3Active+" audioTrackKnown="+audioTrackKnown
                        +" passthrough="+passthrough+" captured=true consumed=true");
                return true;
            }
            Log.i("FlickVolumeKey", "keyCode="+key+" action="+(event.getAction()==KeyEvent.ACTION_DOWN?"DOWN":"UP")
                    +" repeat="+event.getRepeatCount()+" media3Active="+media3Active+" audioTrackKnown="+audioTrackKnown+" passthrough="+passthrough
                    +" captured=false consumed=false");
        }
        if (web != null && event.getAction() == KeyEvent.ACTION_DOWN) {
            int code = key;
            if (selectFocused && (code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN
                    || code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT
                    || code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER)) {
                return super.dispatchKeyEvent(event);
            }
            if (textEditing && (code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT
                    || code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER)) {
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
        if (web == null || startup.getVisibility() == View.VISIBLE) { confirmExit(); return; }
        web.evaluateJavascript("window.FlickTVBack&&window.FlickTVBack()", value -> {
            if (!"true".equals(value)) confirmExit();
        });
    }

    private void confirmExit() {
        if (confirming) return;
        confirming = true;
        AlertDialog exitDialog = new AlertDialog.Builder(this)
                .setTitle(getString(R.string.exit_title, getString(R.string.product_name)))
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

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        main.removeCallbacks(healthMonitor);
        main.post(healthMonitor);
        if (web != null) web.evaluateJavascript("window.FlickUpdateForeground&&window.FlickUpdateForeground(true)", null);
    }

    @Override protected void onPause() {
        resumed = false;
        main.removeCallbacks(healthMonitor);
        if (web != null) web.evaluateJavascript("window.FlickUpdateForeground&&window.FlickUpdateForeground(false)", null);
        super.onPause();
    }

    @Override protected void onStop() {
        capturedVolumeKey = 0;
        if (web != null) web.evaluateJavascript("window.FlickPhoneInputCancel&&window.FlickPhoneInputCancel()", null);
        if (Build.VERSION.SDK_INT < 26 || !isInPictureInPictureMode()) {
            if (nativePlayer != null) nativePlayer.pause();
        }
        super.onStop();
    }

    @Override protected void onDestroy() {
        destroyed = true;
        coreWaitGeneration++;
        main.removeCallbacks(healthMonitor);
        if (startupTimeout != null) main.removeCallbacks(startupTimeout);
        startupWorker.shutdownNow();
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

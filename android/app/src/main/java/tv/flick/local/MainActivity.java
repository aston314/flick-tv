package tv.flick.local;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.graphics.Color;
import android.os.Bundle;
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
import java.net.HttpURLConnection;
import java.net.URL;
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
        @JavascriptInterface public void openSource(String url, String title) {
            if (nativePlayer != null) nativePlayer.open(absoluteSource(url), title);
        }
        @JavascriptInterface public void closeSource() {
            if (nativePlayer != null) nativePlayer.close();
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

    private void dispatchPlaybackEvent(String event, String detail) {
        if (web == null) return;
        String eventJSON = JSONObject.quote(event);
        String detailJSON = JSONObject.quote(detail == null ? "" : detail);
        main.post(() -> {
            if (web != null) {
                web.evaluateJavascript(
                        "window.FlickTVPlayerEvent&&window.FlickTVPlayerEvent(" + eventJSON + "," + detailJSON + ")",
                        null);
            }
        });
    }

    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        if (web != null && event.getAction() == KeyEvent.ACTION_DOWN) {
            int code = event.getKeyCode();
            if (code == KeyEvent.KEYCODE_DPAD_UP || code == KeyEvent.KEYCODE_DPAD_DOWN
                    || code == KeyEvent.KEYCODE_DPAD_LEFT || code == KeyEvent.KEYCODE_DPAD_RIGHT
                    || code == KeyEvent.KEYCODE_DPAD_CENTER || code == KeyEvent.KEYCODE_ENTER) {
                web.evaluateJavascript("window.MingmingTVKey&&window.MingmingTVKey(" + code + ")", null);
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    @Override public void onBackPressed() {
        if (web == null) { confirmExit(); return; }
        web.evaluateJavascript("window.MingmingTVBack&&window.MingmingTVBack()", value -> {
            if (!"true".equals(value)) confirmExit();
        });
    }

    private void confirmExit() {
        if (confirming) return;
        confirming = true;
        new AlertDialog.Builder(this)
                .setTitle("退出 Flick TV？")
                .setNegativeButton("取消", (dialog, which) -> confirming = false)
                .setPositiveButton("退出", (dialog, which) -> { confirming = false; finish(); })
                .setOnCancelListener(dialog -> confirming = false)
                .show();
    }

    @Override protected void onDestroy() {
        destroyed = true;
        worker.shutdownNow();
        if (nativePlayer != null) {
            nativePlayer.destroy();
            nativePlayer = null;
        }
        if (web != null) web.destroy();
        if (bound) unbindService(connection);
        super.onDestroy();
    }
}

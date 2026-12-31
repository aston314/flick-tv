package tv.flick.local;

import android.app.Service;
import android.content.Intent;
import android.os.Binder;
import android.os.IBinder;
import android.util.Log;
import java.io.File;
import java.util.ArrayList;
import java.util.List;

public final class CoreService extends Service {
    private final IBinder binder = new LocalBinder();
    private CoreProcessSupervisor supervisor;
    private TransferProcessSupervisor transfer;
    private volatile boolean destroyed;
    private volatile TransferBinding transferBinding;
    private static final class TransferBinding {
        final TransferProcessSupervisor.ReadyEndpoint endpoint;
        final String coreInstance;
        TransferBinding(TransferProcessSupervisor.ReadyEndpoint endpoint, String coreInstance) {
            this.endpoint = endpoint;
            this.coreInstance = coreInstance;
        }
    }

    final class LocalBinder extends Binder {
        CoreService service() { return CoreService.this; }
    }

    @Override public void onCreate() {
        super.onCreate();
        transfer = new TransferProcessSupervisor(this,
                new TransferProcessSupervisor.Listener() {
                    @Override public void log(String line) { Log.i("FlickTV", "transferd: " + line); }
                    @Override public void stopped(TransferProcessSupervisor.ReadyEndpoint endpoint) {
                        TransferBinding binding = transferBinding;
                        if (!destroyed && supervisor != null && binding != null && binding.endpoint == endpoint) {
                            supervisor.invalidate(binding.coreInstance);
                        }
                    }
                });
        supervisor = new CoreProcessSupervisor(instance -> {
            File binary = new File(getApplicationInfo().nativeLibraryDir, "libflicktv.so");
            List<String> command = new ArrayList<>();
            command.add(binary.getAbsolutePath());
            command.add("-port");
            command.add("0");
            command.add("-instance-id");
            command.add(instance);
            // Read immutable assets directly from the installed signed base APK.
            command.add("-ui-apk");
            command.add(getApplicationInfo().sourceDir);
            command.add("-host-app-id");
            command.add(BuildConfig.APPLICATION_ID);
            command.add("-host-version-name");
            command.add(BuildConfig.VERSION_NAME);
            command.add("-host-version-code");
            command.add(String.valueOf(BuildConfig.VERSION_CODE));
            command.add("-host-sdk");
            command.add(String.valueOf(android.os.Build.VERSION.SDK_INT));
            command.add("-host-abis");
            command.add(android.text.TextUtils.join(",", android.os.Build.SUPPORTED_ABIS));
            command.add("-parent-pid");
            command.add(Integer.toString(android.os.Process.myPid()));
            command.add("-state-dir");
            command.add(new File(getFilesDir(), "core-state").getAbsolutePath());
            transferBinding = null;
            long transferStart = android.os.SystemClock.elapsedRealtime();
            TransferProcessSupervisor.ReadyEndpoint transferEndpoint = transfer != null && transfer.ensureRunning() ? transfer.readyEndpoint() : null;
            Log.i("FlickTV", "Startup transfer wait ms: " + (android.os.SystemClock.elapsedRealtime() - transferStart)
                    + " ready=" + (transferEndpoint != null));
            if (transferEndpoint != null) {
                transferBinding = new TransferBinding(transferEndpoint, instance);
                // Death between reading endpoint and publishing binding must
                // not leave core permanently pointing at a dead sidecar.
                if (transferEndpoint != transfer.readyEndpoint()) {
                    transferBinding = null;
                    transferEndpoint = null;
                }
            }
            if (destroyed) throw new java.io.IOException("service closed");
            if (transferEndpoint != null) {
                command.add("-transfer-url");
                command.add(transferEndpoint.url);
            } else {
                Log.w("FlickTV", "torrent sidecar unavailable; starting core in online-only mode");
            }
            return new ProcessBuilder(command).redirectErrorStream(true).start();
        }, new CoreProcessSupervisor.Listener() {
            @Override public void stopped() { Log.i("FlickTV", "core stopped"); }
            @Override public void log(String line) { Log.i("FlickTV", line); }
        });
    }

    @Override public IBinder onBind(Intent intent) {
        ensureRunning();
        return binder;
    }

    CoreEndpoint endpoint() { return supervisor == null ? null : supervisor.endpoint(); }
    void ensureRunning() { if (!destroyed && supervisor != null) supervisor.ensureRunning(); }
    void restart() { if (!destroyed && supervisor != null) supervisor.restart(); }
    void invalidate() { if (!destroyed && supervisor != null) supervisor.invalidate(); }
    boolean failed() { return supervisor != null && supervisor.failed(); }

    @Override public int onStartCommand(Intent intent, int flags, int startId) { return START_NOT_STICKY; }

    @Override public void onTaskRemoved(Intent rootIntent) {
        destroyed = true;
        if (supervisor != null) supervisor.close();
        if (transfer != null) transfer.close();
        stopSelf();
    }

    @Override public void onDestroy() {
        destroyed = true;
        if (supervisor != null) supervisor.close();
        if (transfer != null) transfer.close();
        super.onDestroy();
    }
}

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
    private boolean destroyed;

    final class LocalBinder extends Binder {
        CoreService service() { return CoreService.this; }
    }

    @Override public void onCreate() {
        super.onCreate();
        transfer = new TransferProcessSupervisor(this,
                line -> Log.i("FlickTV", "transferd: " + line));
        supervisor = new CoreProcessSupervisor(instance -> {
            File binary = new File(getApplicationInfo().nativeLibraryDir, "libflicktv.so");
            List<String> command = new ArrayList<>();
            command.add(binary.getAbsolutePath());
            command.add("-port");
            command.add("0");
            command.add("-instance-id");
            command.add(instance);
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
            command.add("-state-dir");
            command.add(new File(getFilesDir(), "core-state").getAbsolutePath());
            if (transfer != null && transfer.ensureRunning()) {
                command.add("-transfer-url");
                command.add(transfer.endpoint());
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

    @Override public int onStartCommand(Intent intent, int flags, int startId) { return START_NOT_STICKY; }

    @Override public void onTaskRemoved(Intent rootIntent) {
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

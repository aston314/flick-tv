package tv.flick.local;

import android.app.Service;
import android.content.Intent;
import android.os.Binder;
import android.os.IBinder;
import android.util.Log;
import java.io.File;

public final class CoreService extends Service {
    private final IBinder binder = new LocalBinder();
    private CoreProcessSupervisor supervisor;
    private boolean destroyed;

    final class LocalBinder extends Binder {
        CoreService service() { return CoreService.this; }
    }

    @Override public void onCreate() {
        super.onCreate();
        supervisor = new CoreProcessSupervisor(instance -> {
            File binary = new File(getApplicationInfo().nativeLibraryDir, "libflicktv.so");
            return new ProcessBuilder(
                    binary.getAbsolutePath(),
                    "-port", "0",
                    "-instance-id", instance,
                    "-fixture"
            ).redirectErrorStream(true).start();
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

    @Override public void onDestroy() {
        destroyed = true;
        if (supervisor != null) supervisor.close();
        super.onDestroy();
    }
}

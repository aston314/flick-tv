package tv.flick.local;

import android.os.Build;
import java.io.IOException;
import java.util.Map;
import java.util.WeakHashMap;

// Never wait for a native subprocess on the Android main thread.
final class ProcessCleanup {
    private static final Map<Process, Boolean> stopping = new WeakHashMap<>();
    private ProcessCleanup() {}

    // Service recreation may happen before a previous asynchronous teardown
    // finishes. Each executable shares one state directory; refuse overlap.
    static final class Slot {
        private Process previous;
        synchronized Process launch(CoreProcessSupervisor.Launcher launcher, String instance) throws IOException {
            long deadline = System.nanoTime() + 5000000000L;
            while (CoreProcessSupervisor.running(previous) && System.nanoTime() < deadline) {
                try { Thread.sleep(50); } catch (InterruptedException error) {
                    Thread.currentThread().interrupt();
                    throw new IOException("process startup interrupted", error);
                }
            }
            if (CoreProcessSupervisor.running(previous)) throw new IOException("previous process has not exited");
            previous = launcher.launch(instance);
            return previous;
        }
    }

    static final Slot CORE = new Slot();
    static final Slot TRANSFER = new Slot();
    static void stop(Process child) {
        if (child == null) return;
        synchronized (stopping) {
            if (stopping.put(child, true) != null) return;
        }
        child.destroy();
        Thread reaper = new Thread(() -> {
            long deadline = System.nanoTime() + 1500000000L;
            while (CoreProcessSupervisor.running(child) && System.nanoTime() < deadline) {
                try { Thread.sleep(50); } catch (InterruptedException ignored) { break; }
            }
            if (CoreProcessSupervisor.running(child)) {
                if (Build.VERSION.SDK_INT >= 26) child.destroyForcibly();
                else child.destroy();
            }
            deadline = System.nanoTime() + 1500000000L;
            while (CoreProcessSupervisor.running(child) && System.nanoTime() < deadline) {
                try { Thread.sleep(50); } catch (InterruptedException ignored) { return; }
            }
            // Never park a reaper forever. The corresponding slot still tracks
            // a surviving process and refuses a second process on that state dir.
            if (!CoreProcessSupervisor.running(child)) {
                try { child.waitFor(); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
            }
        }, "flick-tv-process-reaper");
        reaper.setDaemon(true);
        reaper.start();
    }
}

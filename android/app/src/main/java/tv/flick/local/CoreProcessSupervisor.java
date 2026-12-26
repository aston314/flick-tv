package tv.flick.local;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;


final class CoreProcessSupervisor {
    interface Launcher { Process launch(String instance) throws IOException; }
    interface Listener { void stopped(); void log(String line); }

    private final Launcher launcher;
    private final Listener listener;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private Process process;
    private CoreEndpoint endpoint;
    private String launchInstance;
    private long generation;
    private boolean starting, closed, failed;
    private final long readyTimeoutMillis;

    CoreProcessSupervisor(Launcher launcher, Listener listener) {
        this(launcher, listener, 15000);
    }

    CoreProcessSupervisor(Launcher launcher, Listener listener, long readyTimeoutMillis) {
        this.launcher = launcher;
        this.listener = listener;
        this.readyTimeoutMillis = readyTimeoutMillis;
    }

    synchronized CoreEndpoint endpoint() { return endpoint; }
    synchronized boolean failed() { return failed; }

    synchronized boolean ensureRunning() {
        if (closed) return false;
        if (starting || running(process)) return true;
        failed = false;
        starting = true;
        endpoint = null;
        final long token = ++generation;
        worker.execute(() -> launch(token));
        return true;
    }

    private void launch(long token) {
        final String instance = UUID.randomUUID().toString();
        Process child = null;
        try {
            synchronized (this) {
                if (closed || generation != token) return;
                launchInstance = instance;
            }
            child = ProcessCleanup.CORE.launch(launcher, instance);
            synchronized (this) {
                if (closed || generation != token) { ProcessCleanup.stop(child); return; }
                process = child;
                final Process owned = child;
                Thread reader = new Thread(() -> read(owned, instance, token), "flick-tv-core-output");
                reader.setDaemon(true);
                reader.start();
                long deadline = System.nanoTime() + readyTimeoutMillis * 1000000L;
                while (!closed && generation == token && endpoint == null && running(child)
                        && System.nanoTime() < deadline) wait(100);
                if (!closed && generation == token && endpoint != null && running(child)) {
                    starting = false;
                    return;
                }
            }
            fail(token, child, "core readiness timed out or process exited");
        } catch (IOException | RuntimeException error) {
            fail(token, child, "core launch failed: " + error.getClass().getSimpleName());
        } catch (InterruptedException interrupted) {
            fail(token, child, "core startup interrupted");
            Thread.currentThread().interrupt();
        }
    }

    // Sidecar endpoint changes invalidate core's immutable transfer URL.
    synchronized void invalidate(String expectedInstance) {
        if (expectedInstance != null && expectedInstance.equals(launchInstance)) invalidate();
    }

    synchronized void invalidate() {
        if (closed) return;
        detach();
        failed = true;
    }

    synchronized void restart() {
        if (closed) return;
        detach();
        ensureRunning();
    }

    synchronized void close() {
        if (closed) return;
        closed = true;
        detach();
        worker.shutdownNow();
    }

    private void detach() {
        Process child = process;
        process = null;
        endpoint = null;
        launchInstance = null;
        generation++;
        starting = false;
        notifyAll();
        if (child != null) ProcessCleanup.stop(child);
    }

    static boolean running(Process child) {
        if (child == null) return false;
        try { child.exitValue(); return false; }
        catch (IllegalThreadStateException alive) { return true; }
    }

    private void fail(long token, Process child, String message) {
        boolean current;
        synchronized (this) {
            current = !closed && generation == token;
            if (current) {
                detach();
                failed = true;
            }
        }
        if (!current && child != null) ProcessCleanup.stop(child);
        if (current) { listener.log(message); listener.stopped(); }
    }

    private void read(Process child, String instance, long token) {
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(child.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                synchronized (this) {
                    if (closed || process != child || generation != token) continue;
                    CoreEndpoint ready = CoreEndpoint.parse(line, instance);
                    if (ready != null && endpoint == null) { endpoint = ready; notifyAll(); }
                    else listener.log(line);
                }
            }
        } catch (IOException ignored) {
        } finally {
            fail(token, child, "core process stopped");
        }
    }
}

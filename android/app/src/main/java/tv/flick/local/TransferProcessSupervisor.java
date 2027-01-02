package tv.flick.local;

import android.content.Context;
import java.io.BufferedReader;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

final class TransferProcessSupervisor implements AutoCloseable {
    interface Listener { void log(String line); void stopped(ReadyEndpoint endpoint); }
    static final class ReadyEndpoint {
        final String url;
        ReadyEndpoint(int port) { url = "http://127.0.0.1:" + port; }
    }

    private final CoreProcessSupervisor.Launcher launcher;
    private final long timeoutMillis;
    private final Listener listener;
    private Process process;
    private ReadyEndpoint endpoint;
    private boolean closed;
    private boolean starting;
    private long generation;

    TransferProcessSupervisor(Context context, Listener listener) {
        this(instance -> launch(context.getApplicationContext(), instance), listener, 15000);
    }

    TransferProcessSupervisor(CoreProcessSupervisor.Launcher launcher, Listener listener, long timeoutMillis) {
        this.launcher = launcher;
        this.listener = listener;
        this.timeoutMillis = timeoutMillis;
    }

    // Called on the core's worker; never hold the monitor across process creation.
    boolean ensureRunning() {
        final long token;
        synchronized (this) {
            if (closed) return false;
            if (running(process) && endpoint != null) return true;
            if (starting) return false;
            starting = true;
            token = ++generation;
            endpoint = null;
            if (process != null) { ProcessCleanup.stop(process); process = null; }
        }
        try {
            return start(token);
        } finally {
            synchronized (this) {
                if (generation == token) starting = false;
                notifyAll();
            }
        }
    }

    private static Process launch(Context context, String instance) throws IOException {
        File binary = new File(context.getApplicationInfo().nativeLibraryDir,
                "libflicktv-torrserver.so");
        File stateDir = new File(context.getFilesDir(), "torrserver-state");
        if (!stateDir.mkdirs() && !stateDir.isDirectory()) {
            throw new IOException("torrent state directory unavailable");
        }
        List<String> command = new ArrayList<>();
        command.add(binary.getAbsolutePath());
        command.add("--port");
        command.add("0");
        command.add("--instance-id");
        command.add(instance);
        command.add("--state-dir");
        command.add(stateDir.getAbsolutePath());
        command.add("--playback-cache-mib");
        command.add("64");
        command.add("--parent-pid");
        command.add(Integer.toString(android.os.Process.myPid()));
        ProcessBuilder builder = new ProcessBuilder(command).redirectErrorStream(true);
        // Android Go may use MADV_FREE: released heap remains reported as
        // resident until kernel memory pressure. This dedicated sidecar uses
        // MADV_DONTNEED so its free pages are returned promptly at cache close.
        builder.environment().put("GODEBUG", reclaimDebugFlags(builder.environment().get("GODEBUG")));
        return builder.start();
    }

    static String reclaimDebugFlags(String existing) {
        StringBuilder flags = new StringBuilder();
        if (existing != null) {
            for (String flag : existing.split(",")) {
                if (flag.isEmpty() || flag.startsWith("madvdontneed=")) continue;
                if (flags.length() > 0) flags.append(',');
                flags.append(flag);
            }
        }
        if (flags.length() > 0) flags.append(',');
        return flags.append("madvdontneed=1").toString();
    }

    private boolean start(long token) {
        String instance = UUID.randomUUID().toString();
        final Process child;
        try {
            child = ProcessCleanup.TRANSFER.launch(launcher, instance);
        } catch (IOException | RuntimeException error) {
            listener.log("torrent sidecar launch failed: " + error.getClass().getSimpleName());
            return false;
        }
        synchronized (this) {
            if (closed || generation != token) { ProcessCleanup.stop(child); return false; }
            process = child;
            Thread reader = new Thread(() -> readOutput(child, instance), "flick-tv-transfer-output");
            reader.setDaemon(true);
            reader.start();
            long deadline = System.nanoTime() + timeoutMillis * 1000000L;
            while (!closed && generation == token && endpoint == null && running(child)
                    && System.nanoTime() < deadline) {
                try { wait(100); } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
            if (process == child && endpoint != null && running(child) && !closed) return true;
            if (process == child) { process = null; endpoint = null; ProcessCleanup.stop(child); }
        }
        listener.log("torrent sidecar readiness timed out or process exited");
        return false;
    }

    synchronized String endpoint() { return endpoint == null ? null : endpoint.url; }
    synchronized ReadyEndpoint readyEndpoint() { return endpoint; }

    private void releaseAllPlayback(String activeEndpoint) {
        if (activeEndpoint == null) return;
        java.net.HttpURLConnection connection = null;
        try {
            connection = (java.net.HttpURLConnection) new java.net.URL(activeEndpoint + "/v1/torrents/release-all").openConnection();
            connection.setRequestMethod("POST");
            connection.setConnectTimeout(1200);
            connection.setReadTimeout(2500);
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(0);
            if (connection.getResponseCode() != 200) listener.log("playback cache release returned HTTP " + connection.getResponseCode());
        } catch (Exception error) {
            listener.log("playback cache release failed: " + error.getClass().getSimpleName());
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    @Override public synchronized void close() {
        if (closed) return;
        closed = true;
        generation++;
        String activeEndpoint = endpoint == null ? null : endpoint.url;
        endpoint = null;
        Process child = process;
        process = null;
        new Thread(() -> {
            releaseAllPlayback(activeEndpoint);
            if (child != null) ProcessCleanup.stop(child);
        }, "flick-tv-playback-cache-release").start();
        notifyAll();
    }

    private void readOutput(Process child, String instance) {
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(child.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                synchronized (this) {
                    if (closed || process != child) continue;
                    String[] parts = line.trim().split("\\s+");
                    if (parts.length == 3 && "FLICK_TV_TRANSFERD_READY".equals(parts[0]) && instance.equals(parts[2])) {
                        try {
                            int port = Integer.parseInt(parts[1]);
                            if (port < 1 || port > 65535) continue;
                            if (endpoint == null) endpoint = new ReadyEndpoint(port);
                            notifyAll();
                            continue;
                        } catch (NumberFormatException ignored) {
                            // Keep the original line for diagnostics.
                        }
                    }
                }
                listener.log(line);
            }
        } catch (IOException error) {
            listener.log("torrent sidecar output stopped: " + error.getClass().getSimpleName());
        } finally {
            ReadyEndpoint stoppedEndpoint = null;
            synchronized (this) {
                if (process == child) {
                    if (!closed) stoppedEndpoint = endpoint;
                    process = null;
                    endpoint = null;
                    notifyAll();
                }
            }
            ProcessCleanup.stop(child);
            if (stoppedEndpoint != null) { listener.log("torrent sidecar stopped; core must reconnect"); listener.stopped(stoppedEndpoint); }
        }
    }

    private static boolean running(Process child) {
        if (child == null) return false;
        try {
            child.exitValue();
            return false;
        } catch (IllegalThreadStateException alive) {
            return true;
        }
    }
}

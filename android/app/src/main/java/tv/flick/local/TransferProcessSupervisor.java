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
    interface Listener { void log(String line); }

    private final Context context;
    private final Listener listener;
    private Process process;
    private String endpoint;
    private boolean closed;

    TransferProcessSupervisor(Context context, Listener listener) {
        this.context = context.getApplicationContext();
        this.listener = listener;
    }

    synchronized boolean ensureRunning() {
        if (closed) return false;
        if (running(process) && endpoint != null) return true;
        endpoint = null;
        File binary = new File(context.getApplicationInfo().nativeLibraryDir,
                "libflicktv-transferd.so");
        File downloadDir = new File(context.getFilesDir(), "torrent-downloads");
        File stateDir = new File(context.getFilesDir(), "torrent-state");
        if (!downloadDir.mkdirs() && !downloadDir.isDirectory()) {
            listener.log("torrent download directory unavailable");
            return false;
        }
        if (!stateDir.mkdirs() && !stateDir.isDirectory()) {
            listener.log("torrent state directory unavailable");
            return false;
        }
        List<String> command = new ArrayList<>();
        command.add(binary.getAbsolutePath());
        command.add("--port");
        command.add("0");
        command.add("--instance-id");
        command.add(UUID.randomUUID().toString());
        command.add("--download-dir");
        command.add(downloadDir.getAbsolutePath());
        command.add("--state-dir");
        command.add(stateDir.getAbsolutePath());
        command.add("--playback-cache-mib");
        command.add("512");
        try {
            process = new ProcessBuilder(command).redirectErrorStream(true).start();
        } catch (IOException error) {
            listener.log("torrent sidecar launch failed: " + error.getClass().getSimpleName());
            process = null;
            return false;
        }
        Thread reader = new Thread(() -> readOutput(process), "flick-tv-transfer-output");
        reader.setDaemon(true);
        reader.start();
        long deadline = System.currentTimeMillis() + 15000;
        while (!closed && endpoint == null && running(process)
                && System.currentTimeMillis() < deadline) {
            try { wait(160); } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
                return false;
            }
        }
        return endpoint != null && running(process);
    }

    synchronized String endpoint() { return endpoint; }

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
        String activeEndpoint = endpoint;
        endpoint = null;
        Process child = process;
        process = null;
        new Thread(() -> {
            releaseAllPlayback(activeEndpoint);
            if (child != null) child.destroy();
        }, "flick-tv-playback-cache-release").start();
        notifyAll();
    }

    private void readOutput(Process child) {
        try (BufferedReader reader = new BufferedReader(
                new InputStreamReader(child.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                synchronized (this) {
                    if (closed || process != child) continue;
                    String[] parts = line.trim().split("\\s+");
                    if (parts.length >= 2 && "FLICK_TV_TRANSFERD_READY".equals(parts[0])) {
                        try {
                            int port = Integer.parseInt(parts[1]);
                            endpoint = "http://127.0.0.1:" + port;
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
            synchronized (this) {
                if (process == child) {
                    process = null;
                    endpoint = null;
                    notifyAll();
                }
            }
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

package tv.flick.local;

import android.net.Uri;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DataSpec;
import androidx.media3.exoplayer.hls.playlist.DefaultHlsPlaylistParserFactory;
import androidx.media3.exoplayer.hls.playlist.HlsMediaPlaylist;
import androidx.media3.exoplayer.hls.playlist.HlsMultivariantPlaylist;
import androidx.media3.exoplayer.hls.playlist.HlsPlaylist;
import androidx.media3.exoplayer.hls.playlist.HlsPlaylistParserFactory;
import androidx.media3.exoplayer.upstream.ParsingLoadable;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.SequenceInputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** Adds a fail-open in-memory VOD playlist filter in front of Media3's parser. */
@UnstableApi
final class HlsAdPlaylistParserFactory implements HlsPlaylistParserFactory {
    private static final String TAG = "FlickHlsAdFilter";
    private static final int MAX_PLAYLIST_BYTES = 512 * 1024;
    private static final int MAX_PROBE_BYTES = 4096;
    private static final long PROBE_BUDGET_MS = 3000;
    private static final long PTS_CACHE_TTL_MS = 10 * 60 * 1000L;
    private static final int PTS_CACHE_LIMIT = 512;
    private static final ConcurrentHashMap<String, PtsCacheEntry> PTS_CACHE = new ConcurrentHashMap<>();
    private static final ThreadPoolExecutor PROBES = new ThreadPoolExecutor(
            8, 8, 30, TimeUnit.SECONDS, new ArrayBlockingQueue<Runnable>(HlsAdFilter.MAX_PTS_SAMPLES),
            runnable -> {
                Thread thread = new Thread(runnable, "flick-hls-pts");
                thread.setDaemon(true);
                return thread;
            }, new ThreadPoolExecutor.DiscardPolicy());

    private final HlsPlaylistParserFactory delegate = new DefaultHlsPlaylistParserFactory();
    private final DataSource.Factory probeDataSources;
    private final String requestHeaderFingerprint;

    private static final class PtsCacheEntry {
        final Long ptsMillis;
        final long cachedAt;
        PtsCacheEntry(Long ptsMillis, long cachedAt) { this.ptsMillis = ptsMillis; this.cachedAt = cachedAt; }
    }

    private static final class PlaylistBytes {
        final byte[] bytes;
        final InputStream replay;
        PlaylistBytes(byte[] bytes, InputStream replay) { this.bytes = bytes; this.replay = replay; }
    }

    HlsAdPlaylistParserFactory(DataSource.Factory probeDataSources, Map<String, String> requestHeaders) {
        this.probeDataSources = probeDataSources;
        this.requestHeaderFingerprint = requestHeaders == null ? "" : Integer.toHexString(requestHeaders.hashCode());
    }

    @Override public ParsingLoadable.Parser<HlsPlaylist> createPlaylistParser() {
        return wrap(delegate.createPlaylistParser());
    }

    @Override public ParsingLoadable.Parser<HlsPlaylist> createPlaylistParser(
            HlsMultivariantPlaylist multivariantPlaylist,
            @Nullable HlsMediaPlaylist previousMediaPlaylist) {
        return wrap(delegate.createPlaylistParser(multivariantPlaylist, previousMediaPlaylist));
    }

    private ParsingLoadable.Parser<HlsPlaylist> wrap(ParsingLoadable.Parser<HlsPlaylist> parser) {
        return (uri, input) -> {
            PlaylistBytes read = readBounded(input, MAX_PLAYLIST_BYTES);
            if (read.bytes == null) {
                // Large or unusual manifests pass directly to Media3 without being rewritten.
                return parser.parse(uri, read.replay);
            }
            byte[] bytes = read.bytes;
            String source = new String(bytes, StandardCharsets.UTF_8);
            HlsAdFilter.Result result;
            try {
                result = HlsAdFilter.filter(uri.toString(), source, this::probePts);
            } catch (Throwable error) {
                Log.w(TAG, "filter failed; keeping source playlist", error);
                result = null;
            }
            if (result == null || !result.changed()) {
                return parser.parse(uri, new ByteArrayInputStream(bytes));
            }
            Log.i(TAG, "removed=" + result.removedSegments + " seconds="
                    + String.format(java.util.Locale.US, "%.2f", result.removedMillis / 1000d)
                    + " reason=" + result.reason + " host=" + safeHost(uri));
            return parser.parse(uri, new ByteArrayInputStream(result.playlist.getBytes(StandardCharsets.UTF_8)));
        };
    }

    @Nullable private Map<String, Long> probePts(List<String> urls) {
        if (urls == null || urls.isEmpty()) return Collections.emptyMap();
        final Map<String, Long> results = new ConcurrentHashMap<>();
        List<Future<?>> futures = new ArrayList<>();
        long now = android.os.SystemClock.elapsedRealtime();
        long deadline = android.os.SystemClock.elapsedRealtime() + PROBE_BUDGET_MS;
        for (String url : urls) {
            if (url == null || url.isEmpty() || futures.size() >= HlsAdFilter.MAX_PTS_SAMPLES) break;
            String cacheKey = requestHeaderFingerprint + "\n" + url;
            PtsCacheEntry cached = PTS_CACHE.get(cacheKey);
            if (cached != null && now - cached.cachedAt <= PTS_CACHE_TTL_MS) {
                if (cached.ptsMillis != null) results.put(url, cached.ptsMillis);
                continue;
            }
            try {
                futures.add(PROBES.submit(() -> {
                    Long pts = readPts(url);
                    PTS_CACHE.put(cacheKey, new PtsCacheEntry(pts, android.os.SystemClock.elapsedRealtime()));
                    if (pts != null) results.put(url, pts);
                }));
            } catch (Throwable rejected) {
                break;
            }
        }
        for (Future<?> future : futures) {
            long left = deadline - android.os.SystemClock.elapsedRealtime();
            if (left <= 0) break;
            try { future.get(left, TimeUnit.MILLISECONDS); }
            catch (Throwable ignored) { future.cancel(true); }
        }
        for (Future<?> future : futures) if (!future.isDone()) future.cancel(true);
        if (PTS_CACHE.size() > PTS_CACHE_LIMIT) {
            long cutoff = android.os.SystemClock.elapsedRealtime() - PTS_CACHE_TTL_MS;
            for (Map.Entry<String, PtsCacheEntry> entry : PTS_CACHE.entrySet()) {
                if (entry.getValue().cachedAt < cutoff) PTS_CACHE.remove(entry.getKey(), entry.getValue());
            }
            if (PTS_CACHE.size() > PTS_CACHE_LIMIT) PTS_CACHE.clear();
        }
        return results;
    }

    @Nullable private Long readPts(String url) {
        DataSource source = null;
        try {
            source = probeDataSources.createDataSource();
            DataSpec spec = new DataSpec.Builder().setUri(Uri.parse(url)).setPosition(0).setLength(MAX_PROBE_BYTES).build();
            source.open(spec);
            byte[] bytes = new byte[MAX_PROBE_BYTES];
            int count = 0;
            while (count < bytes.length) {
                int read = source.read(bytes, count, bytes.length - count);
                if (read < 0) break;
                if (read == 0) continue;
                count += read;
            }
            return HlsAdFilter.extractVideoPts(bytes, count);
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (source != null) try { source.close(); } catch (IOException ignored) {}
        }
    }

    private static PlaylistBytes readBounded(InputStream input, int limit) throws IOException {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int total = 0;
        while (true) {
            int read = input.read(buffer, 0, Math.min(buffer.length, limit + 1 - total));
            if (read < 0) return new PlaylistBytes(output.toByteArray(), null);
            output.write(buffer, 0, read);
            total += read;
            if (total > limit) {
                InputStream replay = new SequenceInputStream(new ByteArrayInputStream(output.toByteArray()), input);
                return new PlaylistBytes(null, replay);
            }
        }
    }

    private static String safeHost(Uri uri) {
        String host = uri.getHost();
        return host == null ? "unknown" : host;
    }
}

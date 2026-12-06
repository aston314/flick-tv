package tv.flick.local;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

import java.util.HashMap;
import java.util.Map;

public final class HlsAdFilterTest {
    private static final String PLAYLIST = "https://cdn.example/watch/list.m3u8";

    @Test public void adFilteringIsScopedOnlyToTheFiveRegionalProviders() {
        for (String provider : new String[]{"ffzy", "maoyan", "yzzy", "lzi", "rycj"}) {
            assertTrue(provider, HlsAdFilter.enabledForProvider(provider));
        }
        for (String provider : new String[]{"vidrock", "hexa", "", "unknown"}) {
            assertFalse(provider, HlsAdFilter.enabledForProvider(provider));
        }
        assertFalse(HlsAdFilter.enabledForProvider(null));
    }

    @Test public void ptsJumpAndResumeRemovesOnlyTheBoundedDiscontinuityGroup() {
        String source = playlist(
                segment(80, "v01.ts"), segment(80, "v02.ts"), segment(80, "v03.ts"),
                "#EXT-X-DISCONTINUITY", segment(15, "x01.ts"),
                "#EXT-X-DISCONTINUITY", segment(80, "v04.ts"), segment(80, "v05.ts"), segment(80, "v06.ts"));
        Map<String, Long> pts = new HashMap<>();
        pts.put(url("v01.ts"), 0L);
        pts.put(url("x01.ts"), 800_000L); // discontinuous insert
        pts.put(url("v04.ts"), 240_000L); // main program resumes at the expected PTS

        HlsAdFilter.Result result = HlsAdFilter.filter(PLAYLIST, source, urls -> pts);

        assertTrue(result.changed());
        assertEquals("pts-continuity", result.reason);
        assertEquals(1, result.removedSegments);
        assertEquals(15_000L, result.removedMillis);
        assertFalse(result.playlist.contains("x01.ts"));
        assertTrue(result.playlist.contains("v03.ts"));
        assertTrue(result.playlist.contains("v04.ts"));
    }

    @Test public void strongAdUrlCanRemoveWithoutPtsButNoCandidateKeepsOriginalExactly() {
        String source = playlist(
                segment(10, "v01.ts"), segment(10, "v02.ts"), segment(10, "v03.ts"),
                segment(10, "ads/preroll-1.ts"), segment(10, "v04.ts"), segment(10, "v05.ts"));
        HlsAdFilter.Result result = HlsAdFilter.filter(PLAYLIST, source, urls -> null);
        assertTrue(result.changed());
        assertEquals("url-rule", result.reason);
        assertFalse(result.playlist.contains("preroll-1.ts"));

        String ordinary = playlist(segment(10, "v01.ts"), segment(10, "v02.ts"), segment(10, "v03.ts"),
                segment(10, "v04.ts"), segment(10, "v05.ts"));
        HlsAdFilter.Result unchanged = HlsAdFilter.filter(PLAYLIST, ordinary, urls -> null);
        assertFalse(unchanged.changed());
        assertEquals(ordinary, unchanged.playlist);
    }

    @Test public void weakUrlOutlierNeedsPtsConfirmation() {
        String source = playlist(
                segment(80, "https://cdn.example/vod/v01.ts"),
                segment(80, "https://cdn.example/vod/v02.ts"),
                "#EXT-X-DISCONTINUITY", segment(15, "https://edge.example/random-91.ts"),
                "#EXT-X-DISCONTINUITY", segment(80, "https://cdn.example/vod/v03.ts"),
                segment(80, "https://cdn.example/vod/v04.ts"));
        HlsAdFilter.Result withoutPts = HlsAdFilter.filter(PLAYLIST, source, urls -> null);
        assertFalse("URL variation alone must not remove a segment", withoutPts.changed());

        Map<String, Long> pts = new HashMap<>();
        pts.put("https://cdn.example/vod/v01.ts", 0L);
        pts.put("https://edge.example/random-91.ts", 700_000L);
        pts.put("https://cdn.example/vod/v03.ts", 160_000L);
        HlsAdFilter.Result confirmed = HlsAdFilter.filter(PLAYLIST, source, urls -> pts);
        assertTrue(confirmed.changed());
        assertEquals("url-pts", confirmed.reason);
        assertFalse(confirmed.playlist.contains("random-91.ts"));
    }

    @Test public void masterLiveAndOverBudgetPlaylistsAreNeverRewritten() {
        String master = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nmedia.m3u8\n";
        assertEquals(master, HlsAdFilter.filter(PLAYLIST, master, urls -> { throw new AssertionError(); }).playlist);
        String live = "#EXTM3U\n#EXTINF:10,\na.ts\n";
        assertEquals(live, HlsAdFilter.filter(PLAYLIST, live, urls -> { throw new AssertionError(); }).playlist);

        StringBuilder tooMany = new StringBuilder("#EXTM3U\n");
        for (int i = 0; i < 3001; i++) tooMany.append(segment(1, "v" + i + ".ts"));
        tooMany.append("#EXT-X-ENDLIST\n");
        String original = tooMany.toString();
        assertEquals(original, HlsAdFilter.filter(PLAYLIST, original, urls -> { throw new AssertionError(); }).playlist);
    }

    @Test public void candidateMustPassRemovalBoundsAndLeaveThreeSegments() {
        String source = playlist(segment(80, "v01.ts"), segment(80, "v02.ts"),
                "#EXT-X-DISCONTINUITY", segment(15, "x01.ts"), segment(15, "x02.ts"),
                "#EXT-X-DISCONTINUITY", segment(80, "v03.ts"));
        Map<String, Long> pts = new HashMap<>();
        pts.put(url("v01.ts"), 0L); pts.put(url("x01.ts"), 500_000L); pts.put(url("v03.ts"), 160_000L);
        HlsAdFilter.Result result = HlsAdFilter.filter(PLAYLIST, source, urls -> pts);
        assertFalse(result.changed());
        assertEquals("candidate-rejected-by-bounds", result.reason);
        assertEquals(source, result.playlist);
    }

    @Test public void extractsOnlyVideoPesPtsAndHandlesTruncatedData() {
        byte[] pes = pesWithPts(123_456L);
        assertNotNull(HlsAdFilter.extractVideoPts(pes, pes.length));
        assertEquals(Long.valueOf(123_456L), HlsAdFilter.extractVideoPts(pes, pes.length));
        assertNull(HlsAdFilter.extractVideoPts(pes, 12));
        byte[] audio = pes.clone(); audio[3] = (byte) 0xC0;
        assertNull(HlsAdFilter.extractVideoPts(audio, audio.length));
    }

    private static byte[] pesWithPts(long millis) {
        byte[] bytes = new byte[14];
        bytes[2] = 1; bytes[3] = (byte) 0xE0; bytes[6] = (byte) 0x80; bytes[7] = (byte) 0x80; bytes[8] = 5;
        long pts = millis * 90L;
        bytes[9] = (byte) (0x21 | ((pts >> 29) & 0x0E));
        bytes[10] = (byte) (pts >> 22);
        bytes[11] = (byte) (1 | ((pts >> 14) & 0xFE));
        bytes[12] = (byte) (pts >> 7);
        bytes[13] = (byte) (1 | ((pts << 1) & 0xFE));
        return bytes;
    }

    private static String url(String path) { return "https://cdn.example/watch/" + path; }

    private static String segment(int seconds, String path) {
        return "#EXTINF:" + seconds + ".000,\n" + path + "\n";
    }

    private static String playlist(String... lines) {
        StringBuilder result = new StringBuilder("#EXTM3U\n#EXT-X-VERSION:3\n");
        for (String line : lines) result.append(line).append('\n');
        return result.append("#EXT-X-ENDLIST\n").toString();
    }
}

package tv.flick.local;

import java.net.URI;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Arrays;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/** Conservative, fail-open HLS VOD ad segment classifier. */
final class HlsAdFilter {
    static final int MAX_SEGMENTS = 3000;
    static final int MAX_PTS_SAMPLES = 64;
    static final double MAX_REMOVED_RATIO = 0.20d;
    static final long MAX_REMOVED_MS = 90_000L;
    static final int MIN_REMAINING_SEGMENTS = 3;
    private static final long PTS_WRAP_MS = (1L << 33) * 1000L / 90_000L;
    private static final long PTS_JUMP_MS = 5_000L;
    private static final long PTS_RESUME_TOLERANCE_MS = 3_000L;
    private static final Pattern STRONG_AD_URL = Pattern.compile(
            "(?:^|[/._-])(?:advert(?:isement|ising)?|commercial|preroll|postroll|interstitial|sponsor|vast)(?:$|[/._?&=-])",
            Pattern.CASE_INSENSITIVE);
    private static final Set<String> REGIONAL_PROVIDERS = new HashSet<>(Arrays.asList(
            "ffzy", "maoyan", "yzzy", "lzi", "rycj"));

    interface PtsProbe {
        Map<String, Long> probe(List<String> segmentUrls);
    }

    static final class Result {
        final String playlist;
        final int removedSegments;
        final long removedMillis;
        final String reason;

        Result(String playlist, int removedSegments, long removedMillis, String reason) {
            this.playlist = playlist;
            this.removedSegments = removedSegments;
            this.removedMillis = removedMillis;
            this.reason = reason;
        }

        boolean changed() { return removedSegments > 0; }
    }

    private static final class Segment {
        final int extinfLine;
        final int uriLine;
        final int group;
        final long durationMs;
        final String uri;
        String absoluteUri;

        Segment(int extinfLine, int uriLine, int group, long durationMs, String uri) {
            this.extinfLine = extinfLine;
            this.uriLine = uriLine;
            this.group = group;
            this.durationMs = durationMs;
            this.uri = uri;
        }
    }

    private static final class Group {
        final int id;
        final List<Segment> segments = new ArrayList<>();
        long durationMs;
        Group(int id) { this.id = id; }
        String firstUri() { return segments.isEmpty() ? "" : segments.get(0).absoluteUri; }
    }

    private HlsAdFilter() {}

    static boolean enabledForProvider(String providerId) {
        return providerId != null && REGIONAL_PROVIDERS.contains(providerId);
    }

    /** Reads the first MPEG-TS video PES PTS from a bounded segment prefix. */
    static Long extractVideoPts(byte[] data, int length) {
        if (data == null || length < 14) return null;
        int end = Math.min(length, data.length);
        for (int i = 0; i + 14 <= end; i++) {
            if (u(data[i]) != 0 || u(data[i + 1]) != 0 || u(data[i + 2]) != 1
                    || (u(data[i + 3]) & 0xF0) != 0xE0) continue;
            int flags = u(data[i + 7]);
            if ((flags & 0x80) == 0 || u(data[i + 8]) < 5) continue;
            int p = i + 9;
            if (p + 5 > end) continue;
            int b0 = u(data[p]), b1 = u(data[p + 1]), b2 = u(data[p + 2]);
            int b3 = u(data[p + 3]), b4 = u(data[p + 4]);
            if ((b0 & 1) == 0 || (b2 & 1) == 0 || (b4 & 1) == 0) continue;
            long pts90k = ((long) ((b0 >> 1) & 0x07) << 30)
                    | ((long) b1 << 22)
                    | ((long) ((b2 >> 1) & 0x7F) << 15)
                    | ((long) b3 << 7)
                    | ((long) ((b4 >> 1) & 0x7F));
            return pts90k * 1000L / 90_000L;
        }
        return null;
    }

    private static int u(byte value) { return value & 0xFF; }

    static Result filter(String playlistUrl, String source, PtsProbe probe) {
        if (source == null || source.length() > 512 * 1024 || !source.contains("#EXTM3U")
                || source.contains("#EXT-X-STREAM-INF") || !source.contains("#EXT-X-ENDLIST")) {
            return unchanged(source, "not-vod-media-playlist");
        }
        String newline = source.contains("\r\n") ? "\r\n" : "\n";
        String[] lines = source.replace("\r\n", "\n").split("\n", -1);
        List<Segment> segments = parseSegments(playlistUrl, lines);
        if (segments.size() < 5 || segments.size() > MAX_SEGMENTS
                || containsUnsupportedContainerTags(lines)) {
            return unchanged(source, "unsupported-or-out-of-range");
        }
        List<Group> groups = groups(segments);
        Set<Integer> explicit = explicitUrlCandidates(segments);
        Set<Integer> urlOutliers = explicit.isEmpty() ? urlPrefixCandidates(segments) : Collections.<Integer>emptySet();
        Set<Integer> ptsCandidates = Collections.emptySet();
        Map<String, Long> pts = Collections.emptyMap();
        if (probe != null && !groups.isEmpty()) {
            List<String> samples = ptsSamples(groups, segments, explicit, urlOutliers);
            try {
                pts = probe.probe(samples);
            } catch (Throwable ignored) {
                pts = Collections.emptyMap();
            }
            ptsCandidates = ptsDiscontinuityCandidates(groups, pts);
        }

        Set<Integer> selected = new LinkedHashSet<>();
        String reason = "";
        if (!explicit.isEmpty()) {
            selected.addAll(explicit);
            reason = "url-rule";
        } else if (!urlOutliers.isEmpty() && intersectsAnyGroup(urlOutliers, ptsCandidates)) {
            for (int index : urlOutliers) if (ptsCandidates.contains(index)) selected.add(index);
            reason = "url-pts";
        } else if (!ptsCandidates.isEmpty()) {
            selected.addAll(ptsCandidates);
            reason = "pts-continuity";
        } else {
            Set<Integer> shortGroups = shortAdGroups(groups);
            if (!shortGroups.isEmpty() && containsAll(shortGroups, ptsCandidates)) {
                selected.addAll(shortGroups);
                reason = "short-pts-group";
            }
        }

        if (selected.isEmpty()) return unchanged(source, "no-candidate");
        long removedMillis = 0;
        for (int index : selected) removedMillis += segments.get(index).durationMs;
        if (segments.size() - selected.size() < MIN_REMAINING_SEGMENTS
                || selected.size() > Math.floor(segments.size() * MAX_REMOVED_RATIO)
                || removedMillis > MAX_REMOVED_MS) {
            return unchanged(source, "candidate-rejected-by-bounds");
        }

        boolean[] removedLines = new boolean[lines.length];
        for (int index : selected) {
            Segment segment = segments.get(index);
            removedLines[segment.extinfLine] = true;
            removedLines[segment.uriLine] = true;
            int start = segment.extinfLine - 1;
            while (start >= 0 && isSegmentTag(lines[start])) {
                if (!lines[start].startsWith("#EXT-X-DISCONTINUITY")) removedLines[start] = true;
                start--;
            }
        }
        StringBuilder output = new StringBuilder(source.length());
        boolean lastWasDiscontinuity = false;
        for (int i = 0; i < lines.length; i++) {
            if (removedLines[i]) continue;
            String line = lines[i];
            if (line.startsWith("#EXT-X-DISCONTINUITY")) {
                if (lastWasDiscontinuity) continue;
                lastWasDiscontinuity = true;
            } else if (!line.trim().isEmpty()) {
                lastWasDiscontinuity = false;
            }
            output.append(line);
            if (i + 1 < lines.length) output.append(newline);
        }
        String filtered = output.toString();
        if (filtered.equals(source) || !filtered.contains("#EXT-X-ENDLIST")) return unchanged(source, "rewrite-rejected");
        return new Result(filtered, selected.size(), removedMillis, reason);
    }

    private static Result unchanged(String source, String reason) {
        return new Result(source == null ? "" : source, 0, 0, reason);
    }

    private static boolean containsUnsupportedContainerTags(String[] lines) {
        for (String line : lines) {
            if (line.startsWith("#EXT-X-KEY:") && !line.contains("METHOD=NONE")) return true;
            if (line.startsWith("#EXT-X-BYTERANGE:") || line.startsWith("#EXT-X-MAP:")) return true;
        }
        return false;
    }

    private static List<Segment> parseSegments(String playlistUrl, String[] lines) {
        List<Segment> out = new ArrayList<>();
        int group = 0, extinf = -1;
        long duration = 0;
        for (int i = 0; i < lines.length; i++) {
            String line = lines[i].trim();
            if (line.startsWith("#EXT-X-DISCONTINUITY")) {
                group++;
            } else if (line.startsWith("#EXTINF:")) {
                extinf = i;
                int comma = line.indexOf(',');
                String number = line.substring(8, comma < 0 ? line.length() : comma).trim();
                try { duration = Math.max(0, Math.round(Double.parseDouble(number) * 1000d)); }
                catch (NumberFormatException ignored) { duration = 0; }
            } else if (!line.isEmpty() && !line.startsWith("#") && extinf >= 0) {
                Segment segment = new Segment(extinf, i, group, duration, line);
                segment.absoluteUri = resolve(playlistUrl, line);
                out.add(segment);
                extinf = -1;
                duration = 0;
            }
        }
        return out;
    }

    private static List<Group> groups(List<Segment> segments) {
        List<Group> groups = new ArrayList<>();
        Group current = null;
        for (Segment segment : segments) {
            if (current == null || current.id != segment.group) {
                current = new Group(segment.group);
                groups.add(current);
            }
            current.segments.add(segment);
            current.durationMs += segment.durationMs;
        }
        return groups;
    }

    private static Set<Integer> explicitUrlCandidates(List<Segment> segments) {
        Set<Integer> selected = new LinkedHashSet<>();
        for (int i = 0; i < segments.size(); i++) {
            String path = path(segments.get(i).absoluteUri);
            if (STRONG_AD_URL.matcher(path).find()) selected.add(i);
        }
        return selected;
    }

    private static Set<Integer> urlPrefixCandidates(List<Segment> segments) {
        Set<Integer> none = Collections.emptySet();
        int n = segments.size();
        if (n < 5 || n > MAX_SEGMENTS) return none;
        int[] anchors = new int[]{0, n / 2, n - 1};
        String base = "";
        int bestCount = 0;
        for (int anchor : anchors) {
            String candidate = segments.get(anchor).absoluteUri;
            int count = 0;
            for (Segment segment : segments) if (commonPrefix(candidate, segment.absoluteUri) >= 16) count++;
            if (count > bestCount) { base = candidate; bestCount = count; }
        }
        if (bestCount < Math.ceil(n * 0.60d) || bestCount >= n) return none;
        List<Integer> matchedPrefixLengths = new ArrayList<>();
        for (Segment segment : segments) {
            int prefix = commonPrefix(base, segment.absoluteUri);
            if (prefix >= 16) matchedPrefixLengths.add(prefix);
        }
        Collections.sort(matchedPrefixLengths);
        if (matchedPrefixLengths.isEmpty()) return none;
        int median = matchedPrefixLengths.get(matchedPrefixLengths.size() / 2);
        Set<Integer> outliers = new LinkedHashSet<>();
        for (int i = 0; i < n; i++) {
            if (commonPrefix(base, segments.get(i).absoluteUri) < median) outliers.add(i);
        }
        return outliers;
    }

    private static List<String> ptsSamples(List<Group> groups, List<Segment> segments,
                                           Set<Integer> explicit, Set<Integer> outliers) {
        Set<String> urls = new LinkedHashSet<>();
        int size = groups.size();
        int stride = Math.max(1, (int) Math.ceil(size / (double) MAX_PTS_SAMPLES));
        for (int i = 0; i < size && urls.size() < MAX_PTS_SAMPLES; i += stride) urls.add(groups.get(i).firstUri());
        if (size > 0) urls.add(groups.get(size - 1).firstUri());
        addCandidateNeighborhood(urls, segments, explicit);
        addCandidateNeighborhood(urls, segments, outliers);
        urls.remove("");
        return new ArrayList<>(urls);
    }

    private static void addCandidateNeighborhood(Set<String> urls, List<Segment> segments, Set<Integer> candidates) {
        for (int index : candidates) {
            if (index > 0) urls.add(segments.get(index - 1).absoluteUri);
            urls.add(segments.get(index).absoluteUri);
            if (index + 1 < segments.size()) urls.add(segments.get(index + 1).absoluteUri);
            if (urls.size() >= MAX_PTS_SAMPLES) return;
        }
    }

    private static Set<Integer> ptsDiscontinuityCandidates(List<Group> groups, Map<String, Long> pts) {
        Set<Integer> selected = new LinkedHashSet<>();
        if (pts == null || groups.size() < 3) return selected;
        for (int i = 1; i + 1 < groups.size(); i++) {
            Group before = groups.get(i - 1), current = groups.get(i), after = groups.get(i + 1);
            if (current.segments.size() > 40 || current.durationMs <= 0 || current.durationMs > MAX_REMOVED_MS) continue;
            Long beforePts = pts.get(before.firstUri()), currentPts = pts.get(current.firstUri()), afterPts = pts.get(after.firstUri());
            if (beforePts == null || currentPts == null || afterPts == null) continue;
            long expectedAfter = normalizePts(beforePts + before.durationMs);
            long currentDeviation = Math.abs(ptsDelta(currentPts, expectedAfter));
            long afterDeviation = Math.abs(ptsDelta(afterPts, expectedAfter));
            if (currentDeviation > PTS_JUMP_MS && afterDeviation <= PTS_RESUME_TOLERANCE_MS
                    && currentDeviation - afterDeviation > PTS_JUMP_MS) {
                for (Segment segment : current.segments) selected.add(segmentsIndex(groups, segment));
            }
        }
        return selected;
    }

    private static int segmentsIndex(List<Group> groups, Segment target) {
        int index = 0;
        for (Group group : groups) {
            for (Segment segment : group.segments) {
                if (segment == target) return index;
                index++;
            }
        }
        return -1;
    }

    private static Set<Integer> shortAdGroups(List<Group> groups) {
        Set<Integer> result = new LinkedHashSet<>();
        for (int i = 1; i + 1 < groups.size(); i++) {
            Group previous = groups.get(i - 1), candidate = groups.get(i), next = groups.get(i + 1);
            if (candidate.durationMs > 0 && candidate.durationMs <= 4_000 && candidate.segments.size() <= 40
                    && previous.durationMs >= 180_000 && next.durationMs >= 180_000) {
                for (Segment segment : candidate.segments) result.add(segmentsIndex(groups, segment));
            }
        }
        return result;
    }

    private static boolean intersectsAnyGroup(Set<Integer> urlOutliers, Set<Integer> ptsCandidates) {
        for (int index : urlOutliers) if (ptsCandidates.contains(index)) return true;
        return false;
    }

    private static boolean containsAll(Set<Integer> values, Set<Integer> container) {
        return !values.isEmpty() && container.containsAll(values);
    }

    private static String resolve(String base, String child) {
        try { return URI.create(base).resolve(child).toString(); }
        catch (Throwable ignored) { return child; }
    }

    private static String path(String value) {
        try { return URI.create(value).getPath().toLowerCase(Locale.ROOT); }
        catch (Throwable ignored) { return value.toLowerCase(Locale.ROOT); }
    }

    private static int commonPrefix(String a, String b) {
        int limit = Math.min(a.length(), b.length()), i = 0;
        while (i < limit && a.charAt(i) == b.charAt(i)) i++;
        return i;
    }

    private static long normalizePts(long value) {
        long wrap = PTS_WRAP_MS;
        long normalized = value % wrap;
        return normalized < 0 ? normalized + wrap : normalized;
    }

    private static long ptsDelta(long actual, long expected) {
        long diff = normalizePts(actual) - normalizePts(expected);
        if (diff > PTS_WRAP_MS / 2) diff -= PTS_WRAP_MS;
        else if (diff < -PTS_WRAP_MS / 2) diff += PTS_WRAP_MS;
        return diff;
    }

    private static boolean isSegmentTag(String line) {
        return line.startsWith("#EXTINF:") || line.startsWith("#EXT-X-PROGRAM-DATE-TIME:")
                || line.startsWith("#EXT-X-DATERANGE:") || line.startsWith("#EXT-X-CUE-OUT")
                || line.startsWith("#EXT-X-CUE-IN") || line.startsWith("#EXT-X-DISCONTINUITY");
    }
}

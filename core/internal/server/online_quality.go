package server

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/text/language"
)

func validOnlineMediaURL(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.Fragment != "" || strings.ContainsAny(raw, "\r\n") {
		return "", errors.New("invalid media URL")
	}
	host := strings.ToLower(u.Hostname())
	ip := net.ParseIP(host)
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") || !strings.Contains(host, ".") || (ip != nil && (ip.IsPrivate() || ip.IsLoopback() || ip.IsUnspecified() || ip.IsLinkLocalUnicast() || ip.IsMulticast())) {
		return "", errors.New("invalid media host")
	}
	return u.String(), nil
}

func onlineLanguageCode(raw string) string {
	aliases := map[string]string{"english": "en", "hindi": "hi", "tamil": "ta", "telugu": "te", "kannada": "kn", "malayalam": "ml", "chinese": "zh", "japanese": "ja", "korean": "ko", "french": "fr", "spanish": "es", "german": "de", "portuguese": "pt", "russian": "ru", "italian": "it", "arabic": "ar", "bengali": "bn"}
	return aliases[strings.ToLower(strings.TrimSpace(raw))]
}

var hlsResolution = regexp.MustCompile(`(?:^|,)RESOLUTION=(\d+)x(\d+)(?:,|$)`)
var hlsAudioLanguage = regexp.MustCompile(`(?:^|,)LANGUAGE="([^"]+)"`)
var hlsPQVideoRange = regexp.MustCompile(`(?i)(?:^|,)VIDEO-RANGE=PQ(?:,|$)`)

// Hexa occasionally labels an HLS playlist as MP4 and serves it from an
// opaque proxy URL. A tiny bounded Range read identifies that container
// without fetching the full playlist or delaying source-list loading.
func (s *onlineService) inspectOnlineFormat(ctx context.Context, item *onlinePlayback) string {
	if item == nil || item.Format != "mp4" || !strings.HasPrefix(item.Source, "https://") {
		return "skipped"
	}
	ctx, cancel := context.WithTimeout(ctx, 2500*time.Millisecond)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, item.Source, nil)
	if err != nil {
		return "unavailable"
	}
	for name, value := range item.Headers {
		req.Header.Set(name, value)
	}
	req.Header.Set("Range", "bytes=0-7")
	resp, err := s.client.Do(req)
	if err != nil {
		if onlineRequestTimedOut(err) {
			return "timeout"
		}
		return "unavailable"
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK && resp.StatusCode != http.StatusPartialContent {
		return "unavailable"
	}
	contentType := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
	if contentType == "application/vnd.apple.mpegurl" || contentType == "application/x-mpegurl" || contentType == "audio/mpegurl" {
		item.Format = "hls"
		return "hls"
	}
	if strings.HasPrefix(contentType, "video/mp4") {
		return "mp4"
	}
	probe, err := io.ReadAll(io.LimitReader(resp.Body, 8))
	if err != nil {
		if onlineRequestTimedOut(err) {
			return "timeout"
		}
		return "unavailable"
	}
	if bytes.HasPrefix(probe, []byte("#EXTM3U")) {
		item.Format = "hls"
		return "hls"
	}
	if len(probe) >= 8 && string(probe[4:8]) == "ftyp" {
		return "mp4"
	}
	return "unknown"
}

// Inspect master metadata only. Do not guess a media playlist's resolution
// from its URL or fetch media segments while browsing the source chooser.
func onlineMasterHeight(body []byte, base string) int {
	text := strings.TrimSpace(strings.TrimPrefix(string(body), "\ufeff"))
	if !strings.HasPrefix(text, "#EXTM3U\n") && !strings.HasPrefix(text, "#EXTM3U\r\n") {
		return 0
	}
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	parsed, err := url.Parse(base)
	if err != nil {
		return 0
	}
	maxHeight := 0
	for i, line := range lines {
		if !strings.HasPrefix(line, "#EXT-X-STREAM-INF:") {
			continue
		}
		attrs := strings.TrimPrefix(line, "#EXT-X-STREAM-INF:")
		m := hlsResolution.FindStringSubmatch(attrs)
		if len(m) != 3 {
			continue
		}
		width, _ := strconv.Atoi(m[1])
		height, _ := strconv.Atoi(m[2])
		if width < 1 || height < 1 || width > 16384 || height > 8640 {
			continue
		}
		// A real following variant URI is required; iframe/image renditions are ignored.
		for j := i + 1; j < len(lines); j++ {
			uri := strings.TrimSpace(lines[j])
			if uri == "" {
				continue
			}
			if strings.HasPrefix(uri, "#") {
				break
			}
			child, e := url.Parse(uri)
			if e == nil {
				if _, e = validOnlineMediaURL(parsed.ResolveReference(child).String()); e == nil && height > maxHeight {
					maxHeight = height
				}
			}
			break
		}
	}
	return maxHeight
}

func (s *onlineService) inspectQuality(ctx context.Context, item *onlinePlayback) bool {
	if item.Format != "hls" && item.Format != "mp4" {
		return false
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, item.Source, nil)
	if err != nil {
		return false
	}
	for name, value := range item.Headers {
		req.Header.Set(name, value)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return onlineRequestTimedOut(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return false
	}
	// A mislabeled SDK MP4 may be HLS, but never read a real video body.
	contentType := strings.ToLower(resp.Header.Get("Content-Type"))
	if strings.HasPrefix(contentType, "video/") || strings.HasPrefix(contentType, "image/") {
		return false
	}
	const limit = 512 * 1024
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil {
		return onlineRequestTimedOut(err)
	}
	if len(body) > limit || !bytes.HasPrefix(bytes.TrimSpace(body), []byte("#EXTM3U")) {
		return false
	}
	item.Format = "hls"
	for _, line := range strings.Split(string(body), "\n") {
		if strings.HasPrefix(line, "#EXT-X-STREAM-INF:") && hlsPQVideoRange.MatchString(strings.TrimPrefix(line, "#EXT-X-STREAM-INF:")) {
			item.HDR = true
			break
		}
	}
	if item.Language == "" {
		languages := map[string]bool{}
		for _, line := range strings.Split(string(body), "\n") {
			if !strings.HasPrefix(line, "#EXT-X-MEDIA:") || !strings.Contains(line, "TYPE=AUDIO") {
				continue
			}
			if m := hlsAudioLanguage.FindStringSubmatch(strings.TrimPrefix(line, "#EXT-X-MEDIA:")); len(m) == 2 {
				if tag, err := language.Parse(m[1]); err == nil && tag.String() != "und" {
					languages[tag.String()] = true
				}
			}
		}
		if len(languages) == 1 {
			for code := range languages {
				item.Language, item.LangCode = code, code
			}
		} else if len(languages) > 1 {
			item.Language = "多音轨"
		}
	}
	item.MaxHeight = onlineMasterHeight(body, item.Source)
	if item.MaxHeight > 0 {
		item.Quality = "最高 " + strconv.Itoa(item.MaxHeight) + "p"
	}
	return false
}

func (s *onlineService) inspectQualities(ctx context.Context, items []onlinePlayback) int {
	ctx, cancel := context.WithTimeout(ctx, 7*time.Second)
	defer cancel()
	var timeoutMu sync.Mutex
	timeouts := 0
	var wg sync.WaitGroup
	jobs := make(chan int, len(items))
	for i := range items {
		jobs <- i
	}
	close(jobs)
	for n := 0; n < 4; n++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				if ctx.Err() != nil {
					return
				}
				if s.inspectQuality(ctx, &items[i]) {
					timeoutMu.Lock()
					timeouts++
					timeoutMu.Unlock()
				}
			}
		}()
	}
	wg.Wait()
	// Known quality first, preserving upstream order for ties and unknown entries.
	sort.SliceStable(items, func(i, j int) bool { return items[i].MaxHeight > items[j].MaxHeight })
	return timeouts
}

package server

import (
	"context"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"
)

type onlineRoundTrip func(*http.Request) (*http.Response, error)

func (fn onlineRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func TestOnlineQualityReadsOnlyMasterMetadataAndSkipsAtlas(t *testing.T) {
	var mu sync.Mutex
	var paths []string
	s := newOnlineService()
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		mu.Lock()
		paths = append(paths, r.URL.Path)
		mu.Unlock()
		body := ""
		switch r.URL.Path {
		case "/api/movie/603":
			body = `{"Atlas":{"url":"must-not-decode","type":"hls"},"Nova":{"url":"` + encodedOnlineURL("https://media.example/master.m3u8") + `","type":"hls","language":"English"},"Lyra":{"url":"` + encodedOnlineURL("https://media.example/movie720.m3u8") + `","type":"hls","language":"Hindi"}}`
		case "/master.m3u8":
			if r.Header.Get("Referer") != "https://vidrock.to/" || r.Header.Get("Origin") != "https://vidrock.to" {
				t.Error("manifest lost headers")
			}
			body = "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\n1080.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=1280x720,BANDWIDTH=3000000\n720.m3u8\n"
		case "/movie720.m3u8":
			body = "#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nvideo.ts\n"
		default:
			t.Errorf("downloaded extra resource: %s", r.URL.Path)
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	})
	result, err := s.resolve(context.Background(), sourceIdentity{Kind: "movie", TMDBID: 603})
	if err != nil || len(result.Items) != 2 {
		t.Fatalf("resolve: %+v %v", result, err)
	}
	if result.Items[0].Quality != "最高 1080p" || result.Items[0].MaxHeight != 1080 || result.Items[0].LangCode != "en" {
		t.Fatalf("missing quality: %+v", result.Items[0])
	}
	if result.Items[1].Quality != "" || result.Items[1].MaxHeight != 0 {
		t.Fatal("guessed quality from URL")
	}
	if len(paths) != 3 {
		t.Fatalf("extra network work: %v", paths)
	}
}

func TestOnlineMasterRejectsFakeAndUnsafeQualityEntries(t *testing.T) {
	for _, body := range []string{
		"<html>RESOLUTION=3840x2160</html>",
		"#EXTM3U\n#EXT-X-I-FRAME-STREAM-INF:RESOLUTION=3840x2160,URI=\"thumb.m3u8\"\n",
		"#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=3840x2160\nhttp://media.example/video.m3u8\n",
		"#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080\nhttps://127.0.0.1/private\n",
		"#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080\n#EXT-X-STREAM-INF:RESOLUTION=80000x80000\ninvalid.m3u8\n",
	} {
		if got := onlineMasterHeight([]byte(body), "https://media.example/master.m3u8"); got != 0 {
			t.Fatalf("invalid quality %d from %q", got, body)
		}
	}
	if got := onlineMasterHeight([]byte("#EXTM3U\r\n#EXT-X-STREAM-INF:RESOLUTION=3840x2160\r\n/v/4k.m3u8?token=test\r\n"), "https://media.example/master"); got != 2160 {
		t.Fatal(got)
	}
}

func TestOnlineQualityInspectionCancelsAndKeepsPlayableSource(t *testing.T) {
	s := newOnlineService()
	started := make(chan struct{}, 1)
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		started <- struct{}{}
		<-r.Context().Done()
		return nil, r.Context().Err()
	})
	items := []onlinePlayback{{Source: "https://media.example/master.m3u8", Format: "hls"}}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancel()
	s.inspectQualities(ctx, items)
	if len(started) != 1 || items[0].Source == "" || items[0].MaxHeight != 0 {
		t.Fatal("metadata failure removed a playable source")
	}
}

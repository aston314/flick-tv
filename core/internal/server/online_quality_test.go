package server

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"
)

type onlineRoundTrip func(*http.Request) (*http.Response, error)

func (fn onlineRoundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return fn(r) }

func TestOnlineResolutionReturnsBeforeQualityPreflight(t *testing.T) {
	var paths []string
	s := newOnlineService()
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		paths = append(paths, r.URL.Path)
		if r.URL.Path != "/api/movie/603" {
			t.Errorf("resolution unexpectedly probed media metadata: %s", r.URL.Path)
		}
		body := `{"Atlas":{"url":"must-not-decode","type":"hls"},"Nova":{"url":"` + encodedOnlineURL("https://media.example/master.m3u8") + `","type":"hls","language":"English"},"Lyra":{"url":"` + encodedOnlineURL("https://media.example/movie720.m3u8") + `","type":"hls","language":"Hindi"}}`
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	})
	result, err := s.resolveProvider(context.Background(), "vidrock", sourceIdentity{Kind: "movie", TMDBID: 603})
	if err != nil || len(result.Items) != 1 {
		t.Fatalf("resolve: %+v %v", result, err)
	}
	if result.Items[0].Quality != "" || result.Items[0].MaxHeight != 0 || result.Items[0].LangCode != "en" || !strings.HasPrefix(result.Items[0].Source, "/api/player/online/manifest/") {
		t.Fatalf("resolution did not return a fast, playable HLS entry: %+v", result.Items[0])
	}
	if len(paths) != 1 || paths[0] != "/api/movie/603" {
		t.Fatalf("resolution performed a blocking metadata probe: %v", paths)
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

func TestOnlineFormatInferenceUsesURLWithoutWaitingForQualityProbe(t *testing.T) {
	for _, test := range []struct{ raw, declared, want string }{
		{"https://media.example/master.m3u8?token=secret", "mp4", "hls"},
		{"https://media.example/manifest.mpd", "hls", "dash"},
		{"https://media.example/movie.mp4?token=secret", "hls", "mp4"},
		{"https://media.example/opaque?id=1", "hls", "hls"},
	} {
		if got := inferOnlineFormat(test.raw, test.declared); got != test.want {
			t.Fatalf("inferOnlineFormat(%q, %q)=%q, want %q", test.raw, test.declared, got, test.want)
		}
	}
}

func TestOnlineFormatProbeCorrectsHexaMP4LabelWithBoundedRange(t *testing.T) {
	t.Run("M3U8 content type", func(t *testing.T) {
		s := newOnlineService()
		s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
			if r.Method != http.MethodGet || r.Header.Get("Range") != "bytes=0-7" {
				t.Fatalf("expected bounded Range GET, got method=%s range=%q", r.Method, r.Header.Get("Range"))
			}
			return &http.Response{StatusCode: http.StatusPartialContent, Header: http.Header{"Content-Type": []string{"application/vnd.apple.mpegurl"}}, Body: io.NopCloser(strings.NewReader("#EXTM3U"))}, nil
		})
		item := onlinePlayback{Source: "https://media.example/proxy?data=opaque", Format: "mp4"}
		if got := s.inspectOnlineFormat(context.Background(), &item); got != "hls" || item.Format != "hls" {
			t.Fatalf("format probe=%q item format=%q", got, item.Format)
		}
	})
	t.Run("playlist signature", func(t *testing.T) {
		s := newOnlineService()
		s.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: http.StatusPartialContent, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("#EXTM3U\n"))}, nil
		})
		item := onlinePlayback{Source: "https://media.example/proxy?data=opaque", Format: "mp4"}
		if got := s.inspectOnlineFormat(context.Background(), &item); got != "hls" || item.Format != "hls" {
			t.Fatalf("format probe=%q item format=%q", got, item.Format)
		}
	})
	t.Run("real MP4", func(t *testing.T) {
		s := newOnlineService()
		s.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: http.StatusPartialContent, Header: http.Header{"Content-Type": []string{"video/mp4"}}, Body: io.NopCloser(strings.NewReader("0000ftypisom"))}, nil
		})
		item := onlinePlayback{Source: "https://media.example/proxy?data=opaque", Format: "mp4"}
		if got := s.inspectOnlineFormat(context.Background(), &item); got != "mp4" || item.Format != "mp4" {
			t.Fatalf("format probe=%q item format=%q", got, item.Format)
		}
	})
}

func TestOnlineQualityMarksOnlyPQVideoVariantsAsHDR(t *testing.T) {
	for _, test := range []struct {
		name, videoRange string
		wantHDR          bool
	}{
		{name: "PQ", videoRange: "PQ", wantHDR: true},
		{name: "HLG", videoRange: "HLG", wantHDR: false},
		{name: "SDR", videoRange: "SDR", wantHDR: false},
	} {
		t.Run(test.name, func(t *testing.T) {
			s := newOnlineService()
			s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
				body := "#EXTM3U\n#EXT-X-STREAM-INF:VIDEO-RANGE=" + test.videoRange + ",BANDWIDTH=9000000,RESOLUTION=3832x1600\nvideo.m3u8\n"
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
			})
			items := []onlinePlayback{{Source: "https://media.example/master.m3u8", Format: "hls"}}
			s.inspectQualities(context.Background(), items)
			if len(items) != 1 || items[0].HDR != test.wantHDR {
				t.Fatalf("HDR=%v, want %v; item=%+v", items[0].HDR, test.wantHDR, items[0])
			}
		})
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
	if timeouts := s.inspectQualities(ctx, items); timeouts != 1 {
		t.Fatalf("quality timeout count=%d, want 1", timeouts)
	}
	if len(started) != 1 || items[0].Source == "" || items[0].MaxHeight != 0 {
		t.Fatal("metadata failure removed a playable source")
	}
}

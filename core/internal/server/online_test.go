package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	product "tv.flick.local"
)

func TestOnlineResolverPollsWithEpisodeRefererAndPreservesHeaders(t *testing.T) {
	calls := 0
	var base string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.Header.Get("Referer") != base+"/tv/171802/1/2" || r.Header.Get("User-Agent") != onlineUserAgent {
			t.Error("missing source headers")
		}
		if calls == 1 {
			if r.URL.RequestURI() != "/api/play/tv/171802/1/2?async=1&wait=1" {
				t.Error("wrong episode identity")
			}
			writeJSON(w, 200, map[string]any{"status": "running", "jobId": "test-job"})
			return
		}
		if r.URL.RequestURI() != "/api/jobs/test-job?wait=1" {
			t.Error("wrong job path")
		}
		writeJSON(w, 200, map[string]any{"status": "ready", "result": map[string]any{"file": map[string]any{"playlist": "/v/test-token/stream", "playback": "hls"}}})
	}))
	defer upstream.Close()
	base = upstream.URL
	s := New(product.Load(), "test", false, "")
	s.online.base = base
	response := send(t, s, "POST", "/api/player/online", `{"kind":"tv","tmdbId":171802,"season":1,"episode":2}`)
	var result onlinePlayback
	if response.Code != 200 || json.Unmarshal(response.Body.Bytes(), &result) != nil {
		t.Fatalf("unexpected response: %d %s", response.Code, response.Body.String())
	}
	if calls != 2 || result.Source != base+"/v/test-token/stream" || result.Player != "media3" || result.Format != "hls" || result.Headers["Referer"] != base+"/tv/171802/1/2" {
		t.Fatalf("incomplete playback contract: %+v", result)
	}
}

func TestOnlineRejectsInvalidIdentityAndUnsafeOrEmptyMedia(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	for _, body := range []string{`{"kind":"tv","tmdbId":1}`, `{"kind":"tv","tmdbId":1,"season":1,"episode":0}`, `{"kind":"movie","tmdbId":1,"season":1}`, `{"kind":"movie","tmdbId":0}`} {
		if response := send(t, s, "POST", "/api/player/online", body); response.Code != 400 {
			t.Fatalf("accepted bad identity: %s", body)
		}
	}
	for _, playlist := range []string{"", "https://other.invalid/v/token/stream", "/api/private", "//other.invalid/v/token/stream"} {
		t.Run(playlist, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				writeJSON(w, 200, map[string]any{"status": "ready", "result": map[string]any{"file": map[string]any{"playlist": playlist, "playback": "hls"}}})
			}))
			defer upstream.Close()
			s.online.base = upstream.URL
			response := send(t, s, "POST", "/api/player/online", `{"kind":"movie","tmdbId":603}`)
			if response.Code != 502 || strings.Contains(response.Body.String(), "other.invalid") {
				t.Fatalf("unsafe resolve: %d %s", response.Code, response.Body.String())
			}
		})
	}
}

func TestOnlineCancellationStopsPollingAndDoesNotLeakProviderBody(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/play/movie/603" {
			w.WriteHeader(403)
			_, _ = w.Write([]byte("sensitive-provider-token"))
			return
		}
		writeJSON(w, 200, map[string]string{"status": "running", "jobId": "test"})
	}))
	defer upstream.Close()
	service := newOnlineService()
	service.base = upstream.URL
	if _, err := service.resolve(context.Background(), sourceIdentity{Kind: "movie", TMDBID: 603}); err == nil || strings.Contains(err.Error(), "sensitive") {
		t.Fatal("provider body escaped")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := service.resolve(ctx, sourceIdentity{Kind: "movie", TMDBID: 1}); err == nil {
		t.Fatal("cancelled resolve succeeded")
	}
}

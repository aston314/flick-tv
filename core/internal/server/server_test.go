package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestTorrentMediaRedirectsToTransferSidecar(t *testing.T) {
	s := New(product.Load(), "test", false, "http://127.0.0.1:43210")
	request := httptest.NewRequest(
		http.MethodGet,
		"/api/torrent/media/ABC123?index=2",
		nil,
	)
	request.Header.Set("Range", "bytes=100-200")
	recorder := httptest.NewRecorder()

	s.ServeHTTP(recorder, request)

	if recorder.Code != http.StatusTemporaryRedirect {
		t.Fatalf("status = %d, want %d", recorder.Code, http.StatusTemporaryRedirect)
	}
	if got, want := recorder.Header().Get("Location"),
		"http://127.0.0.1:43210/v1/torrents/ABC123/media?index=2"; got != want {
		t.Fatalf("Location = %q, want %q", got, want)
	}
	if got := recorder.Body.Len(); got == 0 {
		t.Fatal("redirect response has no body")
	}
}

func TestTorrentMediaWithoutSidecarIsUnavailable(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	request := httptest.NewRequest(
		http.MethodGet,
		"/api/torrent/media/ABC123?index=2",
		nil,
	)
	recorder := httptest.NewRecorder()

	s.ServeHTTP(recorder, request)

	if recorder.Code != http.StatusServiceUnavailable {
		t.Fatalf("status = %d, want %d", recorder.Code, http.StatusServiceUnavailable)
	}
}

func TestTorrentResolveWithoutRunningEngineReturnsRecoverableError(t *testing.T) {
	stopped := httptest.NewServer(http.NotFoundHandler())
	stopped.Close()
	for _, test := range []struct {
		name     string
		endpoint string
	}{{"unconfigured", ""}, {"unreachable", stopped.URL}} {
		t.Run(test.name, func(t *testing.T) {
			s := New(product.Load(), "test", false, test.endpoint)
			response := send(t, s, http.MethodPost, "/api/torrent/resolve", `{"input":"magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10"}`)
			var body map[string]string
			if response.Code != http.StatusServiceUnavailable || json.Unmarshal(response.Body.Bytes(), &body) != nil {
				t.Fatalf("response = %d %q", response.Code, response.Body.String())
			}
			if body["code"] != "torrent_engine_unavailable" || !strings.Contains(body["error"], "种子播放引擎") {
				t.Fatalf("missing actionable engine error: %v", body)
			}
			if strings.Contains(response.Body.String(), "127.0.0.1") {
				t.Fatal("internal connection details leaked into user error")
			}
		})
	}
}

func TestTorrentResolvePreservesEngineMetadataAndSwarmFailures(t *testing.T) {
	for _, failure := range []bool{false, true} {
		t.Run(map[bool]string{false: "metadata", true: "swarm failure"}[failure], func(t *testing.T) {
			transfer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/v1/torrents/resolve" {
					t.Errorf("unexpected engine request: %s %s", r.Method, r.URL.Path)
				}
				var payload map[string]string
				if json.NewDecoder(r.Body).Decode(&payload) != nil || payload["input"] != "test-magnet" {
					t.Error("resolve payload was not forwarded")
				}
				if failure {
					writeJSON(w, http.StatusBadGateway, map[string]string{"error": "No peers supplied torrent details"})
				} else {
					writeJSON(w, http.StatusOK, map[string]interface{}{"name": "Sintel", "files": []map[string]interface{}{{"index": 0, "relative_path": "Sintel.mp4", "length": 129000000}}})
				}
			}))
			defer transfer.Close()
			s := New(product.Load(), "test", false, transfer.URL)
			response := send(t, s, http.MethodPost, "/api/torrent/resolve", `{"input":"test-magnet"}`)
			want := http.StatusOK
			if failure {
				want = http.StatusBadGateway
			}
			if response.Code != want || strings.Contains(response.Body.String(), "torrent_engine_unavailable") {
				t.Fatalf("engine result was lost: %d %q", response.Code, response.Body.String())
			}
		})
	}
}

func TestTorrentReleaseProxiesToPlaybackSidecar(t *testing.T) {
	transfer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/torrents/0123456789abcdef0123456789abcdef01234567/release" {
			http.Error(w, "unexpected sidecar request", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"released":true}`))
	}))
	defer transfer.Close()

	s := New(product.Load(), "test", false, transfer.URL)
	recorder := httptest.NewRecorder()
	s.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/torrent/0123456789abcdef0123456789abcdef01234567/release", nil))
	if recorder.Code != http.StatusOK || recorder.Body.String() != `{"released":true}` {
		t.Fatalf("response = %d %q", recorder.Code, recorder.Body.String())
	}
}

func TestPreparationControlForwardsIndexIdentityAndCancellation(t *testing.T) {
	for _, method := range []string{http.MethodPost, http.MethodGet, http.MethodDelete} {
		t.Run(method, func(t *testing.T) {
			transfer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != method || r.URL.Path != "/v1/torrents/hash/prepare" || r.URL.Query().Get("request_id") != "session" {
					t.Error("preparation identity was lost")
				}
				if method == http.MethodPost {
					var body map[string]any
					if json.NewDecoder(r.Body).Decode(&body) != nil || body["index"] != float64(5) {
						t.Error("file index was lost")
					}
				}
				writeJSON(w, http.StatusAccepted, map[string]any{"phase": "preparing", "progress": 45})
			}))
			defer transfer.Close()
			s := New(product.Load(), "test", false, transfer.URL)
			response := send(t, s, method, "/api/torrent/hash/prepare?request_id=session", `{"index":5,"requestId":"session"}`)
			if response.Code != http.StatusAccepted || !strings.Contains(response.Body.String(), `"progress":45`) {
				t.Fatal(response.Body.String())
			}
		})
	}
}

func TestPlaybackStatsProxiesOnlyTheRequestedFile(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Path != "/v1/torrents/hash/stats" || r.URL.Query().Get("index") != "2" {
			t.Errorf("stats must not list all transfers: %s %s", r.Method, r.URL)
		}
		writeJSON(w, 200, map[string]any{"torrentId": "hash", "fileIndex": 2, "downloadBytesPerSecond": 6800000})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, upstream.URL)
	got := send(t, s, "GET", "/api/torrent/hash/stats?index=2", "")
	if got.Code != 200 || !strings.Contains(got.Body.String(), `"downloadBytesPerSecond":6800000`) {
		t.Fatalf("unexpected stats response: %d %s", got.Code, got.Body)
	}
}

func TestTorrentReleaseRejectsPathInjection(t *testing.T) {
	s := New(product.Load(), "test", false, "http://127.0.0.1:43210")
	recorder := httptest.NewRecorder()
	s.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/api/torrent/%2e%2e%2fsecret/release", nil))
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("status = %d, want %d", recorder.Code, http.StatusBadRequest)
	}
}

func TestIsVideoPathSkipsTorrentSubtitles(t *testing.T) {
	for _, path := range []string{"Sintel.de.srt", "Sintel.en.vtt", "cover.jpg"} {
		if isVideoPath(path) {
			t.Fatalf("isVideoPath(%q) = true", path)
		}
	}
	for _, path := range []string{"Sintel.mp4", "Sintel.MKV", "folder/movie.webm", "folder/movie.m2ts", "movie.wmv"} {
		if !isVideoPath(path) {
			t.Fatalf("isVideoPath(%q) = false", path)
		}
	}
}

func TestTransfersAdaptsUpstreamArrayAndSelectsVideo(t *testing.T) {
	transfer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/torrents" {
			http.NotFound(w, r)
			return
		}
		_ = json.NewEncoder(w).Encode([]map[string]interface{}{
			{
				"infohash":                  "abc",
				"name":                      "Sintel",
				"state":                     "seeding",
				"verified_bytes":            100,
				"total_bytes":               100,
				"peers":                     2,
				"download_bytes_per_second": 0,
				"files": []map[string]interface{}{
					{"index": 0, "path": "Sintel.en.srt", "selected": true},
					{"index": 5, "path": "Sintel.mp4", "selected": true},
				},
			},
		})
	}))
	defer transfer.Close()

	s := New(product.Load(), "test", false, transfer.URL)
	recorder := httptest.NewRecorder()
	s.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/api/transfers", nil))

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d: %s", recorder.Code, http.StatusOK, recorder.Body.String())
	}
	var response struct {
		Items []struct {
			FileIndex int `json:"fileIndex"`
		} `json:"items"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if len(response.Items) != 1 || response.Items[0].FileIndex != 5 {
		t.Fatalf("response = %+v, want one item with fileIndex 5", response.Items)
	}
}

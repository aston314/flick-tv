package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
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

	if recorder.Code != http.StatusNotImplemented {
		t.Fatalf("status = %d, want %d", recorder.Code, http.StatusNotImplemented)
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

package server

import (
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

func TestIsVideoPathSkipsTorrentSubtitles(t *testing.T) {
	for _, path := range []string{"Sintel.de.srt", "Sintel.en.vtt", "cover.jpg"} {
		if isVideoPath(path) {
			t.Fatalf("isVideoPath(%q) = true", path)
		}
	}
	for _, path := range []string{"Sintel.mp4", "Sintel.MKV", "folder/movie.webm"} {
		if !isVideoPath(path) {
			t.Fatalf("isVideoPath(%q) = false", path)
		}
	}
}

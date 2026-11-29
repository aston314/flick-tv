package server

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	product "tv.flick.local"
)

func send(t *testing.T, s *Server, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	w := httptest.NewRecorder()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	s.ServeHTTP(w, r)
	return w
}
func TestPreferencesAndHistorySurviveCoreRestartWithoutExposingKey(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "one", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	body := `{"seekStep":15,"autoNext":true,"resume":true,"autohide":true,"subtitleLanguages":"zh,en","subtitleSize":28,"subtitleDelay":0.1,"apiKey":"test-private-value"}`
	if w := send(t, s, "PUT", "/api/settings", body); w.Code != 200 || strings.Contains(w.Body.String(), "test-private-value") {
		t.Fatalf("settings response: %d %s", w.Code, w.Body.String())
	}
	progress := `{"id":"sintel","title":"Sintel","position":2.5,"duration":6,"completed":false}`
	if w := send(t, s, "PUT", "/api/history", progress); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	restarted := New(product.Load(), "two", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if restarted.state.SubtitleKey != "test-private-value" || restarted.state.Settings.SeekStep != 15 {
		t.Fatal("lost preferences")
	}
	if restarted.state.History["sintel"].Position != 2.5 {
		t.Fatal("lost progress")
	}
	w := send(t, restarted, "GET", "/api/library", "")
	if !strings.Contains(w.Body.String(), `"position":2.5`) {
		t.Fatal(w.Body.String())
	}
	info, err := os.Stat(filepath.Join(dir, "state.json"))
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("state permissions", err)
	}
	if w := send(t, restarted, "GET", "/api/settings", ""); strings.Contains(w.Body.String(), "test-private-value") {
		t.Fatal("key exposed")
	}
}
func TestSubtitleDownloadContractPassesCamelCaseAndInjectsPrivateKey(t *testing.T) {
	called := false
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called = true
		var body map[string]interface{}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
			t.Error(err)
		}
		if body["fileId"] != float64(42) || body["videoStem"] != "Movie" || body["apiKey"] != "private-key" {
			t.Errorf("bad request: %+v", body)
		}
		if r.URL.Path != "/v1/subtitles/download" {
			t.Error(r.URL.Path)
		}
		writeJSON(w, 200, map[string]string{"text": "subtitle", "extension": "srt"})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, upstream.URL)
	s.state.SubtitleKey = "private-key"
	w := send(t, s, "POST", "/api/subtitles/download", `{"fileId":42,"fileName":"Movie.zh.srt","videoStem":"Movie","language":"zh"}`)
	if !called || w.Code != 200 || strings.Contains(w.Body.String(), "private-key") {
		t.Fatalf("bad response %d %s", w.Code, w.Body.String())
	}
}
func TestRealModeDoesNotInventFixtureLibraryOrMedia(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	w := send(t, s, "GET", "/api/library", "")
	if strings.Contains(w.Body.String(), "Sintel") || !strings.Contains(w.Body.String(), `"total":0`) {
		t.Fatal(w.Body.String())
	}
	if w := send(t, s, "GET", "/api/player/source?id=unknown", ""); w.Code != 404 {
		t.Fatal(w.Code)
	}
}
func TestAssetsSupportSeekAndWasm(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	w := httptest.NewRecorder()
	r := httptest.NewRequest("GET", "/ui/assets/fixture.mp4", nil)
	r.Header.Set("Range", "bytes=0-15")
	s.ServeHTTP(w, r)
	if w.Code != 206 || w.Body.Len() != 16 || !bytes.Contains(w.Body.Bytes(), []byte("ftyp")) {
		t.Fatalf("range: %d %q", w.Code, w.Body.Bytes())
	}
	w = send(t, s, "GET", "/ui/vendor/libass/subtitles-octopus-worker.wasm", "")
	if w.Code != 200 || w.Header().Get("Content-Type") != "application/wasm" {
		t.Fatal(w.Code, w.Header())
	}
}
func TestRejectedSettingsDoNotReplaceValidState(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	before := s.state.Settings
	if w := send(t, s, "PUT", "/api/settings", `{"seekStep":-1}`); w.Code != 400 {
		t.Fatal(w.Code)
	}
	if s.state.Settings != before {
		t.Fatal("invalid settings mutated state")
	}
	r := httptest.NewRequest("PUT", "http://localhost/api/settings", strings.NewReader(`{}`))
	r.Header.Set("Origin", "https://unrelated.example")
	w := httptest.NewRecorder()
	s.ServeHTTP(w, r)
	if w.Code != 403 {
		t.Fatal(w.Code)
	}
}

func TestPosterPersistsAsAnActualImageAndRejectsInvalidUploads(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	picture := image.NewRGBA(image.Rect(0, 0, 400, 170))
	for y := 0; y < 170; y++ {
		for x := 0; x < 400; x++ {
			picture.Set(x, y, color.RGBA{uint8(x % 256), 120, uint8(y), 255})
		}
	}
	var data bytes.Buffer
	if err := jpeg.Encode(&data, picture, nil); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	r := httptest.NewRequest("POST", "/api/posters?id=sintel", bytes.NewReader(data.Bytes()))
	s.ServeHTTP(w, r)
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	w = send(t, s, "GET", "/api/posters?id=sintel", "")
	if w.Code != 200 || w.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatal(w.Code, w.Header())
	}
	if _, kind, err := image.DecodeConfig(w.Body); err != nil || kind != "jpeg" {
		t.Fatal("cached poster is not a JPEG", err)
	}
	w = send(t, s, "GET", "/api/library", "")
	if !strings.Contains(w.Body.String(), `"posterUrl":"/api/posters?id=sintel"`) {
		t.Fatal(w.Body.String())
	}
	if w := send(t, s, "POST", "/api/posters?id=sintel", "not an image"); w.Code != 400 {
		t.Fatal(w.Code)
	}
}

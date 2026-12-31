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
	"reflect"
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
func TestPreferencesAndHistorySurviveCoreRestartWithoutSubtitleAPIKey(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "one", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	body := `{"seekStep":15,"autoNext":true,"resume":true,"autohide":true,"subtitleLanguages":"zh,en","subtitleSize":28,"subtitleDelay":0.1,"subtitleOrder":"translation-first"}`
	if w := send(t, s, "PUT", "/api/settings", body); w.Code != 200 || strings.Contains(w.Body.String(), "apiKey") {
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
	if restarted.state.Settings.SeekStep != 15 || restarted.state.Settings.SubtitleOrder != "translation-first" {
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
	if w := send(t, restarted, "GET", "/api/settings", ""); strings.Contains(w.Body.String(), "keyConfigured") {
		t.Fatal("obsolete subtitle API key setting is still exposed")
	}
}

func TestLibraryRemovalDeletesHistoryOrHidesMediaAcrossRestart(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "library-remove", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if response := send(t, s, "PUT", "/api/history", `{"id":"sintel","title":"Sintel","position":2,"duration":6}`); response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	response := send(t, s, "POST", "/api/library/remove", `{"collection":"history","ids":["sintel"]}`)
	if response.Code != http.StatusOK {
		t.Fatal(response.Code, response.Body.String())
	}
	history := send(t, s, "GET", "/api/history", "")
	if strings.Contains(history.Body.String(), `"sintel"`) {
		t.Fatalf("history record was not removed: %s", history.Body.String())
	}
	response = send(t, s, "POST", "/api/library/remove", `{"collection":"media","ids":["sintel"]}`)
	if response.Code != http.StatusOK {
		t.Fatal(response.Code, response.Body.String())
	}
	restarted := New(product.Load(), "library-remove-restarted", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	library := send(t, restarted, "GET", "/api/library", "")
	if strings.Contains(library.Body.String(), `"id":"sintel"`) {
		t.Fatalf("hidden media returned after restart: %s", library.Body.String())
	}
}

func TestLibraryRemovalRejectsInvalidRequests(t *testing.T) {
	s := New(product.Load(), "library-remove-validation", true, "")
	for _, body := range []string{
		`{"collection":"favorites","ids":["sintel"]}`,
		`{"collection":"media","ids":[]}`,
		`{"collection":"history","ids":["../state.json"]}`,
	} {
		response := send(t, s, "POST", "/api/library/remove", body)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("request %s returned %d: %s", body, response.Code, response.Body.String())
		}
	}
}

func TestTorrentRemovalClearsAssociatedPlaybackHistory(t *testing.T) {
	hash := strings.Repeat("a", 40)
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/torrents/remove" || r.Method != http.MethodPost {
			t.Fatalf("unexpected engine request: %s %s", r.Method, r.URL.Path)
		}
		var body struct {
			IDs []string `json:"ids"`
		}
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil || len(body.IDs) != 1 || body.IDs[0] != hash {
			t.Fatalf("engine removal payload: %#v, %v", body, err)
		}
		writeJSON(w, http.StatusOK, map[string]int{"removed": 1})
	}))
	defer engine.Close()

	dir := t.TempDir()
	s := New(product.Load(), "torrent-remove", false, engine.URL)
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	for _, history := range []string{
		`{"id":"` + hash + `:0","title":"Torrent movie","position":42,"duration":100}`,
		`{"id":"unrelated:0","title":"Other movie","position":12,"duration":80}`,
	} {
		if response := send(t, s, http.MethodPut, "/api/history", history); response.Code != http.StatusOK {
			t.Fatal(response.Code, response.Body.String())
		}
	}

	response := send(t, s, http.MethodPost, "/api/torrent/remove", `{"ids":["`+hash+`"]}`)
	if response.Code != http.StatusOK {
		t.Fatalf("remove response: %d %s", response.Code, response.Body.String())
	}
	history := send(t, s, http.MethodGet, "/api/history", "")
	if strings.Contains(history.Body.String(), hash) || !strings.Contains(history.Body.String(), "unrelated:0") {
		t.Fatalf("torrent removal did not selectively clear playback history: %s", history.Body.String())
	}
	restarted := New(product.Load(), "torrent-remove-restarted", false, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	history = send(t, restarted, http.MethodGet, "/api/history", "")
	if strings.Contains(history.Body.String(), hash) {
		t.Fatalf("removed torrent history returned after restart: %s", history.Body.String())
	}
}

func TestTorrentRemovalRestoresHistoryIfEngineRejectsRequest(t *testing.T) {
	hash := strings.Repeat("b", 40)
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "torrent not found", http.StatusNotFound)
	}))
	defer engine.Close()

	s := New(product.Load(), "torrent-remove-rollback", false, engine.URL)
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	if response := send(t, s, http.MethodPut, "/api/history", `{"id":"`+hash+`:2","title":"Episode","position":20,"duration":100}`); response.Code != http.StatusOK {
		t.Fatal(response.Code, response.Body.String())
	}
	response := send(t, s, http.MethodPost, "/api/torrent/remove", `{"ids":["`+hash+`"]}`)
	if response.Code != http.StatusNotFound {
		t.Fatalf("engine failure status was not preserved: %d %s", response.Code, response.Body.String())
	}
	history := send(t, s, http.MethodGet, "/api/history", "")
	if !strings.Contains(history.Body.String(), hash+`:2`) {
		t.Fatalf("history was not restored after engine rejection: %s", history.Body.String())
	}
}

func TestFixtureTorrentRemovalAlsoClearsItsPlaybackRecord(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "fixture-torrent-remove", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if response := send(t, s, http.MethodPut, "/api/history", `{"id":"fixture-sintel:5","title":"Sintel","position":3,"duration":6}`); response.Code != http.StatusOK {
		t.Fatal(response.Code, response.Body.String())
	}
	response := send(t, s, http.MethodPost, "/api/torrent/remove", `{"ids":["fixture-sintel"]}`)
	if response.Code != http.StatusOK {
		t.Fatal(response.Code, response.Body.String())
	}
	history := send(t, s, http.MethodGet, "/api/history", "")
	if strings.Contains(history.Body.String(), "fixture-sintel") {
		t.Fatalf("fixture torrent history remained: %s", history.Body.String())
	}
	library := send(t, s, http.MethodGet, "/api/library", "")
	if strings.Contains(library.Body.String(), `"torrentId":"fixture-sintel"`) {
		t.Fatalf("fixture media remained in library: %s", library.Body.String())
	}
	transfers := send(t, s, http.MethodGet, "/api/transfers", "")
	if !strings.Contains(transfers.Body.String(), `"total":0`) {
		t.Fatalf("fixture task remained in transfer list: %s", transfers.Body.String())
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
	if !reflect.DeepEqual(s.state.Settings, before) {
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

func TestEpisodeTrimSettingsAreBoundedByTMDBSeriesAndSurviveRestart(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "episode-trims", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	body := `{"sidebarMode":"expanded","seekStep":10,"autoNext":true,"resume":true,"autohide":true,"subtitleLanguages":"zh,en","subtitleSize":28,"subtitleDelay":0,"subtitleOrder":"original-first","episodeTrims":{"1396":{"introEndSeconds":92,"outroStartSeconds":2580,"skipIntro":true,"skipOutro":false},"93405":{"introEndSeconds":0,"outroStartSeconds":2460,"skipIntro":false,"skipOutro":true}}}`
	if response := send(t, s, http.MethodPut, "/api/settings", body); response.Code != http.StatusOK {
		t.Fatalf("save episode trim settings: %d %s", response.Code, response.Body.String())
	}
	if got := s.state.Settings.EpisodeTrims["1396"]; got.IntroEndSeconds != 92 || got.OutroStartSeconds != 2580 || !got.SkipIntro || got.SkipOutro {
		t.Fatalf("wrong series trim: %+v", got)
	}
	legacy := `{"sidebarMode":"icons","seekStep":10,"autoNext":true,"resume":true,"autohide":true,"subtitleLanguages":"zh,en","subtitleSize":36,"subtitleDelay":0,"subtitleOrder":"original-first"}`
	if response := send(t, s, http.MethodPut, "/api/settings", legacy); response.Code != http.StatusOK {
		t.Fatalf("legacy settings unexpectedly failed: %d %s", response.Code, response.Body.String())
	}
	if got := s.state.Settings.EpisodeTrims["1396"]; got.IntroEndSeconds != 92 || got.OutroStartSeconds != 2580 {
		t.Fatalf("legacy settings erased per-series trim: %+v", got)
	}
	restarted := New(product.Load(), "episode-trims-restarted", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if got := restarted.state.Settings.EpisodeTrims["93405"]; got.OutroStartSeconds != 2460 || !got.SkipOutro {
		t.Fatalf("per-series trim did not survive restart: %+v", got)
	}
	if strings.Contains(send(t, restarted, http.MethodGet, "/api/settings", "").Body.String(), "apiKey") {
		t.Fatal("episode trim settings exposed unrelated credentials")
	}
}

func TestEpisodePreferencesAreRememberedAndLegacySettingsDoNotClearThem(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "episode-playback-mode", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if s.state.Settings.EpisodePlaybackMode != "torrent" || s.state.Settings.EpisodeListMode != "cards" {
		t.Fatalf("default episode preferences = %+v", s.state.Settings)
	}
	base := `"sidebarMode":"expanded","seekStep":10,"autoNext":true,"resume":true,"autohide":true,"subtitleLanguages":"zh,en","subtitleSize":28,"subtitleDelay":0,"subtitleOrder":"original-first"`
	if response := send(t, s, http.MethodPut, "/api/settings", `{`+base+`,"episodePlaybackMode":"online","episodeListMode":"compact"}`); response.Code != http.StatusOK {
		t.Fatalf("save playback mode: %d %s", response.Code, response.Body.String())
	}
	if s.state.Settings.EpisodePlaybackMode != "online" || s.state.Settings.EpisodeListMode != "compact" {
		t.Fatalf("mode not saved: %+v", s.state.Settings)
	}
	if response := send(t, s, http.MethodPut, "/api/settings", `{`+base+`}`); response.Code != http.StatusOK {
		t.Fatalf("legacy settings unexpectedly failed: %d %s", response.Code, response.Body.String())
	}
	if s.state.Settings.EpisodePlaybackMode != "online" || s.state.Settings.EpisodeListMode != "compact" {
		t.Fatal("settings from an older client cleared remembered episode preferences")
	}
	if response := send(t, s, http.MethodPut, "/api/settings", `{`+base+`,"episodePlaybackMode":"invalid"}`); response.Code != http.StatusBadRequest {
		t.Fatalf("invalid playback mode accepted: %d", response.Code)
	}
	if response := send(t, s, http.MethodPut, "/api/settings", `{`+base+`,"episodeListMode":"invalid"}`); response.Code != http.StatusBadRequest {
		t.Fatalf("invalid episode list mode accepted: %d", response.Code)
	}
	restarted := New(product.Load(), "episode-playback-mode-restarted", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if restarted.state.Settings.EpisodePlaybackMode != "online" || restarted.state.Settings.EpisodeListMode != "compact" {
		t.Fatalf("episode preferences did not survive restart: %+v", restarted.state.Settings)
	}
}

func TestEpisodeTrimSettingsRejectInvalidTMDBIDsRangesAndOverlapsAtomically(t *testing.T) {
	s := New(product.Load(), "episode-trims-validation", true, "")
	valid := `"sidebarMode":"expanded","seekStep":10,"autoNext":true,"resume":true,"autohide":true,"subtitleLanguages":"zh,en","subtitleSize":28,"subtitleDelay":0,"subtitleOrder":"original-first"`
	for _, trims := range []string{
		`{"abc":{"introEndSeconds":10}}`,
		`{"0":{"outroStartSeconds":20}}`,
		`{"1396":{"introEndSeconds":200,"outroStartSeconds":180}}`,
		`{"1396":{"introEndSeconds":14401}}`,
	} {
		response := send(t, s, http.MethodPut, "/api/settings", `{`+valid+`,"episodeTrims":`+trims+`}`)
		if response.Code != http.StatusBadRequest {
			t.Fatalf("accepted invalid trim settings %s: %d %s", trims, response.Code, response.Body.String())
		}
	}
	if len(s.state.Settings.EpisodeTrims) != 0 {
		t.Fatal("invalid trim settings mutated persisted preferences")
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

func TestSmartAutoSkipPreferenceDefaultsOffPersistsAndPreservesLegacy(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "smart-auto-skip", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if s.state.Settings.SmartAutoSkip {
		t.Fatal("smart automatic skipping must be opt-in")
	}
	base := `"sidebarMode":"expanded","seekStep":10,"autoNext":true,"resume":true,"autohide":true,"subtitleLanguages":"zh,en","subtitleSize":28,"subtitleDelay":0,"subtitleOrder":"original-first"`
	put := func(extra string) {
		t.Helper()
		if w := send(t, s, http.MethodPut, "/api/settings", `{`+base+extra+`}`); w.Code != http.StatusOK {
			t.Fatalf("save %d %s", w.Code, w.Body.String())
		}
	}
	put(`,"smartAutoSkip":true`)
	if !s.state.Settings.SmartAutoSkip {
		t.Fatal("explicit smart auto switch not saved")
	}
	put("")
	if !s.state.Settings.SmartAutoSkip {
		t.Fatal("legacy request erased smart auto setting")
	}
	restarted := New(product.Load(), "smart-auto-restarted", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if !restarted.state.Settings.SmartAutoSkip {
		t.Fatal("smart auto setting lost on restart")
	}
	put(`,"smartAutoSkip":false`)
	if s.state.Settings.SmartAutoSkip {
		t.Fatal("explicit off did not persist")
	}
}

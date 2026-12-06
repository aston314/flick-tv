package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestBrowsingKeepsDistinctKindsRecencyAndRestart(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "browsing", false, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{
		`{"kind":"movie","tmdbId":42,"title":"电影","year":"2024","posterUrl":"https://image.tmdb.org/poster.jpg","backdropThumbnailUrl":"https://image.tmdb.org/t/p/w780/backdrop.jpg"}`,
		`{"kind":"tv","tmdbId":42,"title":"剧集"}`,
		`{"kind":"movie","tmdbId":42,"title":"更新的电影"}`,
	} {
		if w := send(t, s, http.MethodPut, "/api/library/browsed", body); w.Code != 200 {
			t.Fatalf("%d %s", w.Code, w.Body.String())
		}
	}
	w := send(t, s, http.MethodGet, "/api/library/browsed", "")
	var result struct {
		Items []BrowseEntry `json:"items"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 2 || result.Items[0].ID != "tmdb-movie-42" || result.Items[0].Title != "更新的电影" || result.Items[0].BackdropThumbnailURL != "https://image.tmdb.org/t/p/w780/backdrop.jpg" || result.Items[1].Kind != "tv" {
		t.Fatalf("%+v", result.Items)
	}
	restarted := New(product.Load(), "restart", false, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if got := send(t, restarted, http.MethodGet, "/api/library/browsed", ""); got.Body.String() != w.Body.String() {
		t.Fatalf("restart = %s", got.Body.String())
	}
}

func TestBrowsingRemovalIsIndependentAndNeverStartsOrReleasesMedia(t *testing.T) {
	calls := 0
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		http.Error(w, "unexpected torrent request", 500)
	}))
	defer engine.Close()
	s := New(product.Load(), "separate", false, engine.URL)
	s.state.History["video:0"] = HistoryEntry{ID: "video:0", Position: 10, Duration: 100}
	s.state.HiddenMedia["old:0"] = true
	for _, body := range []string{`{"kind":"movie","tmdbId":1,"title":"影片"}`, `{"kind":"tv","tmdbId":2,"title":"剧集"}`} {
		if w := send(t, s, "PUT", "/api/library/browsed", body); w.Code != 200 {
			t.Fatal(w.Body.String())
		}
	}
	w := send(t, s, "POST", "/api/library/remove", `{"collection":"browsing","ids":["tmdb-movie-1"]}`)
	if w.Code != 200 || len(s.state.Browsing) != 1 || s.state.History["video:0"].Position != 10 || !s.state.HiddenMedia["old:0"] || calls != 0 {
		t.Fatalf("%d %s calls=%d", w.Code, w.Body.String(), calls)
	}
	w = send(t, s, "POST", "/api/library/remove", `{"collection":"browsing","ids":["tmdb-tv-2"],"torrentIds":["video"]}`)
	if w.Code != 400 || len(s.state.Browsing) != 1 || calls != 0 {
		t.Fatalf("unexpected release: %d, %d", w.Code, calls)
	}
}

func TestBrowsingInvalidInputLimitAndWriteFailure(t *testing.T) {
	s := New(product.Load(), "limits", false, "")
	for _, body := range []string{`{}`, `{"kind":"person","tmdbId":1,"title":"Name"}`, `{"kind":"tv","tmdbId":-1,"title":"Name"}`, `{"kind":"movie","tmdbId":1,"title":" "}`, `{"kind":"movie","tmdbId":1,"title":"Name","posterUrl":"file:///private/image"}`, `{"kind":"movie","tmdbId":1,"title":"Name","backdropThumbnailUrl":"ftp://image.tmdb.org/w780/backdrop.jpg"}`, `{"kind":"movie","tmdbId":1,"title":"Name","score":11}`} {
		if w := send(t, s, "PUT", "/api/library/browsed", body); w.Code != 400 {
			t.Fatalf("accepted %s", body)
		}
	}
	s.state.Browsing = make(map[string]BrowseEntry)
	for i := 1; i <= maxBrowseEntries; i++ {
		id := fmt.Sprintf("tmdb-movie-%d", i)
		s.state.Browsing[id] = BrowseEntry{ID: id, Kind: "movie", TMDBID: i, Title: "影片", UpdatedAt: int64(i)}
	}
	if w := send(t, s, "PUT", "/api/library/browsed", `{"kind":"movie","tmdbId":999,"title":"新片"}`); w.Code != 200 || len(s.state.Browsing) != maxBrowseEntries || s.state.Browsing["tmdb-movie-1"].ID != "" {
		t.Fatalf("limit %d %s", w.Code, w.Body.String())
	}
	s.stateDir = filepath.Join(t.TempDir(), "missing")
	if w := send(t, s, "PUT", "/api/library/browsed", `{"kind":"movie","tmdbId":1000,"title":"失败"}`); w.Code != 500 || s.state.Browsing["tmdb-movie-1000"].ID != "" {
		t.Fatal("failed write replaced history")
	}
	if w := send(t, s, "POST", "/api/library/remove", `{"collection":"browsing","ids":["tmdb-movie-999"]}`); w.Code != 500 || s.state.Browsing["tmdb-movie-999"].ID == "" {
		t.Fatal("failed removal lost history")
	}
}

func TestSidebarSettingMigratesAndSurvivesLegacyWritesAndRestart(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "state.json"), []byte(`{"settings":{"seekStep":10,"autoNext":true,"resume":true,"autohide":true,"subtitleLanguages":"zh,en","subtitleSize":28,"subtitleOrder":"original-first"}}`), 0600); err != nil {
		t.Fatal(err)
	}
	s := New(product.Load(), "sidebar", false, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if s.state.Settings.SidebarMode != "expanded" {
		t.Fatal("legacy settings did not default to expanded")
	}
	prefs := s.state.Settings
	prefs.SidebarMode = "icons"
	body, _ := json.Marshal(prefs)
	if w := send(t, s, "PUT", "/api/settings", string(body)); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	legacy := strings.Replace(string(body), `"sidebarMode":"icons",`, "", 1)
	if w := send(t, s, "PUT", "/api/settings", legacy); w.Code != 200 || s.state.Settings.SidebarMode != "icons" {
		t.Fatalf("legacy write reset icons: %s", w.Body.String())
	}
	prefs.SidebarMode = "automatic"
	body, _ = json.Marshal(prefs)
	if w := send(t, s, "PUT", "/api/settings", string(body)); w.Code != 400 || s.state.Settings.SidebarMode != "icons" {
		t.Fatal("invalid mode changed settings")
	}
	restarted := New(product.Load(), "different-port", false, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if restarted.state.Settings.SidebarMode != "icons" {
		t.Fatal("mode was tied to the old origin")
	}
}

func TestTitleAssociationSurvivesRemovingProgressAndReturnsOnlineEntries(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "titles", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	entry := `{"id":"online-tv-1396-s1-e2","title":"绝命毒师","position":50,"duration":100,"subtitleContext":{"kind":"tv","tmdbId":1396,"displayTitle":"绝命毒师","season":1,"episode":2}}`
	if w := send(t, s, "PUT", "/api/history", entry); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if w := send(t, s, "POST", "/api/library/remove", `{"collection":"history","ids":["online-tv-1396-s1-e2"]}`); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	restarted := New(product.Load(), "restart", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	w := send(t, restarted, "GET", "/api/library", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"catalogOnly":true`) || !strings.Contains(w.Body.String(), `"tmdbId":1396`) {
		t.Fatalf("lost title entry %s", w.Body.String())
	}
	if w := send(t, restarted, "POST", "/api/library/remove", `{"collection":"media","ids":["online-tv-1396-s1-e2"]}`); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if w := send(t, restarted, "GET", "/api/library", ""); strings.Contains(w.Body.String(), "online-tv-1396-s1-e2") {
		t.Fatal("deleted media returned from title association")
	}
}

func TestRemovedTorrentDoesNotReappearFromItsSavedTitle(t *testing.T) {
	s := New(product.Load(), "remove-title", true, "")
	entry := `{"id":"fixture-sintel:5","title":"影片","position":3,"duration":6,"subtitleContext":{"kind":"movie","tmdbId":157336,"displayTitle":"星际穿越"}}`
	if w := send(t, s, "PUT", "/api/history", entry); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if w := send(t, s, "POST", "/api/torrent/remove", `{"ids":["fixture-sintel"]}`); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if w := send(t, s, "GET", "/api/library", ""); strings.Contains(w.Body.String(), "fixture-sintel:5") {
		t.Fatal("removed torrent reappeared from saved metadata")
	}
}

package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	product "tv.flick.local"
)

func TestWatchedMigrationUsesPlaybackAndRetainsRatingsWithoutRevivingDeletedEntries(t *testing.T) {
	dir := t.TempDir()
	raw := `{"history":{"a:0":{"id":"a:0","position":60,"duration":100,"updatedAt":10,"subtitleContext":{"kind":"tv","tmdbId":42,"title":"Original","displayTitle":"剧集"}},"b:0":{"id":"b:0","position":0,"duration":100,"updatedAt":11,"subtitleContext":{"kind":"movie","tmdbId":43,"displayTitle":"未播放"}},"c:0":{"id":"c:0","completed":true,"updatedAt":12,"subtitleContext":{"kind":"movie","tmdbId":44,"displayTitle":"已看完"}},"d:0":{"id":"d:0","position":20,"duration":100,"subtitleContext":{"kind":"movie","tmdbId":45,"displayTitle":"隐藏"}}},"hiddenMedia":{"d:0":true},"browsing":{"tmdb-tv-42":{"id":"tmdb-tv-42","kind":"tv","tmdbId":42,"title":"剧集","score":8.5,"updatedAt":99999},"tmdb-movie-43":{"id":"tmdb-movie-43","kind":"movie","tmdbId":43,"title":"未播放"}}}`
	if err := os.WriteFile(filepath.Join(dir, "state.json"), []byte(raw), 0600); err != nil {
		t.Fatal(err)
	}
	s := New(product.Load(), "watched", false, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if len(s.state.Watched) != 2 || s.state.Watched["tmdb-tv-42"].Score != 8.5 || s.state.Watched["tmdb-tv-42"].UpdatedAt != 10000 {
		t.Fatalf("migration: %+v", s.state.Watched)
	}
	if len(s.state.History) != 4 || len(s.state.Browsing) != 2 {
		t.Fatal("migration altered source records")
	}
	if w := send(t, s, "POST", "/api/library/remove", `{"collection":"watched","ids":["tmdb-tv-42"]}`); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	restarted := New(product.Load(), "restart", false, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if len(restarted.state.Watched) != 1 || len(restarted.state.History) != 4 {
		t.Fatal("deleted watched title revived or progress was deleted")
	}
}

func TestWatchedOnlyRecordsConfirmedPlaybackAndDeletionNeverTouchesMedia(t *testing.T) {
	calls := 0
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { calls++; http.Error(w, "unexpected", 500) }))
	defer engine.Close()
	s := New(product.Load(), "watched", false, engine.URL)
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	// Loading details and metadata does not produce a watched entry.
	send(t, s, "PUT", "/api/library/browsed", `{"kind":"movie","tmdbId":42,"title":"只看详情","score":8.4}`)
	if len(s.state.Watched) != 0 {
		t.Fatal("detail visit recorded as playback")
	}
	save := func(id, kind string, position float64, started bool) {
		t.Helper()
		body, _ := json.Marshal(HistoryEntry{ID: id, Title: "标题", Position: position, Duration: 100, Started: started, SubtitleContext: &subtitleIdentity{Kind: kind, TMDBID: 42, DisplayTitle: "中文标题", BackdropThumbnailURL: "https://image.tmdb.org/t/p/w780/backdrop.jpg", Score: 8.2}})
		if w := send(t, s, "PUT", "/api/history", string(body)); w.Code != 200 {
			t.Fatal(w.Body.String())
		}
	}
	save("failed:0", "movie", 0, false)
	if len(s.state.Watched) != 0 {
		t.Fatal("unstarted source recorded")
	}
	save("a:0", "movie", 0, true)
	save("b:0", "tv", 5, true)
	save("c:0", "movie", 6, true)
	if len(s.state.Watched) != 2 || s.state.Watched["tmdb-movie-42"].Score != 8.2 || s.state.Watched["tmdb-movie-42"].BackdropThumbnailURL != "https://image.tmdb.org/t/p/w780/backdrop.jpg" {
		t.Fatalf("wrong titles: %+v", s.state.Watched)
	}
	w := send(t, s, "GET", "/api/library/watched", "")
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	if w = send(t, s, "POST", "/api/library/remove", `{"collection":"watched","ids":["tmdb-movie-42"]}`); w.Code != 200 || len(s.state.History) != 4 || len(s.state.Watched) != 1 || calls != 0 {
		t.Fatalf("removal affected media %d %d", w.Code, calls)
	}
	// Opening its details again does not restore a deleted entry; playing again does.
	send(t, s, "PUT", "/api/library/browsed", `{"kind":"movie","tmdbId":42,"title":"详情"}`)
	if len(s.state.Watched) != 1 {
		t.Fatal("detail revived watched title")
	}
	save("a:0", "movie", 7, true)
	if len(s.state.Watched) != 2 {
		t.Fatal("replay did not restore title")
	}
	if w = send(t, s, "PUT", "/api/library/watched", `{}`); w.Code != 405 {
		t.Fatal(w.Code)
	}
}

func TestWatchedWriteFailuresAndLimitAreTransactional(t *testing.T) {
	s := New(product.Load(), "watched", false, "")
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= maxBrowseEntries+1; i++ {
		s.recordWatched(HistoryEntry{SubtitleContext: &subtitleIdentity{Kind: "movie", TMDBID: i, DisplayTitle: "影片"}, Started: true})
	}
	if len(s.state.Watched) != maxBrowseEntries {
		t.Fatal("unbounded watched list")
	}
	prior := s.state.Watched
	s.stateDir = filepath.Join(t.TempDir(), "missing")
	if w := send(t, s, "PUT", "/api/history", `{"id":"bad:0","duration":100,"started":true,"subtitleContext":{"kind":"movie","tmdbId":9999,"displayTitle":"失败"}}`); w.Code != 500 {
		t.Fatal(w.Code)
	}
	if len(s.state.Watched) != len(prior) || s.state.Watched["tmdb-movie-9999"].ID != "" {
		t.Fatal("failed history write mutated watched")
	}
	for id := range prior {
		body, _ := json.Marshal(libraryRemoveRequest{Collection: "watched", IDs: []string{id}})
		if w := send(t, s, "POST", "/api/library/remove", string(body)); w.Code != 500 || s.state.Watched[id].ID == "" {
			t.Fatal("failed deletion mutated watched")
		}
		break
	}
}

func TestWatchedMetadataRefreshKeepsRecencyAndDoesNotRecordUnplayedDetails(t *testing.T) {
	s := New(product.Load(), "metadata", false, "")
	s.state.Watched = map[string]BrowseEntry{"tmdb-tv-42": {ID: "tmdb-tv-42", Kind: "tv", TMDBID: 42, Title: "旧名", UpdatedAt: 123}}
	s.updateWatchedMetadata(catalogTitle{Kind: "tv", TMDBID: 42, Title: "中文名", BackdropThumbnail: "https://image.tmdb.org/t/p/w780/backdrop.jpg", Score: 8.5})
	got := s.state.Watched["tmdb-tv-42"]
	if got.Score != 8.5 || got.BackdropThumbnailURL != "https://image.tmdb.org/t/p/w780/backdrop.jpg" || got.UpdatedAt != 123 {
		t.Fatalf("%+v", got)
	}
	delete(s.state.Watched, "tmdb-tv-42")
	s.updateWatchedMetadata(catalogTitle{Kind: "tv", TMDBID: 42, Title: "晚到的详情", Score: 8.5})
	if len(s.state.Watched) != 0 {
		t.Fatal("metadata response resurrected deleted title")
	}
}

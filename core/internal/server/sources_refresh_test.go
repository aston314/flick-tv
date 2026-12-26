package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	product "tv.flick.local"
)

func TestManualTVSearchBypassesFreshCacheAndRetainsOriginalSearchTime(t *testing.T) {
	var searches atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/tmdb/tv/123/external_ids":
			writeJSON(w, 200, map[string]string{"imdb_id": "tt1234567"})
		case "/fixture":
			n := searches.Add(1)
			items := []map[string]interface{}{{"imdb_id": "1234567", "hash": testHashA, "filename": "Open.Test.S01E01", "season": 1, "episode": 1}}
			if n > 1 {
				items = append(items, map[string]interface{}{"imdb_id": "1234567", "hash": testHashB, "filename": "Open.Test.S01E02", "season": 1, "episode": 2})
			}
			writeJSON(w, 200, map[string]interface{}{"imdb_id": "1234567", "torrents_count": len(items), "limit": 100, "torrents": items})
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.state.TMDBToken = "fixture-only"
	s.catalog.base = upstream.URL + "/tmdb"
	s.sources.eztv = upstream.URL + "/fixture"
	query := func(suffix string) sourceResult {
		t.Helper()
		w := send(t, s, "POST", "/api/catalog/sources"+suffix, `{"kind":"tv","tmdbId":123,"season":1,"episode":2}`)
		var r sourceResult
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &r) != nil {
			t.Fatalf("invalid result: %d %s", w.Code, w.Body.String())
		}
		return r
	}
	first := query("")
	if first.Cached || first.SearchedAt <= 0 || len(first.Items) != 1 || searches.Load() != 1 {
		t.Fatal("first query must reach source")
	}
	cached := query("")
	if !cached.Cached || cached.SearchedAt != first.SearchedAt || searches.Load() != 1 {
		t.Fatal("ordinary query must preserve cached result time")
	}
	time.Sleep(2 * time.Millisecond)
	refreshed := query("?refresh=1")
	if refreshed.Cached || refreshed.SearchedAt <= first.SearchedAt || len(refreshed.Items) != 2 || searches.Load() != 2 {
		t.Fatal("manual refresh must reach source and replace cached result")
	}
	cachedAgain := query("")
	if !cachedAgain.Cached || cachedAgain.SearchedAt != refreshed.SearchedAt || len(cachedAgain.Items) != 2 || searches.Load() != 2 {
		t.Fatal("normal navigation must reuse refreshed result")
	}
}

func TestManualMovieProviderRefreshBypassesOnlyItsOwnCache(t *testing.T) {
	var a, b atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/tmdb/movie/123/external_ids":
			writeJSON(w, 200, map[string]string{"imdb_id": "tt1234567"})
		case "/apibay":
			a.Add(1)
			writeJSON(w, 200, []map[string]string{{"name": "Open.Test", "info_hash": testHashA, "imdb": "tt1234567"}})
		default:
			b.Add(1)
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.state.TMDBToken = "fixture-only"
	s.catalog.base = upstream.URL + "/tmdb"
	s.sources.apibay = upstream.URL + "/apibay"
	query := func(suffix string) sourceResult {
		t.Helper()
		w := send(t, s, "POST", "/api/catalog/sources?provider=apibay"+suffix, `{"kind":"movie","tmdbId":123}`)
		var r sourceResult
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &r) != nil {
			t.Fatalf("invalid result: %d %s", w.Code, w.Body.String())
		}
		return r
	}
	first, cached := query(""), query("")
	if first.Cached || !cached.Cached || cached.SearchedAt != first.SearchedAt || a.Load() != 1 {
		t.Fatal("ordinary movie provider navigation must reuse cache")
	}
	time.Sleep(2 * time.Millisecond)
	refreshed := query("&refresh=1")
	if refreshed.Cached || refreshed.SearchedAt <= first.SearchedAt || a.Load() != 2 || b.Load() != 0 {
		t.Fatal("refresh must query only the selected provider")
	}
}

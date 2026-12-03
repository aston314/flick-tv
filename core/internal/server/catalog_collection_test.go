package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	product "tv.flick.local"
)

func TestCollectionNormalizesMembershipOnlyForMovies(t *testing.T) {
	raw := tmdbTitle{ID: 603, Collection: &catalogCollection{ID: 2344, Name: "黑客帝国（系列）"}}
	film := normalizeTitle(raw, "movie")
	if film.Collection == nil || film.Collection.ID != 2344 {
		t.Fatal(film)
	}
	film.Collection.Name = "changed"
	if raw.Collection.Name != "黑客帝国（系列）" {
		t.Fatal("normalization must not mutate cached metadata")
	}
	if normalizeTitle(raw, "tv").Collection != nil {
		t.Fatal("movie collections must not leak into TV")
	}
	raw.Collection.ID = 0
	if normalizeTitle(raw, "movie").Collection != nil {
		t.Fatal("invalid collection identity")
	}
}

func TestCollectionUsesChineseChronologicalPartsAndBoundedMetadataCache(t *testing.T) {
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/collection/2344" || r.URL.Query().Get("language") != "zh" || r.Header.Get("Authorization") != "Bearer private" {
			t.Error("wrong collection request", r.URL.Path)
		}
		writeJSON(w, 200, map[string]interface{}{"id": 2344, "name": "黑客帝国（系列）", "parts": []tmdbTitle{{ID: 624860, Title: "第四部", Release: "2021-12-16", Poster: "/poster.jpg"}, {ID: 2, Title: "日期未定"}, {ID: 603, Title: "第一部", Release: "1999-03-31"}, {ID: 603, Title: "重复"}, {ID: 0, Title: "无效"}, {ID: 3, Title: "排除", Adult: true}, {ID: 604, Title: "第二部", Release: "2003-05-15"}}})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "private"
	for range 2 {
		w := send(t, s, "GET", "/api/catalog/collection/2344", "")
		var result struct {
			ID    int            `json:"id"`
			Name  string         `json:"name"`
			Items []catalogTitle `json:"items"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != 200 {
			t.Fatal(w.Code, w.Body.String(), err)
		}
		if result.ID != 2344 || result.Name != "黑客帝国（系列）" || len(result.Items) != 4 || result.Items[0].TMDBID != 603 || result.Items[1].TMDBID != 604 || result.Items[2].TMDBID != 624860 || result.Items[3].TMDBID != 2 {
			t.Fatal(result)
		}
		if result.Items[2].Poster != "https://image.tmdb.org/t/p/w342/poster.jpg" || result.Items[0].Kind != "movie" {
			t.Fatal(result.Items)
		}
	}
	if calls != 1 {
		t.Fatal("collection was not cached", calls)
	}
}

func TestCollectionValidatesRouteAndRejectsMismatchedUpstreamIdentity(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	for _, path := range []string{"/api/catalog/collection/0", "/api/catalog/collection/bad", "/api/catalog/collection/2147483648"} {
		if w := send(t, s, "GET", path, ""); w.Code != 400 {
			t.Fatal(path, w.Code)
		}
	}
	if w := send(t, s, "GET", "/api/catalog/collection/1/parts", ""); w.Code != 404 {
		t.Fatal(w.Code)
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]interface{}{"id": 42, "parts": []tmdbTitle{}})
	}))
	defer upstream.Close()
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "private"
	if w := send(t, s, "GET", "/api/catalog/collection/2344", ""); w.Code != 502 {
		t.Fatal(w.Code, w.Body.String())
	}
}

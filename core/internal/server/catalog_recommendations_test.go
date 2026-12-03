package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestRecommendationsKeepKindLanguagePageAndCache(t *testing.T) {
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/tv/1396/recommendations" || r.URL.Query().Get("language") != "zh" || r.URL.Query().Get("page") != "2" || r.Header.Get("Authorization") != "Bearer private" {
			t.Error("incorrect recommendation request", r.URL)
		}
		writeJSON(w, 200, map[string]interface{}{"page": 2, "total_pages": 3, "results": []tmdbTitle{{ID: 1396, Name: "原影片"}, {ID: 42, Name: "推荐剧集", Poster: "/poster.jpg"}, {ID: 42, Name: "重复"}, {ID: 43, Name: "排除", Adult: true}}})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base, s.state.TMDBToken = upstream.URL, "private"
	for range 2 {
		w := send(t, s, "GET", "/api/catalog/tv/1396/recommendations?page=2", "")
		var list struct {
			Items   []catalogTitle `json:"items"`
			HasMore bool           `json:"hasMore"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &list); err != nil || w.Code != 200 || len(list.Items) != 1 || list.Items[0].Kind != "tv" || list.Items[0].Title != "推荐剧集" || !list.HasMore {
			t.Fatal(w.Code, w.Body.String(), err)
		}
	}
	if calls != 1 {
		t.Fatal("recommendation page was not cached", calls)
	}
}

func TestRecommendationsValidateInputsAndReturnExplicitEmptyList(t *testing.T) {
	s := New(product.Load(), "fixture", true, "")
	for _, path := range []string{"/api/catalog/movie/0/recommendations", "/api/catalog/tv/1/recommendations?page=0", "/api/catalog/movie/1/recommendations?page=501"} {
		if w := send(t, s, "GET", path, ""); w.Code != 400 {
			t.Fatal(path, w.Code)
		}
	}
	w := send(t, s, "GET", "/api/catalog/movie/27205/recommendations", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"items":[]`) {
		t.Fatal(w.Code, w.Body.String())
	}
}

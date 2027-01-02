package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sync"
	"testing"
	product "tv.flick.local"
)

func TestCatalogLocaleSeparatesCacheAndDoesNotChangeCanonicalQueries(t *testing.T) {
	calls := map[string]int{}
	var mu sync.Mutex
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lang := r.URL.Query().Get("language")
		mu.Lock()
		calls[lang]++
		mu.Unlock()
		writeJSON(w, 200, map[string]interface{}{"page": 1, "total_pages": 1, "results": []interface{}{map[string]interface{}{"id": 41, "title": lang, "original_title": "Stable original", "original_language": "en", "production_countries": []interface{}{map[string]string{"iso_3166_1": "US"}}}}})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "test-private"
	for _, lang := range []string{"zh-CN", "zh-TW", "en-US", "zh-CN"} {
		req := httptest.NewRequest("GET", "/api/catalog/movie", nil)
		req.Header.Set("X-Flick-Language", lang)
		w := httptest.NewRecorder()
		s.ServeHTTP(w, req)
		var got struct {
			Items []catalogTitle `json:"items"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || len(got.Items) != 1 || got.Items[0].Title != lang || got.Items[0].OriginalTitle != "Stable original" {
			t.Fatalf("locale %s: %d %s", lang, w.Code, w.Body.String())
		}
	}
	mu.Lock()
	defer mu.Unlock()
	for _, lang := range []string{"zh-CN", "zh-TW", "en-US"} {
		if calls[lang] != 1 {
			t.Fatalf("locale cache collision/miss: %+v", calls)
		}
	}
	if catalogCacheKey("id", "/movie/1", url.Values{}) != catalogCacheKey("id", "/movie/1", url.Values{"language": {"zh"}}) {
		t.Fatal("canonical default changed")
	}
	if catalogLanguage(withCatalogLanguage(context.Background(), "bogus")) != "" {
		t.Fatal("invalid locale forwarded")
	}
	if !validUILanguage("system") || validUILanguage("bogus") {
		t.Fatal("invalid UI preference policy")
	}
}

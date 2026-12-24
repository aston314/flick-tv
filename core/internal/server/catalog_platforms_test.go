package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	product "tv.flick.local"
)

func TestTVDetailsReuseNetworksWithoutFetchingProviders(t *testing.T) {
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/tv/123" {
			t.Errorf("unexpected extra request: %s", r.URL.Path)
		}
		writeJSON(w, 200, map[string]interface{}{"id": 123, "name": "剧集", "networks": []map[string]interface{}{
			{"id": 2007, "name": "腾讯视频", "logo_path": "/tencent.png"},
			{"id": 2007, "name": "Duplicate"},
			{"id": 213, "name": " Netflix ", "logo_path": "https://wrong.example/logo.png"},
			{"id": 0, "name": "Invalid"},
		}})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "test-token"
	w := send(t, s, "GET", "/api/catalog/tv/123", "")
	var title catalogTitle
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &title) != nil || len(title.Platforms) != 2 || calls != 1 {
		t.Fatalf("unexpected details: %d %s calls=%d", w.Code, w.Body.String(), calls)
	}
	if title.Platforms[0].LogoURL != "https://image.tmdb.org/t/p/w154/tencent.png" || title.Platforms[1].LogoURL != "" || title.Platforms[1].Name != "Netflix" {
		t.Fatalf("unexpected platforms: %+v", title.Platforms)
	}
}

func TestMoviePlatformsKeepOneMarketAndCacheDeduplicatedAvailability(t *testing.T) {
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/movie/456/watch/providers" {
			t.Errorf("unexpected request: %s", r.URL.Path)
		}
		_, _ = w.Write([]byte(`{"results":{"US":{"flatrate":[{"provider_id":8,"provider_name":"Netflix","logo_path":"/netflix.png","display_priority":3}],"rent":[{"provider_id":9,"provider_name":"Prime Video","display_priority":1},{"provider_id":8,"provider_name":"Netflix","display_priority":3}],"buy":[{"provider_id":0,"provider_name":"Bad"}]},"RU":{"flatrate":[{"provider_id":999,"provider_name":"Other market"}]}}}`))
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "test-token"
	for range 2 {
		w := send(t, s, "GET", "/api/catalog/movie/456/platforms", "")
		var result struct {
			Items       []catalogPlatform `json:"items"`
			Region      string            `json:"region"`
			Attribution string            `json:"attribution"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Region != "US" || result.Attribution != "JustWatch" || len(result.Items) != 2 || result.Items[0].ID != 9 || result.Items[1].ID != 8 {
			t.Fatalf("unexpected platform response: %d %s", w.Code, w.Body.String())
		}
		if result.Items[1].LogoURL != "https://image.tmdb.org/t/p/w154/wwemzKWzjKYJFfCeiB57q3r4Bcm.png" || result.Items[1].LogoFallbackURL != "https://image.tmdb.org/t/p/w92/netflix.png" {
			t.Fatal("a verified network logo should retain the original provider logo as fallback")
		}
	}
	if calls != 1 {
		t.Fatalf("availability cache missed: %d", calls)
	}
}

func TestMoviePlatformsDoNotFallbackToAnotherCountry(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"results":{"RU":{"flatrate":[{"provider_id":999,"provider_name":"Other market"}]}}}`))
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "test-token"
	w := send(t, s, "GET", "/api/catalog/movie/456/platforms", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"items":[]`) {
		t.Fatalf("should be empty for the configured market: %d %s", w.Code, w.Body.String())
	}
}

func TestPlatformDiscoverSeparatesNetworkAndProviderIDsAndPages(t *testing.T) {
	for _, kind := range []string{"movie", "tv"} {
		t.Run(kind, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				q := r.URL.Query()
				if r.URL.Path != "/discover/"+kind || q.Get("page") != "2" || q.Get("include_adult") != "false" {
					t.Errorf("wrong discover query: %s?%s", r.URL.Path, q.Encode())
				}
				if kind == "tv" && (q.Get("with_networks") != "213" || q.Get("with_watch_providers") != "" || q.Get("watch_region") != "") {
					t.Errorf("mixed network/provider namespaces: %s", q.Encode())
				}
				if kind == "movie" && (q.Get("with_watch_providers") != "213" || q.Get("watch_region") != "US" || q.Get("with_networks") != "") {
					t.Errorf("wrong provider region: %s", q.Encode())
				}
				writeJSON(w, 200, map[string]interface{}{"total_pages": 3, "total_results": 60, "results": []map[string]interface{}{{"id": 22, "name": "剧集", "title": "电影"}, {"id": 22}, {"id": 0}, {"id": 33, "adult": true}}})
			}))
			defer upstream.Close()
			s := New(product.Load(), "test", false, "")
			s.catalog.base = upstream.URL
			s.state.TMDBToken = "test-token"
			w := send(t, s, "GET", "/api/catalog/platform/"+kind+"/213?page=2", "")
			var result struct {
				Items   []catalogTitle `json:"items"`
				Page    int            `json:"page"`
				HasMore bool           `json:"hasMore"`
			}
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Page != 2 || !result.HasMore || len(result.Items) != 1 || result.Items[0].Kind != kind {
				t.Fatalf("unexpected page: %d %s", w.Code, w.Body.String())
			}
		})
	}
}

func TestPlatformDatesUseLocalWeekToDateAndRejectInvalidFilters(t *testing.T) {
	day := time.Date(2026, 12, 16, 0, 0, 0, 0, time.UTC)
	params, ok := platformCatalogQuery("tv", 213, "week", day, "Asia/Shanghai")
	if !ok || params.Get("air_date.gte") != "2026-12-14" || params.Get("air_date.lte") != "2026-12-16" || params.Get("timezone") != "Asia/Shanghai" {
		t.Fatalf("wrong week-to-date query: %v", params)
	}
	params, _ = platformCatalogQuery("tv", 213, "ongoing", day, "")
	if params.Get("with_status") != "0" {
		t.Fatal("returning-series status must be numeric")
	}
	for _, category := range []string{"latest", "month"} {
		params, ok = platformCatalogQuery("tv", 213, category, day, "")
		if !ok || params.Get("first_air_date.lte") != "2026-12-16" {
			t.Fatal("new releases must not include future premieres")
		}
	}
	s := New(product.Load(), "test", true, "")
	for _, path := range []string{"/api/catalog/platform/movie/8?category=week", "/api/catalog/platform/tv/0", "/api/catalog/platform/tv/213?page=501", "/api/catalog/platform/tv/213?category=bogus", "/api/catalog/platform/tv/213?date=oops", "/api/catalog/movie/nope/platforms"} {
		if w := send(t, s, "GET", path, ""); w.Code != 400 {
			t.Errorf("%s accepted: %d %s", path, w.Code, w.Body.String())
		}
	}
}

package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"testing"
	"time"

	product "tv.flick.local"
)

func TestTVWeekToDateCalendarBoundaries(t *testing.T) {
	for _, row := range []struct{ date, start string }{
		{"2026-12-10", "2026-12-07"}, {"2026-12-07", "2026-12-07"}, {"2026-12-13", "2026-12-07"},
		{"2026-01-01", "2025-12-29"}, {"2024-03-01", "2024-02-26"},
	} {
		day, _ := time.Parse("2006-01-02", row.date)
		start, end := catalogWeekToDate(day)
		if start != row.start || end != row.date {
			t.Fatalf("%s: %s..%s", row.date, start, end)
		}
	}
	local := time.Date(2026, 12, 7, 0, 5, 0, 0, time.FixedZone("device", 8*3600))
	_, params, ok := tvHomeSectionQuery("zh_today", local)
	if !ok || params.Get("air_date.lte") != "2026-12-07" {
		t.Fatal("device Monday became UTC Sunday", params)
	}
	_, params, ok = tvHomeSectionQuery("zh_week", local)
	if !ok || params.Get("air_date.gte") != "2026-12-07" || params.Get("air_date.lte") != "2026-12-07" {
		t.Fatal(params)
	}
}

func TestEveryTVTodayShelfHasMatchingWeekFilters(t *testing.T) {
	now := time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC)
	prefixes := []string{"zh", "en", "ko", "ja", "zh_anime", "ja_anime", "en_anime"}
	for _, p := range tvHomeProviders {
		prefixes = append(prefixes, p.id)
	}
	for _, prefix := range prefixes {
		_, daily, _ := tvHomeSectionQuery(prefix+"_today", now)
		path, weekly, ok := tvHomeSectionQuery(prefix+"_week", now)
		if !ok || path != "/discover/tv" {
			t.Fatal(prefix, path, ok)
		}
		for _, key := range []string{"with_networks", "with_original_language", "with_genres", "without_genres", "sort_by", "include_adult"} {
			if weekly.Get(key) != daily.Get(key) {
				t.Fatalf("%s changed %s: %v / %v", prefix, key, daily, weekly)
			}
		}
		if weekly.Get("air_date.gte") != "2026-12-07" || weekly.Get("air_date.lte") != "2026-12-10" || weekly.Get("first_air_date.lte") != "2026-12-10" || weekly.Get("first_air_date.gte") != "" {
			t.Fatal(prefix, weekly)
		}
	}
	if path, params, ok := tvHomeSectionQuery("trending_week", now); !ok || path != "/trending/tv/week" || params.Get("air_date.gte") != "" {
		t.Fatal("hot list became an airing list", path, params)
	}
	if _, _, ok := tvHomeSectionQuery("unknown_week", now); ok {
		t.Fatal("unknown weekly shelf accepted")
	}
}

func TestTVWeeklyHTTPPaginationUsesSuppliedLocalDayAndTimezone(t *testing.T) {
	var calls []url.Values
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		calls = append(calls, q)
		if r.URL.Path != "/discover/tv" || q.Get("air_date.gte") != "2026-12-07" || q.Get("air_date.lte") != "2026-12-10" || q.Get("first_air_date.lte") != "2026-12-10" || q.Get("first_air_date.gte") != "" || q.Get("timezone") != "Asia/Shanghai" || q.Get("page") != "2" {
			t.Errorf("incorrect calendar request %s %v", r.URL.Path, q)
		}
		writeJSON(w, 200, map[string]interface{}{"page": 2, "total_pages": 3, "total_results": 50, "results": []interface{}{map[string]interface{}{"id": 42, "name": "老剧本周更新", "first_air_date": "2001-01-01"}}})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "test-token"
	for _, query := range []string{"section=netflix_week", "provider=tencent&category=week"} {
		w := send(t, s, "GET", "/api/catalog/tv?"+query+"&date=2026-12-10&timezone=Asia%2FShanghai&page=2", "")
		var got struct {
			Page    int            `json:"page"`
			HasMore bool           `json:"hasMore"`
			Items   []catalogTitle `json:"items"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || got.Page != 2 || !got.HasMore || len(got.Items) != 1 || got.Items[0].Year != "2001" {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	if len(calls) != 2 || calls[0].Get("with_networks") != "213" || calls[1].Get("with_networks") != "2007" {
		t.Fatal(calls)
	}
	for _, provider := range []string{"tencent", "iqiyi", "youku", "mango", "bilibili"} {
		if !validCatalogCategory("tv", provider, "week") {
			t.Fatal(provider)
		}
	}
}

func TestTVCalendarRejectsBadInputBeforeAccessingUpstream(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	for _, query := range []string{"date=2026-02-30", "date=bad", "date=2026-12-10&timezone=https%3A%2F%2Fbad", "date=2026-12-10&timezone=Asia%2FShanghai%0AX", "timezone=UTC"} {
		w := send(t, s, "GET", "/api/catalog/tv?section=zh_week&"+query, "")
		if w.Code != 400 {
			t.Fatal(query, w.Code, w.Body.String())
		}
	}
	for _, path := range []string{"/api/catalog/tv?section=zh_today", "/api/catalog/tv?section=zh_week&date=2026-12-10", "/api/catalog/tv?category=week&provider=iqiyi&date=2026-12-10"} {
		if w := send(t, s, "GET", path, ""); w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
	}
}

func TestWeeklyFixtureSupportsMoreAndSecondPage(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	counts := []int{}
	for _, page := range []string{"1", "2"} {
		w := send(t, s, "GET", "/api/catalog/tv?section=zh_week&date=2026-12-10&page="+page, "")
		var body struct {
			Items   []catalogTitle `json:"items"`
			HasMore bool           `json:"hasMore"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil || body.HasMore != (page == "1") {
			t.Fatal(w.Body.String())
		}
		counts = append(counts, len(body.Items))
	}
	if !reflect.DeepEqual(counts, []int{20, 1}) {
		t.Fatal(counts)
	}
}

func TestEmptyDailyFixtureDoesNotSuppressWeeklyShelf(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	for _, row := range []struct {
		section string
		count   int
	}{{"en_today", 0}, {"en_week", 20}} {
		w := send(t, s, "GET", "/api/catalog/tv?section="+row.section+"&date=2026-12-10", "")
		var got struct {
			Items []catalogTitle `json:"items"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || len(got.Items) != row.count {
			t.Fatal(row.section, w.Body.String())
		}
	}
}

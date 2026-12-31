package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	product "tv.flick.local"
)

func TestKnabenPublicV2CountsPreserveZeroAndFreshPair(t *testing.T) {
	now := time.Date(2026, 12, 30, 2, 0, 0, 0, time.UTC)
	var hit knabenHit
	data := `{"title":"Open Test (2025) 1080p","hash":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","categoryId":[3001000,3000000],"bytes":10000,"seeders":102,"peers":42,"liveSeeders":0,"livePeers":39,"lastSeen":"2026-12-30T00:47:19+00:00","date":"2025-03-03T00:00:00Z"}`
	if err := json.Unmarshal([]byte(data), &hit); err != nil {
		t.Fatal(err)
	}
	item, ok := knabenNormalize(hit, "movie", []string{"Open Test"}, "2025", now)
	if !ok || item.Seeders != 0 || item.Peers != 39 || item.Counts.Basis != "observed" || item.Counts.Seeders == nil || *item.Counts.Seeders != 0 {
		t.Fatalf("wrong observed pair: %+v", item)
	}
	old := magnetChoice{Hash: testHashA, Provider: "YTS", Seeders: 999, Peers: 1}
	for _, items := range [][]magnetChoice{mergeChoices([]magnetChoice{old}, []magnetChoice{item}), mergeChoices([]magnetChoice{item}, []magnetChoice{old})} {
		if len(items) != 1 || items[0].Seeders != 0 || items[0].Peers != 39 || items[0].Counts.Basis != "observed" {
			t.Fatalf("raw max overwrote observed pair: %+v", items)
		}
	}
	stale := knabenCounts(hit, now.Add(48*time.Hour))
	if stale.Basis != "stale" || *stale.Seeders != 102 || *stale.Peers != 42 {
		t.Fatal(stale)
	}
	hit.LivePeers = nil
	hit.LiveSeeders = nil
	hit.Seeders = nil
	counts := knabenCounts(hit, now)
	if counts.Basis != "reported" || counts.Seeders != nil || *counts.Peers != 42 {
		t.Fatal("missing count became zero")
	}
	hit.LiveSeeders = new(sourceNumber)
	counts = knabenCounts(hit, now)
	if counts.Basis != "observed" || counts.Seeders == nil || *counts.Seeders != 0 || counts.Peers != nil {
		t.Fatal("mixed reported and observed pairs")
	}
}

func TestKnabenIdentityStrictMovieAndTelevision(t *testing.T) {
	now := time.Now()
	aliases := []string{"Open Test Extended", "Open Test"}
	for _, tc := range []struct {
		kind, title     string
		category        int
		want            bool
		season, episode int
		pack, series    bool
	}{
		{"movie", "Open.Test.2025.1080p", 3000000, true, 0, 0, false, false},
		{"movie", "Open Test Extended (2025) 1080p", 3000000, true, 0, 0, false, false},
		{"movie", "Open Test 2015 1080p", 3000000, false, 0, 0, false, false},
		{"movie", "Open Test Returns 2025 1080p", 3000000, false, 0, 0, false, false},
		{"movie", "Open Test 1080p", 3000000, false, 0, 0, false, false},
		{"movie", "Open Test 2025", 2000000, false, 0, 0, false, false},
		{"movie", "Open Test 2025 S01E01", 3000000, false, 0, 0, false, false},
		{"tv", "Open.Test.S01E02.1080p", 2000000, true, 1, 2, false, false},
		{"tv", "Open Test Extended 2025 S02E03", 2000000, true, 2, 3, false, false},
		{"tv", "Open Test Season 2 Pack", 2000000, true, 2, 0, true, false},
		{"tv", "Open Test Complete Series", 2000000, true, 0, 0, true, true},
		{"tv", "Open Test S01-S05 Complete", 2000000, true, 0, 0, true, true},
		{"tv", "Open Test S01E02-E03", 2000000, false, 0, 0, false, false},
		{"tv", "Open Test Other S01E02", 2000000, false, 0, 0, false, false},
		{"tv", "Open Test S01.1080p", 2000000, false, 0, 0, false, false},
		{"tv", "Open Test S01E02", 3000000, false, 0, 0, false, false},
	} {
		hit := knabenHit{Title: tc.title, Hash: testHashA, CategoryID: []int{tc.category}}
		row, ok := knabenNormalize(hit, tc.kind, aliases, "2025", now)
		if ok != tc.want || ok && (row.Season != tc.season || row.Episode != tc.episode || row.Pack != tc.pack || row.SeriesPack != tc.series) {
			t.Errorf("%s: got %+v %t", tc.title, row, ok)
		}
	}
	hit := knabenHit{Title: "Open Test 2025", Hash: testHashA, Magnet: "magnet:?xt=urn:btih:" + testHashB, CategoryID: []int{3000000}}
	if _, ok := knabenNormalize(hit, "movie", aliases, "2025", now); ok {
		t.Fatal("mismatched hash/magnet accepted")
	}
}

func TestKnabenProviderReusesTrustedTMDBDetailAndIndependentCache(t *testing.T) {
	var details, ids, knaben, yts atomic.Int32
	now := time.Now().UTC().Format(time.RFC3339)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/tmdb/movie/41":
			details.Add(1)
			if r.URL.Query().Get("append_to_response") != catalogDetailAppend {
				t.Error("detail cache key differs")
			}
			writeJSON(w, 200, map[string]interface{}{"id": 41, "title": "测试影片", "original_title": "Open Test", "original_language": "en", "release_date": "2025-01-01", "external_ids": map[string]string{"imdb_id": "tt1234567"}, "alternative_titles": map[string]interface{}{"titles": []map[string]string{{"title": "Open Test Extended", "iso_3166_1": "US"}}}})
		case "/tmdb/movie/41/external_ids":
			ids.Add(1)
			writeJSON(w, 200, map[string]string{"imdb_id": "tt1234567"})
		case "/knaben":
			knaben.Add(1)
			q := r.URL.Query()
			if q.Get("q") != "Open Test 2025" || q.Get("c") != "3000000" || q.Get("s") != "150" || q.Get("o") != "seeders" || !q.Has("dead") {
				t.Error("unsafe query", r.URL.RawQuery)
			}
			writeJSON(w, 200, map[string]interface{}{"total": map[string]interface{}{"value": 3, "relation": "eq"}, "hits": []map[string]interface{}{
				{"hash": testHashA, "title": "Open.Test.2025.1080p", "categoryId": []int{3000000}, "seeders": 500, "liveSeeders": 0, "livePeers": 9, "lastSeen": now},
				{"hash": testHashB, "title": "Open.Test.2015.1080p", "categoryId": []int{3000000}},
				{"hash": strings.Repeat("c", 40), "title": "Open Test Extended (2025) 2160p", "categoryId": []int{3000000}, "seeders": 3},
			}})
		case "/yts":
			yts.Add(1)
			writeJSON(w, 200, map[string]interface{}{"data": map[string]interface{}{"movie": map[string]interface{}{"imdb_code": "tt1234567", "title": "Open Test", "torrents": []map[string]interface{}{{"hash": testHashA, "quality": "1080p", "seeds": 8}}}}})
		default:
			t.Error("unexpected upstream", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer up.Close()
	s := New(product.Load(), "test", false, "")
	s.state.TMDBToken = "fixture-only"
	s.catalog.base = up.URL + "/tmdb"
	s.sources.knaben = up.URL + "/knaben"
	s.sources.knabenProxy = ""
	s.sources.yts = up.URL + "/yts"
	if r := send(t, s, "GET", "/api/catalog/movie/41", ""); r.Code != 200 {
		t.Fatal(r.Body.String())
	}
	body := `{"kind":"movie","tmdbId":41}`
	query := func(provider string) sourceResult {
		t.Helper()
		var result sourceResult
		w := send(t, s, "POST", "/api/catalog/sources?provider="+provider, body)
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil {
			t.Fatal(w.Code, w.Body.String())
		}
		return result
	}
	first := query("knaben")
	if first.Partial || len(first.Items) != 1 || first.Providers[0].Name != "Knaben" || knaben.Load() != 1 || details.Load() != 1 || ids.Load() != 0 || yts.Load() != 0 {
		t.Fatalf("unexpected requests/result %+v", first)
	}
	cached := query("knaben")
	if !cached.Cached || knaben.Load() != 1 || details.Load() != 1 || ids.Load() != 0 {
		t.Fatal("did not reuse cache")
	}
	other := query("yts")
	if len(other.Items) != 1 || yts.Load() != 1 || knaben.Load() != 1 || ids.Load() != 0 {
		t.Fatal("provider coupling", other)
	}
	refreshed := query("knaben&refresh=1")
	if refreshed.Cached || knaben.Load() != 2 || details.Load() != 1 || ids.Load() != 0 || yts.Load() != 1 {
		t.Fatal("refresh did not stay isolated")
	}
	for _, kind := range []string{"movie", "tv"} {
		r := send(t, s, "GET", "/api/catalog/source-providers?kind="+kind, "")
		if !strings.Contains(r.Body.String(), `"id":"knaben"`) {
			t.Fatal(r.Body.String())
		}
	}
}

func TestKnabenTVSingleSearchAndDuplicateConflict(t *testing.T) {
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query().Get("q")
		if q != "Open Test" {
			t.Errorf("TV must use only the English title, got %q", q)
		}
		writeJSON(w, 200, map[string]interface{}{"total": map[string]interface{}{"value": 4, "relation": "eq"}, "hits": []map[string]interface{}{
			{"hash": testHashA, "title": "Open Test S01E02", "categoryId": []int{2000000}},
			{"hash": testHashA, "title": "Open Test S01E03", "categoryId": []int{2000000}},
			{"hash": testHashB, "title": "Open Test S01 Complete", "categoryId": []int{2000000}},
			{"hash": strings.Repeat("c", 40), "title": "Open Test S04E02-E03", "categoryId": []int{2000000}},
		}})
	}))
	defer up.Close()
	s := newSourceService()
	s.knaben = up.URL
	s.knabenProxy = ""
	title := knabenTitle{OriginalName: "Open Test", Name: "Alias", FirstAirDate: "2025-01-01"}
	items, message, err := s.knabenChoices(context.Background(), "tv", title, "Open Test")
	if err != nil || message == "" || len(items) != 1 || items[0].Hash != testHashB || !items[0].Pack || items[0].Season != 1 {
		t.Fatal(items, partial, message, err)
	}
}

func TestKnabenProxyFirstAndBoundedDirectFallback(t *testing.T) {
	if service := newSourceService(); service.knabenProxy != regionalOnlineProxy+knabenEndpoint {
		t.Fatal("Knaben must use the configured regional proxy")
	}
	for _, tc := range []struct {
		name, proxyBody string
		proxyStatus     int
		wantDirect      bool
	}{
		{"success", `{"hits":[],"total":{"value":0}}`, 200, false},
		{"invalid payload", `{"error":"upstream unavailable"}`, 200, true},
		{"http failure", "blocked", 403, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var proxyCalls, directCalls atomic.Int32
			up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Query().Get("q") != "Open Test" || r.URL.Query().Get("c") != "3000000" || r.Header.Get("Authorization") != "" {
					t.Error("unexpected request")
				}
				if r.URL.Path == "/proxy" {
					proxyCalls.Add(1)
					w.WriteHeader(tc.proxyStatus)
					_, _ = w.Write([]byte(tc.proxyBody))
					return
				}
				directCalls.Add(1)
				_, _ = w.Write([]byte(`{"hits":[],"total":{"value":0}}`))
			}))
			defer up.Close()
			service := newSourceService()
			service.knaben = up.URL + "/direct"
			service.knabenProxy = up.URL + "/proxy"
			result, err := service.knabenSearch(context.Background(), url.Values{"q": {"Open Test"}, "c": {"3000000"}})
			if err != nil || result.Hits == nil || proxyCalls.Load() == 0 || (directCalls.Load() > 0) != tc.wantDirect {
				t.Fatalf("routing failed: proxy=%d direct=%d result=%+v err=%v", proxyCalls.Load(), directCalls.Load(), result, err)
			}
			ctx, cancel := context.WithCancel(context.Background())
			cancel()
			oldProxy, oldDirect := proxyCalls.Load(), directCalls.Load()
			if _, err := service.knabenSearch(ctx, url.Values{"q": {"Open Test"}}); err == nil || proxyCalls.Load() != oldProxy || directCalls.Load() != oldDirect {
				t.Fatal("cancelled search issued a new request")
			}
		})
	}
}

func TestKnabenMovieQueryIncludesTMDBYearOnlyOnce(t *testing.T) {
	queries := make(chan string, 8)
	up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		queries <- r.URL.Query().Get("q")
		writeJSON(w, 200, map[string]interface{}{"total": map[string]interface{}{"value": 1, "relation": "eq"}, "hits": []map[string]interface{}{{"hash": testHashA, "title": "1917 2019 1080p", "categoryId": []int{3000000}}}})
	}))
	defer up.Close()
	service := newSourceService()
	service.knaben = up.URL
	service.knabenProxy = ""
	movie := knabenTitle{OriginalTitle: "1917", Title: "一九一七", ReleaseDate: "2019-12-25"}
	result, _, err := service.knabenChoices(context.Background(), "movie", movie, "1917")
	if err != nil || len(result) != 1 {
		t.Fatalf("strict title matching no longer works: %v %v", result, err)
	}
	if len(queries) != 1 {
		t.Fatalf("expected one query, got %d", len(queries))
	}
	if first := <-queries; first != "1917 2019" {
		t.Fatalf("movie query changed: %q", first)
	}
	movie.ReleaseDate = ""
	if items, _, err := service.knabenChoices(context.Background(), "movie", movie, "1917"); err != nil || len(items) != 0 || len(queries) != 0 {
		t.Fatal("missing TMDB year must not issue an unbounded film search")
	}
}

func TestKnabenNonEnglishWorkUsesEnglishTMDBDetailOnly(t *testing.T) {
	for _, tc := range []struct {
		kind, english, wantQuery string
		fail                     bool
	}{
		{"movie", "English Film", "English Film 2025", false},
		{"tv", "English Series", "English Series", false},
		{"movie", "中文原名", "", false},
		{"tv", "", "", false},
		{"movie", "English Film", "English Film 2025", true},
	} {
		t.Run(tc.kind+tc.english+fmt.Sprint(tc.fail), func(t *testing.T) {
			var zh, en, searches atomic.Int32
			up := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/tmdb/" + tc.kind + "/41":
					name := "中文原名"
					switch r.URL.Query().Get("language") {
					case "zh":
						zh.Add(1)
					case "en-US":
						en.Add(1)
						name = tc.english
					default:
						t.Error("unexpected TMDB language", r.URL.RawQuery)
					}
					writeJSON(w, 200, map[string]interface{}{"id": 41, "title": name, "name": name, "original_title": "中文原名", "original_name": "中文原名", "original_language": "zh", "release_date": "2025-01-01", "first_air_date": "2025-01-01", "external_ids": map[string]string{"imdb_id": "tt1234567"}})
				case "/knaben":
					searches.Add(1)
					if r.URL.Query().Get("q") != tc.wantQuery {
						t.Errorf("unexpected query %q", r.URL.Query().Get("q"))
					}
					if tc.fail {
						http.Error(w, "fixture failure", http.StatusBadRequest)
						return
					}
					writeJSON(w, 200, map[string]interface{}{"total": map[string]interface{}{"value": 0}, "hits": []knabenHit{}})
				default:
					t.Error("unexpected request", r.URL.Path)
					http.NotFound(w, r)
				}
			}))
			defer up.Close()
			s := New(product.Load(), "test", false, "")
			s.state.TMDBToken = "fixture-only"
			s.catalog.base = up.URL + "/tmdb"
			s.sources.knaben = up.URL + "/knaben"
			s.sources.knabenProxy = ""
			if r := send(t, s, "GET", "/api/catalog/"+tc.kind+"/41", ""); r.Code != 200 {
				t.Fatal(r.Body.String())
			}
			query := func() sourceResult {
				var result sourceResult
				r := send(t, s, "POST", "/api/catalog/sources?provider=knaben", `{"kind":"`+tc.kind+`","tmdbId":41}`)
				if r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &result) != nil {
					t.Fatal(r.Code, r.Body.String())
				}
				return result
			}
			result := query()
			wantSearch := int32(0)
			if tc.wantQuery != "" {
				wantSearch = 1
			}
			if len(result.Items) != 0 || zh.Load() != 1 || en.Load() != 1 || (!tc.fail && searches.Load() != wantSearch) || (tc.fail && searches.Load() == 0) {
				t.Fatalf("result=%+v counts=%d/%d/%d", result, zh.Load(), en.Load(), searches.Load())
			}
			if tc.fail {
				if !result.Partial || result.Providers[0].Status != "error" || strings.Contains(result.Providers[0].Message, "部分片名") {
					t.Fatalf("failure misrepresented: %+v", result)
				}
				return
			}
			if result.Partial || result.Providers[0].Status != "ok" {
				t.Fatalf("empty search must not be a failure: %+v", result)
			}
			if !query().Cached || searches.Load() != wantSearch || en.Load() != 1 {
				t.Fatal("successful empty result was queried again")
			}
		})
	}
}

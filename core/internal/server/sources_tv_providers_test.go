package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	product "tv.flick.local"
)

func TestTVReleaseClassification(t *testing.T) {
	tests := []struct {
		name             string
		season, episode  int
		pack, series, ok bool
	}{
		{"Open.Test.S01E02.1080p", 1, 2, false, false, true},
		{"Open Test S02.E03 720p", 2, 3, false, false, true},
		{"Open.Test.3x04.1080p", 3, 4, false, false, true},
		{"Open.Test.S01E02-720p", 1, 2, false, false, true},
		{"Open.Test.S01.Complete.1080p", 1, 0, true, false, true},
		{"Open Test Season 2 Pack", 2, 0, true, false, true},
		{"Open Test Season 2 Episode 3", 2, 3, false, false, true},
		{"Open Test S02 Episode 3", 0, 0, false, false, false},
		{"Open Test Season 1-3 Complete", 0, 0, true, true, true},
		{"Open.Test.S01-S05.Complete", 0, 0, true, true, true},
		{"Open Test Complete Series", 0, 0, true, true, true},
		{"Open.Test.S01E02E03", 0, 0, false, false, false},
		{"Open.Test.S01E02-E03", 0, 0, false, false, false},
		{"Open.Test.S01E02-03", 0, 0, false, false, false},
		{"Open.Test.S01E02.S02E03", 0, 0, false, false, false},
		{"Open.Test.S01E0200", 0, 0, false, false, false},
		{"Open.Test.2026.1080p", 0, 0, false, false, false},
		{"Open.Test.S01.1080p", 0, 0, false, false, false},
		{"Open.Test.S01E00", 0, 0, false, false, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			a, b, p, s, ok := classifyTVRelease(tc.name)
			if a != tc.season || b != tc.episode || p != tc.pack || s != tc.series || ok != tc.ok {
				t.Fatalf("got (%d,%d,%t,%t,%t)", a, b, p, s, ok)
			}
		})
	}
}

func TestTVProviderDiscoveryAndIndependentQueries(t *testing.T) {
	var ezCalls, bayCalls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/tmdb/tv/123/external_ids":
			writeJSON(w, 200, map[string]string{"imdb_id": "tt1234567"})
		case "/eztv":
			ezCalls.Add(1)
			http.Error(w, "fixture unavailable", http.StatusServiceUnavailable)
		case "/apibay":
			bayCalls.Add(1)
			if r.URL.Query().Get("q") != "tt1234567" || r.URL.Query().Get("cat") != "0" {
				t.Errorf("unexpected query: %s", r.URL.RawQuery)
			}
			writeJSON(w, 200, []map[string]string{
				{"name": "Open.Test.S01E02.1080p", "info_hash": testHashA, "imdb": "tt1234567"},
				{"name": "Open.Test.S01.Complete", "info_hash": testHashB, "imdb": "tt1234567"},
				{"name": "Open.Test.S01-S03.Complete", "info_hash": strings.Repeat("c", 40), "imdb": "tt1234567"},
				{"name": "Other.S01E02", "info_hash": strings.Repeat("d", 40), "imdb": "tt9999999"},
				{"name": "Open.Test.S01E02-E03", "info_hash": strings.Repeat("e", 40), "imdb": "tt1234567"},
				{"name": "Open.Test.1080p", "info_hash": strings.Repeat("f", 40), "imdb": "tt1234567"},
				{"name": "Open.Test.S01E03", "info_hash": "invalid", "imdb": "tt1234567"},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.state.TMDBToken = "fixture-only"
	s.catalog.base = upstream.URL + "/tmdb"
	s.sources.apibay = upstream.URL + "/apibay"
	s.sources.eztv = upstream.URL + "/eztv"
	discovery := send(t, s, "GET", "/api/catalog/source-providers?kind=tv", "")
	if discovery.Code != 200 || !strings.Contains(discovery.Body.String(), `"id":"eztv"`) || !strings.Contains(discovery.Body.String(), `"id":"apibay"`) || strings.Contains(discovery.Body.String(), `"id":"yts"`) {
		t.Fatal(discovery.Body.String())
	}
	query := func(provider string) sourceResult {
		t.Helper()
		w := send(t, s, "POST", "/api/catalog/sources?provider="+provider, `{"kind":"tv","tmdbId":123,"season":1,"episode":2}`)
		var result sourceResult
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil {
			t.Fatalf("bad response %d %s", w.Code, w.Body.String())
		}
		return result
	}
	bay := query("apibay")
	if ezCalls.Load() != 0 || bayCalls.Load() != 1 || len(bay.Items) != 3 || bay.Partial || bay.Providers[0].Status != "ok" || bay.Providers[0].Message == "" {
		t.Fatalf("bad API Bay independent result: %+v", bay)
	}
	for _, i := range bay.Items {
		switch i.Hash {
		case testHashA:
			if i.Season != 1 || i.Episode != 2 || i.Pack {
				t.Fatal("wrong episode")
			}
		case testHashB:
			if i.Season != 1 || !i.Pack || i.SeriesPack {
				t.Fatal("wrong season pack")
			}
		default:
			if !i.SeriesPack || !i.Pack || i.Season != 0 {
				t.Fatal("wrong series pack")
			}
		}
	}
	ez := query("eztv")
	if ez.Providers[0].Status != "error" || !ez.Partial || bayCalls.Load() != 1 || ezCalls.Load() < 1 {
		t.Fatalf("EZTV error not isolated: %+v", ez)
	}
	cached := query("apibay")
	if !cached.Cached || bayCalls.Load() != 1 || len(cached.Items) != 3 {
		t.Fatal("independent API Bay cache lost")
	}
	refreshed := query("apibay&refresh=1")
	if refreshed.Cached || bayCalls.Load() != 2 {
		t.Fatal("forced per-source refresh did not query API Bay")
	}
}

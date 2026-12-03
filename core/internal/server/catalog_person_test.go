package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	product "tv.flick.local"
)

func TestPersonCreditsAreChineseDeduplicatedPagedAndCached(t *testing.T) {
	p := tmdbPerson{ID: 10297, Name: "马修·麦康纳", Biography: "人物介绍", Profile: "/portrait.jpg"}
	for i := 1; i <= 30; i++ {
		date := time.Date(2020, time.January, i, 0, 0, 0, 0, time.UTC).Format("2006-01-02")
		p.Credits.Cast = append(p.Credits.Cast, tmdbPersonCredit{tmdbTitle: tmdbTitle{ID: i, Title: "电影" + strconv.Itoa(i), Release: date, Popularity: float64(31 - i)}, MediaType: "movie", Character: "角色"})
	}
	p.Credits.Cast = append(p.Credits.Cast,
		tmdbPersonCredit{tmdbTitle: tmdbTitle{ID: 30, Title: "重复角色"}, MediaType: "movie"},
		tmdbPersonCredit{tmdbTitle: tmdbTitle{ID: 30, Name: "电视剧"}, MediaType: "tv"},
		tmdbPersonCredit{tmdbTitle: tmdbTitle{ID: 31, Title: "成人条目", Adult: true}, MediaType: "movie"},
		tmdbPersonCredit{tmdbTitle: tmdbTitle{ID: 32}, MediaType: "person"},
	)
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/person/10297" || r.URL.Query().Get("language") != "zh" || r.URL.Query().Get("append_to_response") != "combined_credits" {
			t.Error("incorrect person/credits request", r.URL)
		}
		if r.Header.Get("Authorization") != "Bearer private-person-token" {
			t.Error("credential must stay in the core")
		}
		writeJSON(w, 200, p)
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.state.TMDBToken, s.catalog.base = "private-person-token", upstream.URL
	meta := send(t, s, "GET", "/api/catalog/person/10297", "")
	if meta.Code != 200 || strings.Contains(meta.Body.String(), "private-person-token") {
		t.Fatal(meta.Code, meta.Body.String())
	}
	var info struct {
		MovieCount int `json:"movieCount"`
		TVCount    int `json:"tvCount"`
	}
	if err := json.Unmarshal(meta.Body.Bytes(), &info); err != nil || info.MovieCount != 30 || info.TVCount != 1 {
		t.Fatal(err, info)
	}
	for _, test := range []struct {
		kind  string
		page  int
		count int
		first int
		more  bool
	}{{"movie", 1, 24, 30, true}, {"movie", 2, 6, 6, false}, {"tv", 1, 1, 30, false}} {
		w := send(t, s, "GET", "/api/catalog/person/10297/credits?kind="+test.kind+"&page="+strconv.Itoa(test.page), "")
		var list struct {
			Items   []personWork `json:"items"`
			HasMore bool         `json:"hasMore"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &list); w.Code != 200 || err != nil || len(list.Items) != test.count || list.Items[0].TMDBID != test.first || list.HasMore != test.more {
			t.Fatalf("%s page %d: %d %s (%v)", test.kind, test.page, w.Code, w.Body.String(), err)
		}
		if list.Items[0].Kind != test.kind {
			t.Fatal("movie and TV identities mixed")
		}
		if test.kind == "movie" {
			for i, item := range list.Items {
				if item.TMDBID != test.first-i {
					t.Fatalf("date order changed across page %d at item %d: %d", test.page, i, item.TMDBID)
				}
			}
		}
	}
	if calls != 1 {
		t.Fatal("profile and pages should reuse one cached combined-credits response", calls)
	}
}

func TestPersonWorksNewestFirstWithUnknownDatesLast(t *testing.T) {
	for _, kind := range []string{"movie", "tv"} {
		t.Run(kind, func(t *testing.T) {
			person := tmdbPerson{}
			for _, item := range []struct {
				id   int
				date string
			}{
				{9, ""}, {3, "1999-03-31"}, {7, "not-a-date"},
				{5, "2030-01-01"}, {4, "2025-06-01"}, {2, "2025-06-01"}, {8, "2025-02-30"},
			} {
				title := tmdbTitle{ID: item.id, Title: "作品", Name: "作品", Popularity: 1000}
				if kind == "movie" {
					title.Release, title.AirDate = item.date, "2099-01-01"
				} else {
					title.AirDate, title.Release = item.date, "2099-01-01"
				}
				if item.id == 5 {
					title.Popularity = 0
				}
				person.Credits.Cast = append(person.Credits.Cast, tmdbPersonCredit{tmdbTitle: title, MediaType: kind})
			}
			works := personWorks(person, kind)
			want := []int{5, 2, 4, 3, 7, 8, 9}
			if len(works) != len(want) {
				t.Fatalf("unexpected number of works: %d", len(works))
			}
			for i, id := range want {
				if works[i].TMDBID != id {
					t.Fatalf("item %d = %d, want %d", i, works[i].TMDBID, id)
				}
			}
		})
	}
}

func TestInvalidPersonRequestsNeverReachUpstream(t *testing.T) {
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { calls++; w.WriteHeader(500) }))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base, s.state.TMDBToken = upstream.URL, "private"
	for _, path := range []string{"/api/catalog/person/0", "/api/catalog/person/-1", "/api/catalog/person/invalid", "/api/catalog/person/1/unknown", "/api/catalog/person/1/credits?kind=person", "/api/catalog/person/1/credits?page=0", "/api/catalog/person/1/credits?page=501"} {
		w := send(t, s, "GET", path, "")
		if w.Code != 400 && w.Code != 404 {
			t.Error(path, w.Code)
		}
	}
	if w := send(t, s, "POST", "/api/catalog/person/1", "{}"); w.Code != 405 {
		t.Fatal(w.Code)
	}
	if calls != 0 {
		t.Fatal("invalid IDs/categories reached TMDB")
	}
}

func TestPersonFixtureEmptyCategoryAndCastIdentity(t *testing.T) {
	s := New(product.Load(), "fixture", true, "")
	meta := send(t, s, "GET", "/api/catalog/movie/157336", "")
	var film catalogTitle
	if err := json.Unmarshal(meta.Body.Bytes(), &film); err != nil || film.Cast[0].ID != 10297 {
		t.Fatal("cast must retain the TMDB person ID", err)
	}
	empty := send(t, s, "GET", "/api/catalog/person/10297/credits?kind=tv", "")
	if empty.Code != 200 || !strings.Contains(empty.Body.String(), `"items":[]`) || !strings.Contains(empty.Body.String(), `"total":0`) {
		t.Fatal(empty.Code, empty.Body.String())
	}
	if missing := send(t, s, "GET", "/api/catalog/person/999999", ""); missing.Code != 404 {
		t.Fatal(missing.Code)
	}
}

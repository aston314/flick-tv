package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"
	product "tv.flick.local"
)

func TestCatalogUsesNativeTMDBLanguageAndTruePageNumbers(t *testing.T) {
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/movie/popular" || r.URL.Query().Get("language") != "zh" || r.Header.Get("Authorization") != "Bearer private-test-token" {
			t.Errorf("wrong TMDB request path/language/authorization")
		}
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		writeJSON(w, 200, map[string]interface{}{"page": page, "total_pages": 3, "total_results": 60, "results": []interface{}{map[string]interface{}{"id": 100 + page, "title": "片名", "original_title": "Original", "release_date": "2020-01-01", "poster_path": "/poster.jpg", "backdrop_path": "/backdrop.jpg", "vote_average": 8.5}}})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "private-test-token"
	for page := 1; page <= 2; page++ {
		w := send(t, s, "GET", "/api/catalog/movie?page="+strconv.Itoa(page), "")
		var result struct {
			Page    int            `json:"page"`
			HasMore bool           `json:"hasMore"`
			Items   []catalogTitle `json:"items"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Page != page || !result.HasMore || len(result.Items) != 1 || result.Items[0].TMDBID != 100+page || result.Items[0].Year != "2020" {
			t.Fatalf("bad page: %d %s", w.Code, w.Body.String())
		}
		if result.Items[0].Poster != "https://image.tmdb.org/t/p/w342/poster.jpg" || result.Items[0].BackdropThumbnail != "https://image.tmdb.org/t/p/w780/backdrop.jpg" {
			t.Fatalf("poster/backdrop sizes = %q / %q", result.Items[0].Poster, result.Items[0].BackdropThumbnail)
		}
		if strings.Contains(w.Body.String(), "private-test-token") {
			t.Fatal("credential exposed")
		}
	}
	_ = send(t, s, "GET", "/api/catalog/movie?page=2", "")
	if calls != 2 {
		t.Fatalf("metadata cache missed: %d", calls)
	}
}

func TestTVProviderCategoriesBuildOfficialDiscoverQueries(t *testing.T) {
	tests := []struct {
		name           string
		provider       string
		category       string
		network        string
		watchProviders string
		watchRegion    string
		newReleases    bool
		minVotes       string
	}{
		{name: "Netflix popular", provider: "netflix", category: "popular", network: "213"},
		{name: "Netflix new", provider: "netflix", category: "new", network: "213", newReleases: true},
		{name: "HBO popular", provider: "hbo", category: "popular", network: "49"},
		{name: "HBO Max new", provider: "hbo", category: "new", network: "49|3186", newReleases: true, minVotes: "5"},
		{name: "Prime popular", provider: "prime", category: "popular", network: "1024"},
		{name: "Prime new", provider: "prime", category: "new", network: "1024", newReleases: true, minVotes: "5"},
		{name: "Apple TV popular", provider: "apple", category: "popular", watchProviders: "350", watchRegion: "UA"},
		{name: "Apple TV new", provider: "apple", category: "new", watchProviders: "350", watchRegion: "UA", newReleases: true, minVotes: "5"},
		{name: "Paramount originals", provider: "paramount", category: "original", network: "4330"},
		{name: "Disney popular", provider: "disney", category: "popular", network: "2739"},
		{name: "Disney new", provider: "disney", category: "new", network: "2739", newReleases: true, minVotes: "5"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				query := r.URL.Query()
				if r.URL.Path != "/discover/tv" || query.Get("language") != "zh" || query.Get("page") != "2" {
					t.Errorf("wrong TMDB discover request: %s?%s", r.URL.Path, query.Encode())
				}
				if query.Get("with_networks") != test.network ||
					query.Get("with_watch_providers") != test.watchProviders ||
					query.Get("watch_region") != test.watchRegion {
					t.Errorf("provider conditions were not preserved: %s", query.Encode())
				}
				if test.newReleases {
					if query.Get("sort_by") != "first_air_date.desc" ||
						query.Get("first_air_date.lte") != time.Now().Format("2006-01-02") ||
						query.Get("vote_count.gte") != test.minVotes {
						t.Errorf("invalid new-release query: %s", query.Encode())
					}
				} else if query.Get("sort_by") != "popularity.desc" {
					t.Errorf("popular query has wrong sort: %s", query.Encode())
				}
				if query.Get("api_key") != "" || r.Header.Get("Authorization") != "Bearer private-test-token" {
					t.Error("TMDB credential was not kept in the core authorization header")
				}
				writeJSON(w, http.StatusOK, map[string]interface{}{
					"page": 2, "total_pages": 3, "total_results": 45,
					"results": []interface{}{map[string]interface{}{"id": 100 + len(test.name), "name": "剧集", "original_name": "Series"}},
				})
			}))
			defer upstream.Close()

			s := New(product.Load(), "test", false, "")
			s.catalog.base = upstream.URL
			s.state.TMDBToken = "private-test-token"
			path := "/api/catalog/tv?page=2&provider=" + test.provider + "&category=" + test.category
			response := send(t, s, http.MethodGet, path, "")
			if response.Code != http.StatusOK || strings.Contains(response.Body.String(), "private-test-token") {
				t.Fatalf("response = %d %s", response.Code, response.Body.String())
			}
		})
	}
}

func TestTVProviderAndSubcategoryAllowlist(t *testing.T) {
	for _, query := range []string{
		"provider=unknown&category=popular",
		"provider=netflix&category=original",
		"provider=paramount&category=new",
		"provider=apple&category=top_rated",
		"provider=netflix&category=trending",
		"provider=disney&category=original",
	} {
		s := New(product.Load(), "test", false, "")
		s.state.TMDBToken = "private"
		response := send(t, s, http.MethodGet, "/api/catalog/tv?"+query, "")
		if response.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want %d", query, response.Code, http.StatusBadRequest)
		}
	}
	s := New(product.Load(), "test", false, "")
	s.state.TMDBToken = "private"
	if response := send(t, s, http.MethodGet, "/api/catalog/movie?provider=netflix", ""); response.Code != http.StatusBadRequest {
		t.Fatalf("movie provider filter status = %d, want %d", response.Code, http.StatusBadRequest)
	}
	if got := newCatalogService().base; got != "https://api.themoviedb.org/3" {
		t.Fatalf("catalog API host = %q", got)
	}
}

func TestChineseTVPlatformsMapToTMDBNetworksAndCategories(t *testing.T) {
	tests := []struct {
		provider, category, network, genre, language, keyword string
		sort, votes, dateField                                string
	}{
		{"tencent", "today", "2007", "", "", "", "popularity.desc", "", "air_date"},
		{"tencent", "animation", "2007", "16", "zh", "", "popularity.desc", "3", ""},
		{"tencent", "exclusive", "2007", "", "zh", "", "popularity.desc", "10", ""},
		{"tencent", "domestic_drama", "2007", "18", "zh", "", "popularity.desc", "", ""},
		{"tencent", "period", "2007", "", "zh", "6152", "popularity.desc", "", ""},
		{"tencent", "modern_drama", "2007", "18,35", "zh", "", "vote_average.desc", "20", ""},
		{"tencent", "variety", "2007", "10764", "zh", "", "popularity.desc", "", ""},
		{"iqiyi", "today", "1330", "", "", "", "popularity.desc", "", "air_date"},
		{"iqiyi", "exclusive", "1330", "", "zh", "", "popularity.desc", "10", ""},
		{"iqiyi", "mystery", "", "9648,80", "zh", "", "popularity.desc", "", ""},
		{"iqiyi", "romance", "", "10749", "zh", "", "popularity.desc", "", ""},
		{"iqiyi", "youth", "", "", "zh", "9840", "popularity.desc", "", ""},
		{"iqiyi", "variety", "", "10764", "zh", "", "first_air_date.desc", "", "first_air_date"},
		{"youku", "today", "1419", "", "", "", "popularity.desc", "", "air_date"},
		{"youku", "exclusive", "1419", "", "zh", "", "first_air_date.desc", "5", "first_air_date"},
		{"youku", "wuxia", "1419", "10759", "zh", "", "popularity.desc", "", ""},
		{"youku", "period", "1419", "", "zh", "6152,158718", "popularity.desc", "", ""},
		{"youku", "comedy", "1419", "35", "zh", "", "popularity.desc", "", ""},
		{"youku", "documentary", "", "99", "zh", "", "popularity.desc", "10", ""},
		{"mango", "today", "1631", "", "", "", "popularity.desc", "", "air_date"},
		{"mango", "animation", "1631", "16", "zh", "", "popularity.desc", "3", ""},
		{"mango", "exclusive", "1631", "", "zh", "", "popularity.desc", "10", ""},
		{"mango", "variety", "1631", "10764", "zh", "", "popularity.desc", "", ""},
		{"mango", "youth_romance", "", "18,10749", "zh", "", "first_air_date.desc", "", "first_air_date"},
		{"mango", "reality", "", "10764", "zh", "4542", "popularity.desc", "", ""},
		{"mango", "family", "", "10762,10764", "", "", "vote_average.desc", "5", ""},
		{"bilibili", "today", "1605", "", "", "", "popularity.desc", "", "air_date"},
		{"bilibili", "animation", "1605", "16", "zh", "", "popularity.desc", "3", ""},
		{"bilibili", "bilibili_animation", "", "16", "zh|ja", "", "popularity.desc", "", ""},
		{"bilibili", "chinese_animation", "", "16", "zh", "", "first_air_date.desc", "", "first_air_date"},
		{"bilibili", "japanese_animation", "", "16", "ja", "", "popularity.desc", "", ""},
		{"bilibili", "new_anime", "", "16", "", "", "first_air_date.desc", "10", "first_air_date"},
		{"bilibili", "documentary", "", "99", "zh|en", "", "vote_average.desc", "10", ""},
		{"bilibili", "technology", "", "99", "", "12554", "popularity.desc", "", ""},
	}
	for _, test := range tests {
		t.Run(test.provider+"/"+test.category, func(t *testing.T) {
			if !validCatalogCategory("tv", test.provider, test.category) {
				t.Fatalf("category %q was not allowed for %q", test.category, test.provider)
			}
			path, params := providerCatalog(test.provider, test.category, time.Date(2026, 12, 6, 0, 0, 0, 0, time.Local))
			if path != "/discover/tv" || params.Get("with_networks") != test.network || params.Get("with_genres") != test.genre || params.Get("with_original_language") != test.language || params.Get("with_keywords") != test.keyword || params.Get("sort_by") != test.sort || params.Get("vote_count.gte") != test.votes {
				t.Fatalf("unexpected TMDB query: %s?%s", path, params.Encode())
			}
			if test.dateField != "" && params.Get(test.dateField+".lte") == "" {
				t.Fatalf("missing bounded date filter: %s?%s", path, params.Encode())
			}
		})
	}
	for _, test := range []struct{ provider, category string }{
		{"tencent", "new"},
		{"iqiyi", "top_rated"},
		{"youku", "modern_drama"},
		{"mango", "documentary"},
		{"bilibili", "romance"},
	} {
		if validCatalogCategory("tv", test.provider, test.category) {
			t.Errorf("unexpectedly accepted unsupported filter %s/%s", test.provider, test.category)
		}
	}
}

func TestTVHomeSectionsUseTMDBQueriesAndPaginate(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		query := r.URL.Query()
		if r.URL.Path != "/discover/tv" || query.Get("language") != "zh" || query.Get("with_genres") != "16" || query.Get("with_original_language") != "zh" || query.Get("page") != "2" {
			t.Errorf("wrong TV home query: %s?%s", r.URL.Path, query.Encode())
		}
		if query.Get("first_air_date.lte") == "" || query.Get("sort_by") != "first_air_date.desc" {
			t.Errorf("recent anime section was not date bounded: %s", query.Encode())
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{
			"page": 2, "total_pages": 3, "total_results": 60,
			"results": []interface{}{map[string]interface{}{"id": 81001, "name": "国漫剧集", "first_air_date": "2026-01-01"}},
		})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "private-test-token"
	response := send(t, s, http.MethodGet, "/api/catalog/tv?section=zh_anime&page=2", "")
	var result struct {
		Page    int            `json:"page"`
		HasMore bool           `json:"hasMore"`
		Items   []catalogTitle `json:"items"`
	}
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &result) != nil || result.Page != 2 || !result.HasMore || len(result.Items) != 1 || result.Items[0].TMDBID != 81001 {
		t.Fatalf("section page = %d %s", response.Code, response.Body.String())
	}
	invalid := send(t, s, http.MethodGet, "/api/catalog/tv?section=not-a-real-row&page=1", "")
	if invalid.Code != http.StatusBadRequest {
		t.Fatalf("invalid section status = %d, want 400", invalid.Code)
	}
}

func TestTrendingCatalogUsesMovieDayAndTVWeekWithTruePagination(t *testing.T) {
	calls := 0
	key := strings.Repeat("b", 32)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path != "/trending/movie/day" && r.URL.Path != "/trending/tv/week" {
			t.Errorf("wrong trending period: %s", r.URL.Path)
		}
		if r.URL.Query().Get("language") != "zh" || r.URL.Query().Get("api_key") != key {
			t.Error("existing credential/language not preserved")
		}
		page, _ := strconv.Atoi(r.URL.Query().Get("page"))
		writeJSON(w, 200, map[string]interface{}{"page": page, "total_pages": 3, "total_results": 60, "results": []interface{}{map[string]interface{}{"id": 100 + page, "title": "电影", "name": "剧集"}}})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = key
	for _, kind := range []string{"movie", "tv"} {
		for _, page := range []int{1, 2, 2} {
			path := "/api/catalog/" + kind + "?category=trending&page=" + strconv.Itoa(page)
			if kind == "tv" {
				path += "&provider=all"
			}
			w := send(t, s, http.MethodGet, path, "")
			var result struct {
				Page    int            `json:"page"`
				HasMore bool           `json:"hasMore"`
				Items   []catalogTitle `json:"items"`
			}
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Page != page || !result.HasMore || len(result.Items) != 1 || result.Items[0].Kind != kind || result.Items[0].TMDBID != 100+page {
				t.Fatal(w.Code, w.Body.String())
			}
			if strings.Contains(w.Body.String(), key) {
				t.Fatal("credential exposed")
			}
		}
	}
	if calls != 4 {
		t.Fatalf("page/kind cache confusion: %d requests", calls)
	}
}

func TestCatalogSearchAndTVSeasonsKeepSeriesIdentity(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("language") != "zh" {
			t.Error("missing zh")
		}
		switch r.URL.Path {
		case "/search/tv":
			if r.URL.Query().Get("query") != "绝命毒师" || r.URL.Query().Get("page") != "2" {
				t.Error("lost search pagination")
			}
			writeJSON(w, 200, map[string]interface{}{"page": 2, "total_pages": 2, "results": []interface{}{map[string]interface{}{"id": 1396, "name": "绝命毒师", "original_name": "Breaking Bad"}}})
		case "/tv/1396":
			writeJSON(w, 200, map[string]interface{}{"id": 1396, "name": "绝命毒师", "seasons": []interface{}{map[string]interface{}{"id": 3572, "season_number": 1, "episode_count": 7}}, "credits": map[string]interface{}{"cast": []interface{}{map[string]string{"name": "演员"}}}})
		case "/tv/1396/season/1":
			writeJSON(w, 200, map[string]interface{}{"id": 3572, "episodes": []interface{}{map[string]interface{}{"id": 62085, "episode_number": 1, "name": "试播集", "air_date": "2999-01-02", "still_path": "/sample-still.jpg"}}})
		default:
			t.Error("wrong path", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "private"
	for _, path := range []string{"/api/catalog/tv?category=trending&query=" + url.QueryEscape("绝命毒师") + "&page=2", "/api/catalog/tv/1396", "/api/catalog/tv/1396/season/1"} {
		w := send(t, s, "GET", path, "")
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
		if path == "/api/catalog/tv/1396/season/1" && !strings.Contains(w.Body.String(), `"tmdbId":1396`) {
			t.Fatal("season or episode ID replaced series identity")
		}
		if path == "/api/catalog/tv/1396/season/1" && !strings.Contains(w.Body.String(), `"stillUrl":"https://image.tmdb.org/t/p/w300/sample-still.jpg"`) {
			t.Fatalf("episode still image was not normalized: %s", w.Body.String())
		}
	}
}

func TestCatalogAPIKeyStaysInCoreAndInvalidInputsNeverReachTMDB(t *testing.T) {
	calls := 0
	key := strings.Repeat("a", 32)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Query().Get("api_key") != key {
			t.Error("v3 key missing")
		}
		w.WriteHeader(401)
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = key
	for _, path := range []string{"/api/catalog/movie?page=501", "/api/catalog/tv/0", "/api/catalog/movie/1/season/1", "/api/catalog/tv/1/season/-1", "/api/catalog/tv?category=evil"} {
		if w := send(t, s, "GET", path, ""); w.Code < 400 {
			t.Fatal(path, w.Code)
		}
	}
	if calls != 0 {
		t.Fatal("invalid requests sent upstream")
	}
	w := send(t, s, "GET", "/api/catalog/movie", "")
	if w.Code != 401 || strings.Contains(w.Body.String(), key) {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := send(t, s, "GET", "/api/settings", ""); strings.Contains(w.Body.String(), key) {
		t.Fatal("credential leaked in settings")
	}
}

func TestCatalogSourcesPassMovieOrSeriesAndSeasonEpisode(t *testing.T) {
	called := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		called++
		q := r.URL.Query()
		if q.Get("kind") != "tv" || q.Get("tmdbId") != "1396" || q.Get("season") != "1" || q.Get("episode") != "2" {
			t.Error("wrong source identity", q)
		}
		writeJSON(w, 200, map[string]interface{}{"items": []magnetChoice{{Title: "Episode", Magnet: "magnet:?xt=urn:btih:0123456789012345678901234567890123456789"}, {Title: "invalid", Magnet: "https://example.com"}}})
	}))
	defer upstream.Close()
	t.Setenv("FLICK_MAGNET_SEARCH_URL", upstream.URL)
	s := New(product.Load(), "test", false, "")
	w := send(t, s, "POST", "/api/catalog/sources", `{"kind":"tv","tmdbId":1396,"season":1,"episode":2}`)
	var result struct {
		Items []magnetChoice `json:"items"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Items) != 1 || called != 1 {
		t.Fatal(w.Code, w.Body.String())
	}
	for _, body := range []string{`{"kind":"tv","tmdbId":1396,"season":1}`, `{"kind":"movie","tmdbId":11,"season":1,"episode":2}`, `{"kind":"tv","tmdbId":1396,"season":1,"episode":0}`} {
		if w := send(t, s, "POST", "/api/catalog/sources", body); w.Code != 400 {
			t.Fatal(body, w.Code)
		}
	}
	t.Setenv("FLICK_MAGNET_SEARCH_URL", "")
	if w := send(t, s, "POST", "/api/catalog/sources", `{"kind":"movie","tmdbId":11}`); w.Code != 503 {
		t.Fatal(w.Body.String())
	}
}

func TestCatalogMetadataCacheIsBoundedAndDoesNotStoreMedia(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]interface{}{"page": 1, "results": []interface{}{}})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "private"
	for i := 1; i <= 140; i++ {
		w := send(t, s, "GET", "/api/catalog/movie?query="+strconv.Itoa(i), "")
		if w.Code != 200 {
			t.Fatal(w.Body.String())
		}
	}
	if len(s.catalog.cache) > 128 || s.catalog.bytes > 10*1024*1024 {
		t.Fatal("unbounded metadata cache")
	}
}

func TestCatalogFixtureIsDeterministicEvenWithAConfiguredCredential(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	s.state.TMDBToken = "private-fixture-token"
	s.catalog.base = "http://127.0.0.1:1"
	w := send(t, s, "GET", "/api/catalog/movie", "")
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"fixture":true`) || !strings.Contains(w.Body.String(), `"tmdbId":157336`) {
		t.Fatal(w.Code, w.Body.String())
	}
}

func TestCatalogCastPortraitsAreNormalizedAndBounded(t *testing.T) {
	title := tmdbTitle{}
	title.Credits.Cast = []catalogPerson{
		{Name: "演员", Character: "角色", ProfilePath: "/portrait.jpg"},
		{Name: "无头像"},
		{Name: "非法地址", ProfilePath: "//outside.invalid/avatar.jpg?remote=true"},
	}
	got := normalizeTitle(title, "movie")
	if got.Cast[0].ProfileURL != "https://image.tmdb.org/t/p/w185/portrait.jpg" || got.Cast[0].Character != "角色" {
		t.Fatalf("lost portrait or role: %+v", got.Cast[0])
	}
	if got.Cast[1].ProfileURL != "" || got.Cast[2].ProfileURL != "" {
		t.Fatal("missing/invalid portraits must use the UI fallback")
	}
	if title.Credits.Cast[0].ProfileURL != "" {
		t.Fatal("normalization mutated upstream credits")
	}
	for range 20 {
		title.Credits.Cast = append(title.Credits.Cast, catalogPerson{Name: "演员"})
	}
	if len(normalizeTitle(title, "tv").Cast) != 12 {
		t.Fatal("cast row must remain bounded")
	}
}

func TestCatalogNormalizesSmallLandscapeBackdropForLibraryCards(t *testing.T) {
	title := normalizeTitle(tmdbTitle{ID: 42, Title: "电影", Poster: "/poster.jpg", Backdrop: "/backdrop.jpg"}, "movie")
	if title.Poster != "https://image.tmdb.org/t/p/w342/poster.jpg" || title.Backdrop != "https://image.tmdb.org/t/p/w1280/backdrop.jpg" || title.BackdropThumbnail != "https://image.tmdb.org/t/p/w780/backdrop.jpg" || title.BackdropPreview != "https://image.tmdb.org/t/p/w200/backdrop.jpg" {
		t.Fatalf("TMDB image variants = poster %q, backdrop %q, thumbnail %q", title.Poster, title.Backdrop, title.BackdropThumbnail)
	}
}

// Discovery and the public source endpoint must never expose or contact a retired provider.
func TestRetiredTorrentProviderNotDiscoverableOrCallable(t *testing.T) {
	t.Setenv("FLICK_MAGNET_SEARCH_URL", "")
	s := New(product.Load(), "test", false, "")
	for _, tc := range []struct {
		kind string
		want []string
	}{
		{"movie", []string{"yts", "torrentio", "apibay"}},
		{"tv", []string{"eztv", "apibay"}},
	} {
		w := send(t, s, "GET", "/api/catalog/source-providers?kind="+tc.kind, "")
		var response struct {
			Providers []map[string]string `json:"providers"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &response) != nil || len(response.Providers) != len(tc.want) {
			t.Fatalf("wrong %s providers: %d %s", tc.kind, w.Code, w.Body.String())
		}
		for i, id := range tc.want {
			if response.Providers[i]["id"] != id {
				t.Fatal(response.Providers)
			}
		}
		for _, endpoint := range []string{"", "https://example.invalid/unused"} {
			t.Setenv("FLICK_MAGNET_SEARCH_URL", endpoint)
			if supportsTorrentProvider(tc.kind, "knaben", endpoint != "") {
				t.Fatal("retired provider accepted")
			}
			w = send(t, s, "POST", "/api/catalog/sources?provider=knaben&refresh=1", `{"kind":"`+tc.kind+`","tmdbId":1}`)
			if w.Code != 400 {
				t.Fatal(w.Code, w.Body.String())
			}
		}
		t.Setenv("FLICK_MAGNET_SEARCH_URL", "")
	}
}

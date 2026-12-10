package server

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestRegionalProviderRegistryIsSeparateFromExistingWebsites(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	r := send(t, s, "GET", "/api/player/online/providers?group=regional", "")
	for _, id := range []string{"ffzy", "maoyan", "yzzy", "lzi", "rycj"} {
		if !strings.Contains(r.Body.String(), `"id":"`+id+`"`) {
			t.Fatal(r.Body.String())
		}
	}
	if strings.Contains(r.Body.String(), "vidrock") || strings.Contains(r.Body.String(), "proxy") {
		t.Fatal(r.Body.String())
	}
	for _, p := range s.online.regional {
		if !strings.HasPrefix(p.URL, "https://") || strings.Contains(p.URL, "hf.space") {
			t.Fatal(p.URL)
		}
	}
	if r := send(t, s, "POST", "/api/player/online", `{"kind":"movie","tmdbId":129,"provider":"ffzy","vodId":"https://untrusted.invalid"}`); r.Code != 400 {
		t.Fatal(r.Code)
	}
}

func TestRegionalProxyRoutesAllButMaoyanThroughConfiguredCFProxy(t *testing.T) {
	providers := regionalProviderConfig()
	for _, id := range []string{"ffzy", "yzzy", "lzi", "rycj"} {
		if !providers[id].UseProxy {
			t.Fatalf("%s should use the CF proxy", id)
		}
	}
	if providers["maoyan"].UseProxy {
		t.Fatal("佚名 must remain direct")
	}

	s := newOnlineService()
	var requested []string
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		requested = append(requested, r.URL.String())
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"list":[]}`))}, nil
	})
	query := url.Values{"ac": {"search"}, "wd": {"鱿鱼游戏"}}
	for _, id := range []string{"ffzy", "maoyan", "yzzy", "lzi", "rycj"} {
		if _, err := s.regionalGet(context.Background(), providers[id], query); err != nil {
			t.Fatalf("%s request failed: %v", id, err)
		}
	}
	if len(requested) != 5 {
		t.Fatalf("got %d requests", len(requested))
	}
	for i, id := range []string{"ffzy", "maoyan", "yzzy", "lzi", "rycj"} {
		target, err := url.Parse(providers[id].URL)
		if err != nil {
			t.Fatal(err)
		}
		target.RawQuery = query.Encode()
		want := target.String()
		if providers[id].UseProxy {
			want = regionalOnlineProxy + want
		}
		if requested[i] != want {
			t.Fatalf("%s request = %q, want %q", id, requested[i], want)
		}
	}
}

func TestRegionalMatchingRejectsSpinoffsWrongSeasonsAndCommentary(t *testing.T) {
	season, episode := 2, 1
	identity := sourceIdentity{Kind: "tv", Season: &season, Episode: &episode}
	title := catalogTitle{Kind: "tv", Title: "鱿鱼游戏", OriginalTitle: "오징어 게임"}
	rows := []regionalVod{{ID: 1, Name: "鱿鱼游戏：真人挑战赛第二季", Type: "欧美综艺"}, {ID: 2, Name: "鱿鱼游戏第一季", Type: "韩国剧"}, {ID: 3, Name: "鱿鱼游戏 第二季 오징어 게임 시즌 2", Type: "韩国剧"}, {ID: 4, Name: "鱿鱼游戏第二季", Type: "电影解说"}}
	got := regionalCandidates(rows, title, identity)
	if len(got) != 1 || got[0].ID != 3 {
		t.Fatal(got)
	}
	if regionalIndex(regionalSeason, "无季标记") != 0 || regionalNumber("二十三") != 23 || regionalIndex(regionalEpisode, "第01集") != 1 {
		t.Fatal("bad season/episode parsing")
	}
}

func TestRegionalDirectSearchDetailAndSelectedEpisodeKeepOnlyPlayableURLs(t *testing.T) {
	s := newOnlineService()
	s.regional = map[string]regionalOnlineProvider{"test": {Name: "测试", URL: "https://api.example/vod"}}
	var calls []string
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		calls = append(calls, r.URL.String())
		if r.URL.Host == "cdn.example" {
			t.Fatal("Chinese source resolution must not probe media quality or type")
		}
		if r.URL.Host != "api.example" || r.Header.Get("User-Agent") == "" {
			t.Fatal("unexpected proxy/media request", r.URL)
		}
		body := `{"list":[{"vod_id":"42","vod_name":"鱿鱼游戏第二季","type_name":"韩国剧"}]}`
		if r.URL.Query().Get("ac") == "detail" {
			body = `{"list":[{"vod_id":42,"vod_name":"鱿鱼游戏第二季","type_name":"韩国剧","vod_lang":"韩语","vod_play_from":"share$$$m3u8","vod_play_url":"第01集$https://cdn.example/share/42$$$第01集$https://cdn.example/e1.m3u8#第02集$https://cdn.example/e2.m3u8"}]}`
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	season, episode := 2, 2
	result, err := s.resolveRegional(context.Background(), "test", catalogTitle{Kind: "tv", Title: "鱿鱼游戏"}, sourceIdentity{Kind: "tv", Season: &season, Episode: &episode}, "", "")
	if err != nil || len(result.Items) != 1 || result.Items[0].LangCode != "ko" || result.Items[0].Format != "hls" || !strings.HasPrefix(result.Items[0].Source, "/api/player/online/manifest/") {
		t.Fatal(result, err)
	}
	// Only catalog search and detail endpoints are read; the player will load
	// the selected playlist later through the shared 360p filtering endpoint.
	if len(calls) != 2 || strings.Contains(strings.Join(calls, " "), "cdn.example") {
		t.Fatal(calls)
	}
}

func TestRegionalResolveReusesDetailMetadataAndDoesNotProbeQuality(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	s.state.TMDBToken = "cache-token"
	s.online.regional = map[string]regionalOnlineProvider{"test": {Name: "测试", URL: "https://api.example/vod"}}
	tmdbCalls := 0
	s.catalog.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		tmdbCalls++
		if r.URL.Path != "/3/movie/603" || r.URL.Query().Get("append_to_response") != "credits,external_ids" {
			t.Fatalf("TMDB detail request does not match the detail page cache key: %s", r.URL.String())
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"id":603,"title":"测试影片","original_title":"测试影片","release_date":"2000-01-01","original_language":"zh","origin_country":["CN"]}`))}, nil
	})
	s.online.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "api.example" {
			t.Fatalf("regional resolve made a media quality request: %s", r.URL.String())
		}
		body := `{"list":[{"vod_id":42,"vod_name":"测试影片","type_name":"剧情片","vod_year":"2000"}]}`
		if r.URL.Query().Get("ac") == "detail" {
			body = `{"list":[{"vod_id":42,"vod_name":"测试影片","type_name":"剧情片","vod_year":"2000","vod_play_from":"m3u8","vod_play_url":"正片$https://cdn.example/movie.m3u8"}]}`
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	var cached tmdbTitle
	params := url.Values{"append_to_response": {"credits,external_ids"}}
	if _, err := s.catalog.get(context.Background(), "cache-token", "/movie/603", params, &cached); err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/player/online", nil)
	response := httptest.NewRecorder()
	s.resolveRegionalOnline(response, request, "test", sourceIdentity{Kind: "movie", TMDBID: 603}, "", "")
	if response.Code != http.StatusOK || tmdbCalls != 1 || strings.Contains(response.Body.String(), `"quality"`) || !strings.Contains(response.Body.String(), `"source":"/api/player/online/manifest/`) {
		t.Fatalf("regional response code=%d tmdb calls=%d body=%s", response.Code, tmdbCalls, response.Body.String())
	}
}

func TestRegionalAmbiguityReturnsUserChoicesWithoutFetchingArbitraryFirstMatch(t *testing.T) {
	s := newOnlineService()
	s.regional = map[string]regionalOnlineProvider{"test": {Name: "测试", URL: "https://api.example/vod"}}
	calls := 0
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.Query().Get("ac") != "search" {
			t.Fatal("ambiguous title was fetched automatically")
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"list":[{"vod_id":1,"vod_name":"活着","type_name":"剧情片","vod_year":1994},{"vod_id":2,"vod_name":"活着","type_name":"剧情片","vod_year":"2020"}]}`))}, nil
	})
	result, err := s.resolveRegional(context.Background(), "test", catalogTitle{Kind: "movie", Title: "活着"}, sourceIdentity{Kind: "movie"}, "", "")
	if err != nil || len(result.Items) != 2 || result.Items[0].CandidateID != "1" || result.Items[0].Source != "" || calls != 1 {
		t.Fatal(result, err, calls)
	}
}

func TestRegionalMovieYearAndMissingEpisodeCannotSilentlyPlaySomethingElse(t *testing.T) {
	s := newOnlineService()
	s.regional = map[string]regionalOnlineProvider{"test": {Name: "测试", URL: "https://api.example/vod"}}
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"list":[{"vod_id":1,"vod_name":"活着","type_name":"剧情片","vod_year":"2020","vod_play_url":"正片$https://cdn.example/movie.mp4"}]}`))}, nil
	})
	if _, err := s.resolveRegional(context.Background(), "test", catalogTitle{Kind: "movie", Title: "活着", Year: "1994"}, sourceIdentity{Kind: "movie"}, "1", ""); err == nil {
		t.Fatal("wrong remake accepted")
	}
	season, episode := 1, 2
	result := regionalPlayback(regionalVod{From: "m3u8", Play: "第01集$https://cdn.example/one.m3u8"}, onlineSources{}, sourceIdentity{Kind: "tv", Season: &season, Episode: &episode})
	if len(result.Items) != 0 {
		t.Fatal("missing episode fell back to array index", fmt.Sprint(result))
	}
}

func TestRegionalPreferencePersistsAndRejectsUnknownSources(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	dir := t.TempDir()
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	r := send(t, s, "GET", "/api/player/online/providers?group=regional", "")
	if !strings.Contains(r.Body.String(), `"selectedProvider":"ffzy"`) {
		t.Fatal(r.Body.String())
	}
	r = send(t, s, "PUT", "/api/player/online/preference", `{"group":"regional","provider":"yzzy"}`)
	if r.Code != 200 {
		t.Fatal(r.Code, r.Body.String())
	}
	restarted := New(product.Load(), "test", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	r = send(t, restarted, "GET", "/api/player/online/providers?group=regional", "")
	if !strings.Contains(r.Body.String(), `"selectedProvider":"yzzy"`) {
		t.Fatal(r.Body.String())
	}
	if r = send(t, restarted, "PUT", "/api/player/online/preference", `{"group":"regional","provider":"https://other.invalid"}`); r.Code != 400 {
		t.Fatal(r.Code)
	}
	if restarted.state.RegionalOnlineProvider != "yzzy" {
		t.Fatal("invalid update overwrote selection")
	}
	if r = send(t, restarted, "POST", "/api/player/online", `{"kind":"movie","tmdbId":129,"provider":"yzzy","lineId":"../../../"}`); r.Code != 400 {
		t.Fatal(r.Code)
	}
}

func TestRegionalOnlySelectedLineIsReturnedWithoutQualityProbe(t *testing.T) {
	s := newOnlineService()
	s.regional = map[string]regionalOnlineProvider{"test": {Name: "测试", URL: "https://api.example/vod"}}
	var media []string
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		body := `{"list":[{"vod_id":1,"vod_name":"活着","type_name":"剧情片","vod_year":"1994","vod_play_from":"share$$$first$$$second","vod_play_url":"正片$https://cdn.example/share/1$$$正片$https://cdn.example/one.m3u8$$$正片$https://cdn.example/two.m3u8"}]}`
		if r.URL.Host == "cdn.example" {
			media = append(media, r.URL.Path)
			body = "#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080\nvariant.m3u8\n"
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	title := catalogTitle{Kind: "movie", Title: "活着", Year: "1994"}
	result, err := s.resolveRegional(context.Background(), "test", title, sourceIdentity{Kind: "movie"}, "1", "")
	if err != nil || len(result.Items) != 1 || len(result.Lines) != 2 || result.LineID != "1" || result.Items[0].LineName != "first" || len(media) != 0 || !strings.HasPrefix(result.Items[0].Source, "/api/player/online/manifest/") {
		t.Fatal(result, media, err)
	}
	result, err = s.resolveRegional(context.Background(), "test", title, sourceIdentity{Kind: "movie"}, "1", "2")
	if err != nil || result.LineID != "2" || len(result.Items) != 1 || result.Items[0].LineName != "second" || len(media) != 0 {
		t.Fatal(result, media, err)
	}
	if _, err = s.resolveRegional(context.Background(), "test", title, sourceIdentity{Kind: "movie"}, "1", "9"); err == nil {
		t.Fatal("unavailable line silently fell back")
	}
	if len(media) != 0 {
		t.Fatal("regional source resolution must not fetch media for a quality probe")
	}
}

func TestRegionalNewSeasonMatchesLineNameAndStillRequiresAmbiguousVersionChoice(t *testing.T) {
	s := newOnlineService()
	s.regional = map[string]regionalOnlineProvider{"test": {Name: "测试", URL: "https://api.example/vod"}}
	ambiguous, duplicateLines := false, false
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host != "api.example" {
			t.Fatal("unexpected media probe", r.URL.Host)
		}
		body := `{"list":[{"vod_id":9,"vod_name":"示例第二季","type_name":"国产剧","vod_remarks":"全2集","vod_play_from":"备用$$$主线","vod_play_url":"第1集$https://cdn.example/backup.m3u8$$$第1集$https://cdn.example/main.m3u8"}]}`
		if duplicateLines {
			body = strings.Replace(body, "备用$$$主线", "主线$$$主线", 1)
		}
		if ambiguous && r.URL.Query().Get("ac") == "search" {
			body = `{"list":[{"vod_id":9,"vod_name":"示例第二季","type_name":"国产剧","vod_remarks":"全2集"},{"vod_id":10,"vod_name":"示例第二季","type_name":"国产剧","vod_remarks":"全2集"}]}`
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	season, episode := 2, 1
	identity := sourceIdentity{Kind: "tv", Season: &season, Episode: &episode}
	title := catalogTitle{Kind: "tv", Title: "示例"}
	result, err := s.resolveRegional(context.Background(), "test", title, identity, "", "", "主线")
	if err != nil || result.CandidateID != "9" || result.LineID != "1" || len(result.Items) != 1 {
		t.Fatal(result, err)
	}
	if _, err = s.resolveRegional(context.Background(), "test", title, identity, "9", "0", "主线"); err == nil {
		t.Fatal("reordered line ID bypassed name check")
	}
	duplicateLines = true
	fresh := context.WithValue(context.Background(), onlineFreshKey, true)
	if _, err = s.resolveRegional(fresh, "test", title, identity, "9", "", "主线"); err == nil {
		t.Fatal("ambiguous line label was guessed")
	}
	duplicateLines = false
	ambiguous = true
	result, err = s.resolveRegional(fresh, "test", title, identity, "", "", "主线")
	if err != nil || len(result.Candidates) != 2 || len(result.Items) != 2 || result.Items[0].Source != "" || result.Items[1].Source != "" {
		t.Fatal("multiple versions were automatically chosen", result, err)
	}
}

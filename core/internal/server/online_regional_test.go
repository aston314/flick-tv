package server

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestRegionalProvidersAreDirectAndSeparateFromExistingWebsites(t *testing.T) {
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
	s.regional = map[string]regionalOnlineProvider{"test": {"测试", "https://api.example/vod"}}
	var calls []string
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		calls = append(calls, r.URL.String())
		if r.URL.Host == "cdn.example" {
			if r.URL.Path != "/e2.m3u8" {
				t.Fatal("downloaded non-selected media")
			}
			return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080,BANDWIDTH=4000000\nvariant.m3u8\n"))}, nil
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
	result, err := s.resolveRegional(context.Background(), "test", catalogTitle{Kind: "tv", Title: "鱿鱼游戏"}, sourceIdentity{Kind: "tv", Season: &season, Episode: &episode}, "")
	if err != nil || len(result.Items) != 1 || result.Items[0].LangCode != "ko" || !strings.HasPrefix(result.Items[0].Source, "/api/player/online/manifest/") {
		t.Fatal(result, err)
	}
	// Metadata inspection may read only the selected media manifest. It must
	// never read the episode one URL, share page or media segments.
	for _, call := range calls {
		if strings.Contains(call, "e1.m3u8") || strings.Contains(call, "/share/") {
			t.Fatal(calls)
		}
	}
}

func TestRegionalAmbiguityReturnsUserChoicesWithoutFetchingArbitraryFirstMatch(t *testing.T) {
	s := newOnlineService()
	s.regional = map[string]regionalOnlineProvider{"test": {"测试", "https://api.example/vod"}}
	calls := 0
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.Query().Get("ac") != "search" {
			t.Fatal("ambiguous title was fetched automatically")
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"list":[{"vod_id":1,"vod_name":"活着","type_name":"剧情片","vod_year":1994},{"vod_id":2,"vod_name":"活着","type_name":"剧情片","vod_year":"2020"}]}`))}, nil
	})
	result, err := s.resolveRegional(context.Background(), "test", catalogTitle{Kind: "movie", Title: "活着"}, sourceIdentity{Kind: "movie"}, "")
	if err != nil || len(result.Items) != 2 || result.Items[0].CandidateID != "1" || result.Items[0].Source != "" || calls != 1 {
		t.Fatal(result, err, calls)
	}
}

func TestRegionalMovieYearAndMissingEpisodeCannotSilentlyPlaySomethingElse(t *testing.T) {
	s := newOnlineService()
	s.regional = map[string]regionalOnlineProvider{"test": {"测试", "https://api.example/vod"}}
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"list":[{"vod_id":1,"vod_name":"活着","type_name":"剧情片","vod_year":"2020","vod_play_url":"正片$https://cdn.example/movie.mp4"}]}`))}, nil
	})
	if _, err := s.resolveRegional(context.Background(), "test", catalogTitle{Kind: "movie", Title: "活着", Year: "1994"}, sourceIdentity{Kind: "movie"}, "1"); err == nil {
		t.Fatal("wrong remake accepted")
	}
	season, episode := 1, 2
	result := regionalPlayback(regionalVod{From: "m3u8", Play: "第01集$https://cdn.example/one.m3u8"}, onlineSources{}, sourceIdentity{Kind: "tv", Season: &season, Episode: &episode})
	if len(result.Items) != 0 {
		t.Fatal("missing episode fell back to array index", fmt.Sprint(result))
	}
}

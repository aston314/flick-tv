package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"reflect"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestCinejoyMovieAndEpisodeKeepNamedLineAcrossDifferentSDKOrder(t *testing.T) {
	s := newOnlineService()
	var paths []string
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		paths = append(paths, r.URL.Path)
		if r.URL.Host != "sdk.vidsrc.party" {
			t.Fatalf("resolution performed an unexpected media probe: %s", r.URL.Host)
		}
		if r.Header.Get("Accept") != "application/json" {
			t.Fatal("missing JSON negotiation")
		}
		body := `{"ok":true,"streams":[{"url":"https://media.example/light.m3u8","type":"hls","label":"Cinejoy - Light"},{"url":"https://media.example/nebula.m3u8","proxyUrl":"https://proxy.example/ignored","type":"hls","quality":"4K","audio":null,"label":"Cinejoy - Nebula","headers":{"Referer":"https://cinejoy.example/","Origin":"https://cinejoy.example","User-Agent":"Media UA","Accept":"*/*","Cookie":"discard","X-Injected":"discard"}},{"url":"https://media.example/polaris.m3u8","type":"hls","label":"Cinejoy - Polaris"}]}`
		if strings.Contains(r.URL.Path, "/tv/") {
			body = `{"ok":true,"streams":[{"url":"https://media.example/episode.m3u8","type":"hls","label":"Cinejoy - nebula"}]}`
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	})
	movie := sourceIdentity{Kind: "movie", TMDBID: 693134}
	result, err := s.resolveProvider(context.Background(), "cinejoy", movie)
	if err != nil || result.ProviderID != "cinejoy" || result.LineID != "cinejoy-nebula" || len(result.Lines) != 3 || len(result.Items) != 1 {
		t.Fatal(result, err)
	}
	item := result.Items[0]
	if item.Quality != "" || item.MaxHeight != 0 || item.LangCode != "" || item.Language != "" || item.Player != "media3" || item.Format != "hls" || !strings.HasPrefix(item.Source, "/api/player/online/manifest/") {
		t.Fatal("invented metadata or bypassed common HLS routing", item)
	}
	if !reflect.DeepEqual(item.Headers, map[string]string{"Referer": "https://cinejoy.example/", "Origin": "https://cinejoy.example", "User-Agent": "Media UA", "Accept": "*/*"}) {
		t.Fatal(item.Headers)
	}
	season, episode := 2, 1
	tv := sourceIdentity{Kind: "tv", TMDBID: 130853, Season: &season, Episode: &episode}
	next, err := s.resolveProvider(context.Background(), "cinejoy", tv, result.LineID)
	if err != nil || next.LineID != result.LineID || len(next.Items) != 1 {
		t.Fatal("SDK ordering changed the selected line", next, err)
	}
	if _, err := s.resolveProvider(context.Background(), "cinejoy", tv, "cinejoy-light"); err == nil {
		t.Fatal("silently switched an absent explicit line to Nebula")
	}
	if !reflect.DeepEqual(paths, []string{"/api/cinejoy/movie/693134", "/api/cinejoy/tv/130853/2/1"}) {
		t.Fatal(paths)
	}
	other, err := s.resolveProvider(context.Background(), "cinejoy", movie, "cinejoy-polaris")
	if err != nil || other.LineID != "cinejoy-polaris" {
		t.Fatal("manual line choice was ignored", other, err)
	}
}

func TestCinejoyRejectsUnsafeOrAmbiguousStreamsAndFallsBackOnlyInitially(t *testing.T) {
	s := newOnlineService()
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		body := `{"ok":true,"streams":[{"url":"http://127.0.0.1/private","type":"hls","label":"Cinejoy - Nebula"},{"url":"https://media.example/unnamed.m3u8","type":"hls"},{"url":"https://media.example/unsupported","type":"embed","label":"Cinejoy - Nebula"},{"url":"https://media.example/light.m3u8","type":"hls","label":"Cinejoy - Light","headers":{"Referer":"bad\r\nInjected: value"}},{"url":"https://media.example/duplicate-label.m3u8","type":"hls","label":"Cinejoy - LIGHT"},{"url":"https://media.example/light.m3u8","type":"hls","label":"Cinejoy - Polaris"}]}`
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	})
	result, err := s.resolveProvider(context.Background(), "cinejoy", sourceIdentity{Kind: "movie", TMDBID: 603})
	if err != nil || result.LineID != "cinejoy-light" || len(result.Lines) != 1 || len(result.Items) != 1 || len(result.Items[0].Headers) != 0 {
		t.Fatal(result, err)
	}
}

type cinejoyTimeoutBody struct{}

func (cinejoyTimeoutBody) Read([]byte) (int, error) { return 0, context.DeadlineExceeded }
func (cinejoyTimeoutBody) Close() error             { return nil }

func TestCinejoyDistinguishesHeaderAndBodyTimeoutFromCancellation(t *testing.T) {
	for _, stage := range []string{"headers", "body", "cancel"} {
		t.Run(stage, func(t *testing.T) {
			s := newOnlineService()
			calls := 0
			s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
				calls++
				if stage == "cancel" {
					return nil, context.Canceled
				}
				if stage == "headers" {
					return nil, context.DeadlineExceeded
				}
				return &http.Response{StatusCode: 200, Body: cinejoyTimeoutBody{}, Header: make(http.Header)}, nil
			})
			_, err := s.resolveProvider(context.Background(), "cinejoy", sourceIdentity{Kind: "movie", TMDBID: 603})
			expectedCalls := 1
			if stage == "headers" {
				expectedCalls = upstreamMaxAutomaticGetAttempt
			}
			if calls != expectedCalls || err == nil {
				t.Fatal("unexpected bounded retry behavior", calls, err)
			}
			if stage == "cancel" {
				if !errors.Is(err, context.Canceled) || onlineRequestTimedOut(err) {
					t.Fatal(err)
				}
			} else {
				var failure *onlineConnectionFailure
				if err.Error() != "请求超时：Cinejoy，请重试" || !onlineRequestTimedOut(err) || !errors.As(err, &failure) || failure.attempts != expectedCalls {
					t.Fatal(err)
				}
			}
		})
	}
}

func TestCinejoyPreferenceSurvivesRestartAndFixtureUsesSameLineIDs(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "test", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	for _, body := range []string{`{"provider":"cinejoy","group":"online"}`, `{"provider":"yzzy","group":"regional"}`} {
		if res := send(t, s, "PUT", "/api/player/online/preference", body); res.Code != 200 {
			t.Fatal(res.Body.String())
		}
	}
	restarted := New(product.Load(), "test", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ path, selected string }{{"/api/player/online/providers", "cinejoy"}, {"/api/player/online/providers?group=regional", "yzzy"}} {
		res := send(t, restarted, "GET", row.path, "")
		if !strings.Contains(res.Body.String(), `"selectedProvider":"`+row.selected+`"`) {
			t.Fatal(res.Body.String())
		}
	}
	for _, body := range []string{`{"kind":"movie","tmdbId":693134,"provider":"cinejoy"}`, `{"kind":"tv","tmdbId":130853,"season":2,"episode":1,"provider":"cinejoy"}`} {
		res := send(t, restarted, "POST", "/api/player/online", body)
		var result onlineSources
		if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &result) != nil || result.LineID != "cinejoy-nebula" || len(result.Items) != 1 || len(result.Lines) != 3 {
			t.Fatal(res.Body.String())
		}
	}
	for _, body := range []string{`{"provider":"cinejoy","group":"regional"}`, `{"provider":"thugtv","group":"online"}`} {
		if res := send(t, restarted, "PUT", "/api/player/online/preference", body); res.Code != 400 {
			t.Fatal("accepted unsupported source/group", res.Body.String())
		}
	}
	if res := send(t, restarted, "POST", "/api/player/online", `{"kind":"movie","tmdbId":603,"provider":"thugtv"}`); res.Code != 400 {
		t.Fatal("unverified provider was exposed")
	}
}

package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestOnlineProviderRegistryAndFixtureAreExplicit(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	res := send(t, s, "GET", "/api/player/online/providers", "")
	if res.Code != 200 || !strings.Contains(res.Body.String(), `"line":"Nova"`) || !strings.Contains(res.Body.String(), `"id":"hexa"`) {
		t.Fatal(res.Body.String())
	}
	for _, provider := range []string{"vidrock", "hexa", "cinejoy"} {
		res := send(t, s, "POST", "/api/player/online", `{"kind":"movie","tmdbId":603,"provider":"`+provider+`"}`)
		if res.Code != 200 || strings.Contains(res.Body.String(), "Lyra") || !strings.Contains(res.Body.String(), `"providerId":"`+provider+`"`) {
			t.Fatal(res.Body.String())
		}
	}
	if res := send(t, s, "POST", "/api/player/online", `{"kind":"movie","tmdbId":603,"provider":"unapproved"}`); res.Code != 400 {
		t.Fatal("accepted arbitrary provider")
	}
}

func TestVidrockTimeoutIsReportedAsTimeout(t *testing.T) {
	s := newOnlineService()
	s.base = "https://vidrock.example"
	s.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
		return nil, context.DeadlineExceeded
	})
	_, err := s.resolve(context.Background(), sourceIdentity{Kind: "movie", TMDBID: 603})
	if err == nil || !strings.Contains(err.Error(), "超时") {
		t.Fatalf("timeout was not distinguished from a connection failure: %v", err)
	}
}

func TestHexaEpisodeStreamsPreserveHeadersAndDetectMislabeledHLS(t *testing.T) {
	s := newOnlineService()
	s.sdkBase = "https://sdk.example"
	var paths []string
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		paths = append(paths, r.URL.Path)
		body := `{"ok":true,"streams":[{"url":"https://media.example/list.m3u8","type":"mp4","label":"Hexa - alpha","headers":{"Referer":"https://hexa.su/","Origin":"https://hexa.su","X-Injected":"discard"}},{"url":"https://media.example/list.m3u8","type":"hls"},{"url":"https://127.0.0.1/private","type":"hls"}]}`
		if r.URL.Host == "sdk.example" {
			if r.URL.Path != "/api/hexa/tv/1396/2/3" {
				t.Fatal(r.URL.Path)
			}
		} else {
			if r.Header.Get("Referer") != "https://hexa.su/" {
				t.Fatal("lost headers")
			}
			body = "#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,LANGUAGE=\"en\",URI=\"en.m3u8\"\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080,BANDWIDTH=4000000\nvideo.m3u8\n"
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
	})
	season, episode := 2, 3
	result, err := s.resolveProvider(context.Background(), "hexa", sourceIdentity{Kind: "tv", TMDBID: 1396, Season: &season, Episode: &episode})
	if err != nil || len(result.Items) != 1 {
		t.Fatalf("%+v %v", result, err)
	}
	item := result.Items[0]
	if item.Format != "hls" || item.MaxHeight != 0 || item.Quality != "" || item.Name != "alpha" || item.LangCode != "" || item.Headers["X-Injected"] != "" || !strings.HasPrefix(item.Source, "/api/player/online/manifest/") || len(paths) != 1 || paths[0] != "/api/hexa/tv/1396/2/3" {
		t.Fatalf("%+v %v", item, paths)
	}
}

func TestHexaExcludesCharlieAndSelectsAlphaByDefault(t *testing.T) {
	s := newOnlineService()
	s.sdkBase = "https://sdk.example"
	var requested []string
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		requested = append(requested, r.URL.Host+r.URL.Path)
		body := `{"ok":true,"streams":[{"url":"https://media.example/alpha.m3u8","type":"hls","label":"Hexa - alpha"},{"url":"https://media.example/charlie.m3u8","type":"hls","label":"Hexa - Charlie"},{"url":"https://media.example/delta.m3u8","type":"hls","label":"Hexa - delta"}]}`
		if r.URL.Host == "media.example" {
			body = "#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1280x720\nvideo.m3u8\n"
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	identity := sourceIdentity{Kind: "movie", TMDBID: 603}
	result, err := s.resolveProvider(context.Background(), "hexa", identity)
	if err != nil || len(result.Items) != 1 || result.Items[0].Name != "alpha" || len(result.Lines) != 2 || result.Lines[0].Name != "alpha" || result.Lines[0].ID != "hexa-0" || result.Lines[1].Name != "delta" || result.Lines[1].ID != "hexa-2" {
		t.Fatalf("default line: %+v err=%v", result, err)
	}
	if len(requested) != 1 || requested[0] != "sdk.example/api/hexa/movie/603" {
		t.Fatalf("resolution did extra manifest requests: %v", requested)
	}
	if _, err = s.resolveProvider(context.Background(), "hexa", identity, "hexa-1"); err == nil {
		t.Fatal("the blocked Charlie line remained selectable")
	}
	delta, err := s.resolveProvider(context.Background(), "hexa", identity, result.Lines[1].ID)
	if err != nil || len(delta.Items) != 1 || delta.Items[0].Name != "delta" {
		t.Fatalf("explicit delta selection: %+v err=%v", delta, err)
	}
	if len(requested) != 3 || requested[1] != "sdk.example/api/hexa/movie/603" || requested[2] != "sdk.example/api/hexa/movie/603" {
		t.Fatalf("line selection waited on a manifest probe: %v", requested)
	}
}

func TestOnlineManifestRemoves360OnlyWhenHigherVariantExists(t *testing.T) {
	low := "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\n360/list.m3u8\n"
	high := "#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,AUDIO=\"audio\"\n1080/list.m3u8\n"
	for _, tt := range []struct {
		name, variants string
		keep           bool
	}{
		{"multiple", low + high, false}, {"360 only", low, true}, {"two 360 bitrates", low + low, true},
		{"unknown resolution", low + "#EXT-X-STREAM-INF:BANDWIDTH=900000\nunknown.m3u8\n", true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			body := "#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"audio\",URI=\"/audio/en.m3u8\",LANGUAGE=\"en\"\n" + tt.variants
			out, err := prepareOnlineManifest([]byte(body), "https://media.example/master/list.m3u8?token=test")
			if err != nil || strings.Contains(string(out), "640x360") != tt.keep || !strings.Contains(string(out), `URI="https://media.example/audio/en.m3u8"`) {
				t.Fatalf("%s %v", out, err)
			}
			if strings.Contains(tt.variants, "1920x1080") && !strings.Contains(string(out), "https://media.example/master/1080/list.m3u8") {
				t.Fatal("lost higher variant")
			}
		})
	}
	// Cinemascope 360p often encodes to 640x266, with no padded black bars.
	out, err := prepareOnlineManifest([]byte("#EXTM3U\n"+strings.ReplaceAll(low, "640x360", "640x266")+high), "https://media.example/master")
	if err != nil || strings.Contains(string(out), "640x266") {
		t.Fatalf("%s %v", out, err)
	}
}

func TestOnlineManifestKeepsKeysAndMediaDirectAndBoundsLeases(t *testing.T) {
	out, err := prepareOnlineManifest([]byte("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXTINF:6,\nvideo.ts\n"), "https://media.example/dir/list.m3u8")
	if err != nil || !strings.Contains(string(out), `URI="https://media.example/dir/key.bin"`) || !strings.Contains(string(out), "https://media.example/dir/video.ts") {
		t.Fatalf("%s %v", out, err)
	}
	s := New(product.Load(), "test", false, "")
	calls := 0
	s.online.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		calls++
		if r.URL.String() != "https://media.example/master" || r.Header.Get("Referer") != "https://vidrock.to/" {
			t.Fatal("unexpected network request")
		}
		return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=640x360\n360.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=1280x720\n720.m3u8\n")), Header: make(http.Header)}, nil
	})
	item := onlinePlayback{Source: "https://media.example/master", Headers: map[string]string{"Referer": "https://vidrock.to/"}}
	for i := 0; i < 80; i++ {
		s.online.manifests.register(item)
	}
	if len(s.online.manifests.entries) != 64 {
		t.Fatal("unbounded manifest leases")
	}
	route := s.online.manifests.register(item)
	res := send(t, s, "GET", route, "")
	if res.Code != 200 || strings.Contains(res.Body.String(), "360.m3u8") || !strings.Contains(res.Body.String(), "https://media.example/720.m3u8") || calls != 1 {
		t.Fatal(res.Body.String())
	}
	if send(t, s, "GET", "/api/player/online/manifest/missing", "").Code != 404 {
		t.Fatal("unknown lease accepted")
	}
}

func TestEveryWebsiteFilters360ThroughPlaybackEndpoint(t *testing.T) {
	for _, provider := range []string{"vidrock", "hexa", "cinejoy"} {
		for _, higher := range []bool{false, true} {
			scenario := "360-only"
			if higher {
				scenario = "360-and-720"
			}
			t.Run(provider+"/"+scenario, func(t *testing.T) {
				s := New(product.Load(), "test", false, "")
				manifest := "#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360\n360.m3u8\n"
				if higher {
					manifest += "#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720\n720.m3u8\n"
				}
				s.online.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
					body := ""
					switch r.URL.Host {
					case "vidrock.to":
						body = `{"Nova":{"url":"` + encodedOnlineURL("https://media.example/master") + `","type":"hls"}}`
					case "sdk.vidsrc.party":
						// Exercise both a declared HLS and the SDK's mislabeled MP4.
						body = `{"ok":true,"streams":[{"url":"https://media.example/master","type":"hls","label":"Hexa - alpha","headers":{"Referer":"https://hexa.su/"}},{"url":"https://media.example/alternate","type":"mp4","label":"Hexa - delta","headers":{"Referer":"https://hexa.su/"}}]}`
						if provider == "cinejoy" {
							body = `{"ok":true,"streams":[{"url":"https://media.example/master","type":"hls","label":"Cinejoy - Nebula","headers":{"Referer":"https://cinejoy.example/"}}]}`
						}
					case "media.example":
						if r.URL.Path != "/master" && r.URL.Path != "/alternate" {
							t.Errorf("unexpected media download: %s", r.URL.Path)
						}
						origin := "https://vidrock.to/"
						if provider == "hexa" {
							origin = "https://hexa.su/"
						} else if provider == "cinejoy" {
							origin = "https://cinejoy.example/"
						}
						if r.Header.Get("Referer") != origin {
							t.Error("lost per-website media headers")
						}
						body = manifest
					default:
						t.Errorf("unexpected host: %s", r.URL.Host)
					}
					return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
				})
				response := send(t, s, "POST", "/api/player/online", `{"kind":"movie","tmdbId":603,"provider":"`+provider+`"}`)
				var result onlineSources
				if response.Code != 200 || json.Unmarshal(response.Body.Bytes(), &result) != nil || len(result.Items) == 0 {
					t.Fatalf("invalid source response: %s", response.Body.String())
				}
				for _, item := range result.Items {
					if item.Format != "hls" || !strings.HasPrefix(item.Source, "/api/player/online/manifest/") {
						t.Fatalf("source bypassed common manifest policy: %+v", item)
					}
					playback := send(t, s, "GET", item.Source, "")
					body := playback.Body.String()
					if playback.Code != 200 || strings.Contains(body, "360.m3u8") == higher || strings.Contains(body, "720.m3u8") != higher {
						t.Fatalf("wrong playback ladder: %s", body)
					}
				}
			})
		}
	}
}

func TestOriginalProvidersUseOneSelectedLineAndIndependentSavedSource(t *testing.T) {
	server := New(product.Load(), "test", true, "")
	if err := server.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	if res := send(t, server, "PUT", "/api/player/online/preference", `{"provider":"hexa","group":"online"}`); res.Code != 200 {
		t.Fatal(res.Body.String())
	}
	if res := send(t, server, "PUT", "/api/player/online/preference", `{"provider":"yzzy","group":"regional"}`); res.Code != 200 {
		t.Fatal(res.Body.String())
	}
	for _, item := range []struct{ path, selected string }{{"/api/player/online/providers", "hexa"}, {"/api/player/online/providers?group=regional", "yzzy"}} {
		if res := send(t, server, "GET", item.path, ""); !strings.Contains(res.Body.String(), `"selectedProvider":"`+item.selected+`"`) {
			t.Fatal(res.Body.String())
		}
	}
	if res := send(t, server, "PUT", "/api/player/online/preference", `{"provider":"hexa","group":"regional"}`); res.Code != 400 {
		t.Fatal("cross-group preference accepted")
	}
	s := newOnlineService()
	var manifests []string
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		body := `{"ok":true,"streams":[{"url":"https://media.example/first.m3u8","type":"hls","label":"Hexa - alpha"},{"url":"https://media.example/second.m3u8","type":"hls","label":"Hexa - delta"}]}`
		if r.URL.Host == "media.example" {
			manifests = append(manifests, r.URL.Path)
			body = "#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1280x720\nv.m3u8\n"
		}
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(body))}, nil
	})
	result, err := s.resolveProvider(context.Background(), "hexa", sourceIdentity{Kind: "movie", TMDBID: 603})
	if err != nil || len(result.Items) != 1 || len(result.Lines) != 2 || result.Items[0].Name != "alpha" || len(manifests) != 0 {
		t.Fatal(result, manifests, err)
	}
	result, err = s.resolveProvider(context.Background(), "hexa", sourceIdentity{Kind: "movie", TMDBID: 603}, result.Lines[1].ID)
	if err != nil || len(result.Items) != 1 || result.Items[0].Name != "delta" || len(manifests) != 0 {
		t.Fatal(result, manifests, err)
	}
	if _, err = s.resolveProvider(context.Background(), "hexa", sourceIdentity{Kind: "movie", TMDBID: 603}, "missing"); err == nil {
		t.Fatal("unknown line fell back")
	}
	if len(manifests) != 0 {
		t.Fatal("resolution blocked on media manifest inspection")
	}
}

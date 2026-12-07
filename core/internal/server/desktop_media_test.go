package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"

	product "tv.flick.local"
)

type desktopRoundTripper func(*http.Request) (*http.Response, error)

func (f desktopRoundTripper) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestDesktopMediaRegistrationUsesOnlyKnownLocalRoutes(t *testing.T) {
	s := New(product.Load(), "desktop-test", false, "http://127.0.0.1:8123")
	s.ConfigureDesktopMediaOrigin("http://127.0.0.1:8124")
	for _, tc := range []struct {
		source string
		want   int
	}{
		{"/ui/assets/fixture.mp4", http.StatusOK},
		{"http://127.0.0.1:9999/admin", http.StatusBadRequest},
		{"http://[::ffff:127.0.0.1]/admin", http.StatusBadRequest},
		{"http://192.168.0.1/admin", http.StatusBadRequest},
		{"file:///etc/passwd", http.StatusBadRequest},
		{"http://user:pass@example.com/video.mp4", http.StatusBadRequest},
	} {
		req := httptest.NewRequest(http.MethodPost, "/api/player/desktop-media", strings.NewReader(`{"source":"`+tc.source+`"}`))
		res := httptest.NewRecorder()
		s.ServeHTTP(res, req)
		if res.Code != tc.want {
			t.Errorf("source %q: got HTTP %d, want %d (%s)", tc.source, res.Code, tc.want, res.Body.String())
			continue
		}
		if tc.want == http.StatusOK && (!strings.Contains(res.Body.String(), "/desktop/media/") || !strings.Contains(res.Body.String(), "\"lease\"")) {
			t.Errorf("missing scoped media lease: %s", res.Body.String())
		}
	}
}

func TestDesktopMediaAcceptsHLSPreflightFromWebViewOrigin(t *testing.T) {
	s := New(product.Load(), "desktop-cors", false, "")
	s.ConfigureDesktopMediaOrigin("http://127.0.0.1:8124")
	request := httptest.NewRequest(http.MethodOptions, "/desktop/media/lease/0", nil)
	request.Header.Set("Origin", "wails://wails.localhost")
	request.Header.Set("Access-Control-Request-Method", "GET")
	request.Header.Set("Access-Control-Request-Headers", "range")
	recorder := httptest.NewRecorder()
	s.ServeHTTP(recorder, request)
	if recorder.Code != http.StatusNoContent || recorder.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("desktop media preflight = %d, %#v", recorder.Code, recorder.Header())
	}
}

func TestDesktopMediaProxyPreservesHeadersAndRange(t *testing.T) {
	s := New(product.Load(), "desktop-range", false, "")
	server := httptest.NewServer(s)
	defer server.Close()
	s.ConfigureDesktopMediaOrigin(server.URL)
	var mu sync.Mutex
	var observed *http.Request
	s.desktopMedia.client = &http.Client{Transport: desktopRoundTripper(func(r *http.Request) (*http.Response, error) {
		mu.Lock()
		observed = r.Clone(r.Context())
		mu.Unlock()
		return &http.Response{StatusCode: 206, Header: http.Header{"Content-Type": []string{"video/mp4"}, "Content-Length": []string{"4"}, "Content-Range": []string{"bytes 4-7/16"}, "Accept-Ranges": []string{"bytes"}}, Body: io.NopCloser(strings.NewReader("DATA")), Request: r}, nil
	})}
	request, err := http.NewRequest(http.MethodPost, server.URL+"/api/player/desktop-media", strings.NewReader(`{"source":"https://cdn.example/video.mp4","headers":{"Referer":"https://cdn.example/","User-Agent":"Flick test"}}`))
	if err != nil {
		t.Fatal(err)
	}
	registered, err := http.DefaultClient.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer registered.Body.Close()
	var lease map[string]string
	if err := json.NewDecoder(registered.Body).Decode(&lease); err != nil {
		t.Fatal(err)
	}
	mediaURL, err := url.Parse(lease["source"])
	if err != nil {
		t.Fatal(err)
	}
	media, err := http.NewRequest(http.MethodGet, server.URL+mediaURL.RequestURI(), nil)
	if err != nil {
		t.Fatal(err)
	}
	media.Header.Set("Range", "bytes=4-7")
	response, err := http.DefaultClient.Do(media)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	body, _ := io.ReadAll(response.Body)
	if response.StatusCode != 206 || string(body) != "DATA" || response.Header.Get("Content-Range") != "bytes 4-7/16" {
		t.Fatalf("desktop Range response = %d, %q, %#v", response.StatusCode, body, response.Header)
	}
	mu.Lock()
	seen := observed
	mu.Unlock()
	if seen == nil || seen.Header.Get("Range") != "bytes=4-7" || seen.Header.Get("Referer") != "https://cdn.example/" || seen.Header.Get("User-Agent") != "Flick test" {
		t.Fatalf("upstream did not receive playback headers: %#v", seen)
	}
}

func TestDesktopMediaRewritesHLSReferencesIntoScopedLease(t *testing.T) {
	d := newDesktopMedia("http://127.0.0.1:8124", "http://127.0.0.1:8123")
	base, _ := url.Parse("https://cdn.example/video/master.m3u8")
	lease := &desktopLease{resources: map[string]string{"0": base.String()}, reverse: map[string]string{base.String(): "0"}}
	got, err := d.rewrite(strings.Repeat("a", 48), lease, base, []byte("#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\nchunk/001.ts\n"))
	if err != nil {
		t.Fatal(err)
	}
	text := string(got)
	for _, part := range []string{"/desktop/media/" + strings.Repeat("a", 48) + "/1", "/desktop/media/" + strings.Repeat("a", 48) + "/2"} {
		if !strings.Contains(text, part) {
			t.Errorf("rewritten manifest omitted %s: %s", part, text)
		}
	}
	if len(lease.resources) != 3 {
		t.Fatalf("expected root, key and segment resources, got %d", len(lease.resources))
	}
}

func TestOnlineManifestLeaseExposesOriginalMediaOnlyToDesktopAdapter(t *testing.T) {
	online := newOnlineService()
	source := online.manifests.register(onlinePlayback{Source: "https://cdn.example/master.m3u8", Headers: map[string]string{"Referer": "https://cdn.example/"}})
	resolved, headers, ok := online.desktopMediaSource(source)
	if !ok || resolved != "https://cdn.example/master.m3u8" || headers["Referer"] != "https://cdn.example/" {
		t.Fatalf("desktop source lease did not preserve source headers: %q %#v %v", resolved, headers, ok)
	}
	if _, _, ok = online.desktopMediaSource("/api/player/online/manifest/unknown"); ok {
		t.Fatal("unknown manifest lease was accepted")
	}
}

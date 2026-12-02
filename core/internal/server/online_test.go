package server

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"

	product "tv.flick.local"
)

func encodedOnlineURL(raw string) string {
	key, _ := hex.DecodeString(vidrockURLKey)
	block, _ := aes.NewCipher(key)
	gcm, _ := cipher.NewGCM(block)
	nonce := []byte("123456789012")
	data := append([]byte(nil), nonce...)
	return base64.RawURLEncoding.EncodeToString(gcm.Seal(data, nonce, []byte(raw), nil))
}

// Fixed ciphertext produced with the public player's WebCrypto AES-GCM layout.
func TestVidrockPublicClientURLVector(t *testing.T) {
	raw, err := decodeVidrockURL("AAECAwQFBgcICQoLZlb5GYyT_PoG0LxTHOO-jA_owYBxONlSJnk6bHzBIhlVlbt7TNgfKNCaR4n3HynV9OY1")
	if err != nil || raw != "https://media.example/playlist.m3u8" {
		t.Fatalf("client format mismatch: %q %v", raw, err)
	}
}

func TestVidrockPreservesEpisodeIdentityOrderLanguagesAndHeaders(t *testing.T) {
	var base string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.RequestURI() != "/api/tv/171802/1/2" || r.Header.Get("Referer") != base+"/tv/171802/1/2" || r.Header.Get("User-Agent") != onlineUserAgent || r.Header.Get("Cache-Control") != "no-cache" {
			t.Errorf("wrong Vidrock request: %s", r.URL.RequestURI())
		}
		writeJSON(w, 200, map[string]vidrockSource{
			"Nova":       {URL: encodedOnlineURL("https://media.example/english.m3u8"), Language: "English", Type: "hls"},
			"Atlas":      {URL: encodedOnlineURL("https://other.example/english.m3u8"), Language: "English", Type: "hls"},
			"Lyra":       {URL: encodedOnlineURL("https://media.example/hindi.m3u8"), Language: "Hindi", Type: "hls"},
			"Astra":      {},
			"New source": {URL: encodedOnlineURL("https://media.example/file.mp4"), Type: "mp4"},
		})
	}))
	defer upstream.Close()
	base = upstream.URL
	s := New(product.Load(), "test", false, "")
	s.online.base = base
	originalTransport := s.online.client.Transport
	s.online.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host == "media.example" {
			return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader("#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nsegment.ts\n")), Header: make(http.Header)}, nil
		}
		return originalTransport.RoundTrip(r)
	})
	response := send(t, s, "POST", "/api/player/online", `{"kind":"tv","tmdbId":171802,"season":1,"episode":2}`)
	var result onlineSources
	if response.Code != 200 || json.Unmarshal(response.Body.Bytes(), &result) != nil {
		t.Fatalf("unexpected response: %d %s", response.Code, response.Body.String())
	}
	var names []string
	for _, item := range result.Items {
		names = append(names, item.Name)
		if item.Headers["Referer"] != base+"/" || item.Headers["Origin"] != base || item.Player != "media3" {
			t.Fatal("incomplete player headers")
		}
	}
	if result.Provider != "Vidrock" || !reflect.DeepEqual(names, []string{"Nova", "Lyra", "New source"}) || result.Items[1].Language != "Hindi" || result.Items[0].Source != "https://media.example/english.m3u8" {
		t.Fatalf("wrong source listing: %+v", result)
	}
}

func TestOnlineRejectsInvalidIdentityAndUnsafeOrEmptyMedia(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	for _, body := range []string{`{"kind":"tv","tmdbId":1}`, `{"kind":"tv","tmdbId":1,"season":1,"episode":0}`, `{"kind":"movie","tmdbId":1,"season":1}`, `{"kind":"movie","tmdbId":0}`} {
		if response := send(t, s, "POST", "/api/player/online", body); response.Code != 400 {
			t.Fatalf("accepted bad identity: %s", body)
		}
	}
	for _, raw := range []string{"", "http://media.example/file.m3u8", "https://127.0.0.1/stream", "https://192.168.1.1/stream", "https://localhost/stream", "https://user:pass@media.example/stream", "file:///tmp/media", "javascript:alert(1)"} {
		if _, err := decodeVidrockURL(encodedOnlineURL(raw)); err == nil {
			t.Fatalf("accepted invalid URL %q", raw)
		}
	}
	for _, value := range []string{"not base64!", "AAAA", strings.Repeat("a", 17000), encodedOnlineURL("https://media.example/stream")[:30] + "AAAA"} {
		if _, err := decodeVidrockURL(value); err == nil {
			t.Fatal("accepted corrupt ciphertext")
		}
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/movie/603" {
			t.Error("wrong movie path")
		}
		writeJSON(w, 200, map[string]vidrockSource{"Nova": {}, "Lyra": {}})
	}))
	defer upstream.Close()
	s.online.base = upstream.URL
	if response := send(t, s, "POST", "/api/player/online", `{"kind":"movie","tmdbId":603}`); response.Code != 502 {
		t.Fatal("empty sources were treated as playback")
	}
}

func TestOnlineCancellationAndErrorsDoNotLeakProviderBody(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(403)
		_, _ = w.Write([]byte("sensitive-provider-token"))
	}))
	defer upstream.Close()
	service := newOnlineService()
	service.base = upstream.URL
	if _, err := service.resolve(context.Background(), sourceIdentity{Kind: "movie", TMDBID: 603}); err == nil || strings.Contains(err.Error(), "sensitive") {
		t.Fatal("provider body escaped")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := service.resolve(ctx, sourceIdentity{Kind: "movie", TMDBID: 1}); err == nil {
		t.Fatal("cancelled resolve succeeded")
	}
}

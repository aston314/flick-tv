package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	product "tv.flick.local"
)

func TestMovieSourceProvidersDiscoveryAndValidation(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	result := send(t, s, "GET", "/api/catalog/source-providers", "")
	if result.Code != 200 || !strings.Contains(result.Body.String(), `"id":"torrentio"`) {
		t.Fatal(result.Code, result.Body.String())
	}
	for _, path := range []string{"?provider=unknown", "?provider=https://private.invalid"} {
		if w := send(t, s, "POST", "/api/catalog/sources"+path, `{"kind":"movie","tmdbId":1}`); w.Code != 400 {
			t.Fatal(w.Code)
		}
	}
	t.Setenv("FLICK_MAGNET_SEARCH_URL", "https://configured.invalid")
	result = send(t, s, "GET", "/api/catalog/source-providers", "")
	if strings.Contains(result.Body.String(), "torrentio") || !strings.Contains(result.Body.String(), `"id":"custom"`) {
		t.Fatal(result.Body.String())
	}
	if w := send(t, s, "POST", "/api/catalog/sources?provider=yts", `{"kind":"movie","tmdbId":1}`); w.Code != 400 {
		t.Fatal(w.Code)
	}
}

func TestMovieProviderRequestsReturnIndependentlyAndRetryOnlyFailedProvider(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	var yts, torrentio atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/external_ids"):
			writeJSON(w, 200, map[string]string{"imdb_id": "tt0816692"})
		case r.URL.Path == "/yts":
			yts.Add(1)
			fmt.Fprintf(w, `{"data":{"movie":{"title":"Film","imdb_code":"tt0816692","torrents":[{"hash":"%s","quality":"1080p"}]}}}`, testHashA)
		default:
			if torrentio.Add(1) == 1 {
				close(entered)
				<-release
				w.WriteHeader(503)
				return
			}
			fmt.Fprintf(w, `{"streams":[{"infoHash":"%s","title":"Film.2160p"}]}`, testHashB)
		}
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.state.TMDBToken = "private"
	s.catalog.base = upstream.URL
	s.sources.yts = upstream.URL + "/yts"
	s.sources.torrentio = upstream.URL
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		done <- send(t, s, "POST", "/api/catalog/sources?provider=torrentio", `{"kind":"movie","tmdbId":157336}`)
	}()
	<-entered
	ytsDone := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		ytsDone <- send(t, s, "POST", "/api/catalog/sources?provider=yts", `{"kind":"movie","tmdbId":157336}`)
	}()
	select {
	case r := <-ytsDone:
		if r.Code != 200 || !strings.Contains(r.Body.String(), testHashA) {
			t.Error(r.Code, r.Body.String())
		}
	case <-time.After(2 * time.Second):
		t.Error("YTS waited for Torrentio")
	}
	close(release)
	var failed sourceResult
	json.Unmarshal((<-done).Body.Bytes(), &failed)
	if !failed.Partial || failed.Providers[0].Code != "http" {
		t.Fatal(failed)
	}
	retry := send(t, s, "POST", "/api/catalog/sources?provider=torrentio", `{"kind":"movie","tmdbId":157336}`)
	if retry.Code != 200 || !strings.Contains(retry.Body.String(), testHashB) || yts.Load() != 1 || torrentio.Load() != 2 {
		t.Fatal(retry.Body.String(), yts.Load(), torrentio.Load())
	}
	send(t, s, "POST", "/api/catalog/sources?provider=yts", `{"kind":"movie","tmdbId":157336}`)
	if yts.Load() != 1 {
		t.Fatal("successful provider fetched again")
	}
}

func TestMovieProviderFailuresAreClassifiedAndNotCached(t *testing.T) {
	for _, cause := range []error{context.DeadlineExceeded, context.Canceled, errors.New("connection failed at https://private.invalid")} {
		s := newSourceService()
		var calls atomic.Int32
		s.client.Transport = subtitleTransport(func(r *http.Request) (*http.Response, error) { calls.Add(1); return nil, cause })
		for i := 0; i < 2; i++ {
			r := s.movieProvider(context.Background(), "torrentio", "tt0816692")
			expected := "connection"
			if errors.Is(cause, context.DeadlineExceeded) {
				expected = "timeout"
			}
			if errors.Is(cause, context.Canceled) {
				expected = "cancelled"
			}
			if !r.Partial || r.Providers[0].Code != expected || strings.Contains(r.Providers[0].Message, "private") || len(s.cache) != 0 {
				t.Fatal(r)
			}
		}
		if calls.Load() != 2 {
			t.Fatal(calls.Load())
		}
	}
}

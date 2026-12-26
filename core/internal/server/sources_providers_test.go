package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	product "tv.flick.local"
)

func TestMovieSourceProvidersDiscoveryAndValidation(t *testing.T) {
	s := New(product.Load(), "test", true, "")
	result := send(t, s, "GET", "/api/catalog/source-providers", "")
	if result.Code != 200 || !strings.Contains(result.Body.String(), `"id":"torrentio"`) || !strings.Contains(result.Body.String(), `"id":"apibay"`) {
		t.Fatal(result.Code, result.Body.String())
	}
	for _, path := range []string{"?provider=unknown", "?provider=https://private.invalid"} {
		if w := send(t, s, "POST", "/api/catalog/sources"+path, `{"kind":"movie","tmdbId":1}`); w.Code != 400 {
			t.Fatal(w.Code)
		}
	}
	t.Setenv("FLICK_MAGNET_SEARCH_URL", "https://configured.invalid")
	result = send(t, s, "GET", "/api/catalog/source-providers", "")
	if strings.Contains(result.Body.String(), "torrentio") || strings.Contains(result.Body.String(), "apibay") || !strings.Contains(result.Body.String(), `"id":"custom"`) {
		t.Fatal(result.Body.String())
	}
	if w := send(t, s, "POST", "/api/catalog/sources?provider=yts", `{"kind":"movie","tmdbId":1}`); w.Code != 400 {
		t.Fatal(w.Code)
	}
	if w := send(t, s, "POST", "/api/catalog/sources?provider=apibay", `{"kind":"movie","tmdbId":1}`); w.Code != 400 {
		t.Fatal(w.Code)
	}
}

func TestAPIBayUsesIMDbQueryAndRejectsMismatchedOrInvalidRows(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/q.php" || r.URL.Query().Get("q") != "tt22084616" {
			t.Errorf("unexpected APIBay request: %s", r.URL.String())
		}
		writeJSON(w, 200, []map[string]string{
			{"name": "Spider-Man Brand New Day 2026 2160p WEB-DL HEVC&nbsp;", "info_hash": testHashA, "seeders": "312", "leechers": "152", "size": "27163172969", "added": "1791211123", "imdb": "tt22084616", "category": "211"},
			{"name": "Different Film 1080p", "info_hash": testHashB, "seeders": "999", "imdb": "tt12345678"},
			{"name": "Bad hash 1080p", "info_hash": "not-a-hash", "seeders": "50", "imdb": "tt22084616"},
		})
	}))
	defer upstream.Close()
	s := newSourceService()
	s.apibay = upstream.URL + "/q.php"
	items, err := s.movieAPIBay(context.Background(), "tt22084616")
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 {
		t.Fatalf("wrong APIBay rows: %+v", items)
	}
	item := items[0]
	magnet, magnetErr := url.Parse(item.Magnet)
	if item.Hash != testHashA || magnetErr != nil || strings.TrimPrefix(magnet.Query().Get("xt"), "urn:btih:") != testHashA || !strings.Contains(item.Title, "WEB-DL HEVC") || strings.Contains(item.Title, "&nbsp;") {
		t.Fatalf("API Bay title or magnet was not normalized: %+v", item)
	}
	if item.Provider != "API Bay" || item.Quality != "2160p" || item.Codec != "HEVC" || item.Seeders != 312 || item.Peers != 152 || item.SizeBytes != 27163172969 || item.Uploaded != 1791211123 {
		t.Fatalf("API Bay metadata was not mapped: %+v", item)
	}
}

func TestCatalogSourcesCanRetryAPIBayByProviderID(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/tmdb/movie/315635/external_ids":
			writeJSON(w, 200, map[string]string{"imdb_id": "tt22084616"})
		case "/q.php":
			if r.URL.Query().Get("q") != "tt22084616" {
				t.Errorf("API Bay q must be IMDb ID: %s", r.URL.RawQuery)
			}
			writeJSON(w, 200, []map[string]string{{"name": "Spider-Man.Brand.New.Day.2026.1080p", "info_hash": testHashA, "seeders": "42", "imdb": "tt22084616"}})
		default:
			t.Errorf("unexpected upstream path: %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.state.TMDBToken = "private"
	s.catalog.base = upstream.URL + "/tmdb"
	s.sources.apibay = upstream.URL + "/q.php"
	response := send(t, s, "POST", "/api/catalog/sources?provider=apibay", `{"kind":"movie","tmdbId":315635}`)
	var result sourceResult
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &result) != nil || len(result.Items) != 1 {
		t.Fatalf("API Bay provider endpoint failed: %d %s", response.Code, response.Body.String())
	}
	if result.Items[0].Hash != testHashA || result.Items[0].Provider != "API Bay" || result.Items[0].Seeders != 42 {
		t.Fatalf("API Bay magnet or metadata lost: %+v", result.Items[0])
	}
	if response := send(t, s, "POST", "/api/catalog/sources?provider=apibay", `{"kind":"tv","tmdbId":1396,"season":1,"episode":1}`); response.Code != http.StatusBadRequest {
		t.Fatalf("API Bay should be movie-only: %d %s", response.Code, response.Body.String())
	}
}

func TestMovieSearchRunsAPIBayAlongsideExistingSources(t *testing.T) {
	const hashC = "cccccccccccccccccccccccccccccccccccccccc"
	var apibayCalled atomic.Bool
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/yts":
			writeJSON(w, 200, map[string]interface{}{"data": map[string]interface{}{"movie": map[string]interface{}{"imdb_code": "tt0816692", "torrents": []interface{}{map[string]string{"hash": testHashA, "quality": "1080p"}}}}})
		case r.URL.Path == "/q.php":
			if r.URL.Query().Get("q") != "tt0816692" {
				t.Errorf("API Bay must receive IMDb ID in q: %s", r.URL.RawQuery)
			}
			apibayCalled.Store(true)
			writeJSON(w, 200, []map[string]string{{"name": "Film.2160p.WEB-DL", "info_hash": hashC, "seeders": "22", "size": "1000000000", "imdb": "tt0816692"}})
		default:
			writeJSON(w, 200, map[string]interface{}{"streams": []interface{}{map[string]interface{}{"infoHash": testHashB, "title": "Film.720p"}}})
		}
	}))
	defer upstream.Close()
	s := newSourceService()
	s.yts = upstream.URL + "/yts"
	s.torrentio = upstream.URL
	s.apibay = upstream.URL + "/q.php"
	result := s.search(context.Background(), "movie", "tt0816692", false)
	if !apibayCalled.Load() || len(result.Providers) != 3 || len(result.Items) != 3 || result.Partial {
		t.Fatalf("API Bay was not merged with existing indexes: %+v", result)
	}
	if result.Providers[2].Name != "API Bay" || result.Providers[2].Status != "ok" {
		t.Fatalf("wrong API Bay status: %+v", result.Providers)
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
			r := s.movieProvider(context.Background(), "torrentio", "tt0816692", false)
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
		expectedCalls := int32(2)
		if errors.Is(cause, context.DeadlineExceeded) {
			expectedCalls = 4
		}
		if calls.Load() != expectedCalls {
			t.Fatal(calls.Load(), expectedCalls)
		}
	}
}

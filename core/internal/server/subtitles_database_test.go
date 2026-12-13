package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	product "tv.flick.local"
)

func TestSubtitleDBUsesIMDBSeasonEpisodeAndDistinctChineseLanguages(t *testing.T) {
	var mu sync.Mutex
	paths := map[string]string{}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Api-Key") != "" || r.Header.Get("Authorization") != "" {
			t.Error("IMDb lookup must not require a user key")
		}
		code := r.URL.Query().Get("lang")
		mu.Lock()
		paths[code] = r.URL.Path
		mu.Unlock()
		if r.URL.Query().Get("limit") != "30" {
			t.Error("unbounded lookup")
		}
		id := map[string]int{"zh": 1, "zt": 2, "en": 3}[code]
		fmt.Fprintf(w, `{"title":{"imdb":"tt0944947"},"subtitles":{"items":[
{"id":%d,"language":%q,"format":"srt","release_name":"Game of Thrones S01E02"},
{"id":8,"language":"fr","format":"srt"},
{"id":9,"language":%q,"format":"pgs"}]}}`, id, code, code)
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.publicSubs.database = upstream.URL
	w := send(t, s, "POST", "/api/subtitles/search", `{"provider":"subtitledb","query":"Game of Thrones","languages":"zh,zh-TW,en","subtitleContext":{"kind":"show","title":"Game of Thrones","imdbId":"tt0944947","season":1,"episode":2}}`)
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	var result struct {
		Items []struct {
			Provider       string `json:"provider"`
			Language       string `json:"language"`
			DownloadsKnown bool   `json:"downloadsKnown"`
			HashMatch      bool   `json:"hashMatch"`
		} `json:"items"`
	}
	if json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Items) != 3 {
		t.Fatal(w.Body.String())
	}
	for i, code := range []string{"zh", "zt", "en"} {
		if paths[code] != "/v1/by-imdb/tt0944947/season/1/episode/2" {
			t.Fatal(paths)
		}
		item := result.Items[i]
		if item.Provider != "subtitledb" || item.DownloadsKnown || item.HashMatch {
			t.Fatal(item)
		}
	}
	if result.Items[1].Language != "zh-TW" {
		t.Fatal("traditional Chinese was mixed into simplified Chinese")
	}
}

func TestSubtitleDBRejectsUnidentifiedEditedAndMismatchedTitles(t *testing.T) {
	for _, body := range []string{
		`{"provider":"subtitledb","query":"Film"}`,
		`{"provider":"subtitledb","query":"Other","subtitleContext":{"title":"Film","imdbId":"tt0816692"}}`,
		`{"provider":"subtitledb","subtitleContext":{"imdbId":"tt0816692","season":-1}}`,
		`{"provider":"arbitrary","subtitleContext":{"imdbId":"tt0816692"}}`,
	} {
		s := New(product.Load(), "test", false, "")
		s.publicSubs.database = "http://127.0.0.1:1"
		if w := send(t, s, "POST", "/api/subtitles/search", body); w.Code != 400 {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	for _, text := range []string{`{"title":{"imdb":"tt9999999"},"subtitles":{"items":[]}}`, `{"title":{"imdb":"tt0816692"}}`, `<html>upstream error</html>`} {
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { fmt.Fprint(w, text) }))
		s := New(product.Load(), "test", false, "")
		s.publicSubs.database = upstream.URL
		w := send(t, s, "POST", "/api/subtitles/search", `{"provider":"subtitledb","languages":"en","subtitleContext":{"imdbId":"tt0816692"}}`)
		upstream.Close()
		if w.Code != 502 || strings.Contains(w.Body.String(), "upstream error") {
			t.Fatal(w.Code, w.Body.String())
		}
	}
}

func TestSubtitleDBPartialAndEmptyResultsAndSpecials(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/by-imdb/tt0944947/season/0/episode/1" {
			t.Error(r.URL.Path)
		}
		switch r.URL.Query().Get("lang") {
		case "en":
			http.Error(w, "private failure body", 503)
		case "zt":
			w.WriteHeader(404)
		default:
			fmt.Fprint(w, `{"title":{"imdb":"tt0944947"},"subtitles":{"items":[{"id":1,"language":"zh","format":"ass","release_name":"Special"}]}}`)
		}
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.publicSubs.database = upstream.URL
	for _, langs := range []string{"zh,en", "zh-TW"} {
		w := send(t, s, "POST", "/api/subtitles/search", `{"provider":"subtitledb","languages":"`+langs+`","subtitleContext":{"kind":"tv","imdbId":"tt0944947","episode":1}}`)
		if w.Code != 200 || strings.Contains(w.Body.String(), "private failure") {
			t.Fatal(w.Code, w.Body.String())
		}
		if langs == "zh,en" && !strings.Contains(w.Body.String(), `"partial":true`) {
			t.Fatal(w.Body.String())
		}
		if langs == "zh-TW" && !strings.Contains(w.Body.String(), `"items":[]`) {
			t.Fatal(w.Body.String())
		}
	}
}

func TestSubtitleDBDownloadCacheAndRememberedChoicesAreProviderScoped(t *testing.T) {
	var legacyCalls, databaseCalls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/42.srt":
			legacyCalls.Add(1)
			fmt.Fprint(w, strings.ReplaceAll(downloadableSubtitle, "Hello", "Legacy"))
		case "/get/42":
			databaseCalls.Add(1)
			fmt.Fprint(w, strings.ReplaceAll(downloadableSubtitle, "Hello", "Database"))
		default:
			t.Error(r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	s.publicSubs.download, s.publicSubs.database = upstream.URL+"/", upstream.URL
	for _, cached := range []bool{false, true} {
		for _, provider := range []string{"", "subtitledb"} {
			w := send(t, s, "POST", "/api/subtitles/download", `{"fileId":42,"provider":"`+provider+`","language":"en","torrentFingerprint":"0123456789abcdef"}`)
			var body struct {
				Text   string `json:"text"`
				Cached bool   `json:"cached"`
			}
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil || body.Cached != cached {
				t.Fatal(w.Code, w.Body.String())
			}
			expected := "Legacy"
			if provider != "" {
				expected = "Database"
			}
			if !strings.Contains(body.Text, expected) {
				t.Fatal("provider IDs collided", w.Body.String())
			}
			if !s.isPreviousSubtitleChoice("0123456789abcdef", publicSubtitle{Provider: provider, FileID: 42, Language: "eng"}) ||
				s.isPreviousSubtitleChoice("0123456789abcdef", publicSubtitle{Provider: map[string]string{"": "subtitledb", "subtitledb": ""}[provider], FileID: 42, Language: "eng"}) {
				t.Fatal("remembered choice leaked between providers")
			}
		}
	}
	if legacyCalls.Load() != 1 || databaseCalls.Load() != 1 {
		t.Fatal(legacyCalls.Load(), databaseCalls.Load())
	}
	if w := send(t, s, "POST", "/api/subtitles/download", `{"fileId":42,"provider":"https://localhost/secret"}`); w.Code != 400 {
		t.Fatal(w.Code)
	}
}

func TestSubtitleDBDoesNotWaitForLocalTorrentFingerprint(t *testing.T) {
	transfer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Error("supplementary source must not trigger torrent fingerprint extraction")
		w.WriteHeader(500)
	}))
	defer transfer.Close()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, `{"title":{"imdb":"tt0816692"},"subtitles":{"items":[]}}`)
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, transfer.URL)
	s.publicSubs.database = upstream.URL
	w := send(t, s, "POST", "/api/subtitles/search", `{"provider":"subtitledb","languages":"en","torrentId":"`+strings.Repeat("ab", 20)+`","subtitleContext":{"imdbId":"tt0816692"}}`)
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
}

func TestSubtitleDBRetainsSuccessfulLanguageWhenAnotherTimesOut(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("lang") == "en" {
			<-r.Context().Done()
			return
		}
		fmt.Fprint(w, `{"title":{"imdb":"tt1234567"},"subtitles":{"items":[{"id":81,"language":"zh","format":"srt","release_name":"Film Chinese"}]}}`)
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.publicSubs.database = upstream.URL
	s.publicSubs.requestTimeout = 75 * time.Millisecond
	started := time.Now()
	response := send(t, s, "POST", "/api/subtitles/search", `{"provider":"subtitledb","query":"Film","languages":"zh,en","subtitleContext":{"kind":"movie","imdbId":"tt1234567","title":"Film"}}`)
	if response.Code != http.StatusOK {
		t.Fatalf("successful language was discarded: %d %s", response.Code, response.Body.String())
	}
	var result struct {
		Items   []json.RawMessage `json:"items"`
		Partial bool              `json:"partial"`
	}
	if json.Unmarshal(response.Body.Bytes(), &result) != nil || len(result.Items) != 1 || !result.Partial {
		t.Fatalf("expected partial SubtitleDB result with one retained subtitle: %s", response.Body.String())
	}
	if time.Since(started) > time.Second {
		t.Fatalf("timed-out language held up SubtitleDB results: %s", time.Since(started))
	}
}

// Explicitly opt in so ordinary CI never depends on a public service.
func TestSubtitleDBLiveLookupAndDownload(t *testing.T) {
	if os.Getenv("FLICK_TEST_SUBTITLEDB") != "1" {
		t.Skip("set FLICK_TEST_SUBTITLEDB=1 for live provider verification")
	}
	s := New(product.Load(), "live-check", false, "")
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	for _, sample := range []struct {
		imdb, kind, language string
		season, episode      int
	}{{"tt0816692", "movie", "zh", 0, 0}, {"tt0816692", "movie", "zh-TW", 0, 0}, {"tt0944947", "tv", "en", 1, 1}, {"tt0944947", "tv", "zh", 1, 1}} {
		start := time.Now()
		payload, _ := json.Marshal(map[string]interface{}{"provider": "subtitledb", "languages": sample.language, "subtitleContext": subtitleIdentity{IMDB: sample.imdb, Kind: sample.kind, Season: sample.season, Episode: sample.episode}})
		w := send(t, s, "POST", "/api/subtitles/search", string(payload))
		var result struct {
			Items []struct {
				FileID   uint64 `json:"fileId"`
				Language string `json:"language"`
			} `json:"items"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Items) == 0 {
			t.Fatal(w.Code, w.Body.String())
		}
		item := result.Items[0]
		w = send(t, s, "POST", "/api/subtitles/download", fmt.Sprintf(`{"provider":"subtitledb","fileId":%d,"language":%q}`, item.FileID, item.Language))
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
		t.Logf("imdb=%s season=%d episode=%d language=%s rows=%d download_id=%d elapsed_ms=%d", sample.imdb, sample.season, sample.episode, sample.language, len(result.Items), item.FileID, time.Since(start).Milliseconds())
	}
}

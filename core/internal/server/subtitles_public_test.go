package server

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
	product "tv.flick.local"
)

func TestPublicSubtitleClientUsesSharedAndroidUpstreamTransport(t *testing.T) {
	p := newPublicSubtitleService()
	transport, ok := p.client.Transport.(*http.Transport)
	if !ok || !transport.ForceAttemptHTTP2 || transport.IdleConnTimeout < 5*time.Minute {
		t.Fatal("subtitle client is not using the shared keep-alive HTTP/2 transport")
	}
	if p.client.Timeout != 15*time.Second || p.requestTimeout != 15*time.Second {
		t.Fatalf("unexpected subtitle request budgets: client=%s request=%s", p.client.Timeout, p.requestTimeout)
	}
}

func TestSubtitleGETRetriesOneTransientFailureSequentially(t *testing.T) {
	p := newPublicSubtitleService()
	p.requestTimeout = 3 * time.Second
	calls := 0
	p.client.Transport = subtitleTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			return nil, context.DeadlineExceeded
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       io.NopCloser(strings.NewReader(`[{"ok":true}]`)),
			Request:    r,
		}, nil
	})
	data, err := p.get(context.Background(), "https://subtitles.example/search")
	if err != nil || calls != 2 || string(data) != `[{"ok":true}]` {
		t.Fatalf("retry result=%q calls=%d err=%v", data, calls, err)
	}
}

type subtitleFailingBody struct {
	read bool
}

func (b *subtitleFailingBody) Read([]byte) (int, error) {
	if b.read {
		return 0, io.ErrUnexpectedEOF
	}
	b.read = true
	return 0, io.ErrUnexpectedEOF
}

func (b *subtitleFailingBody) Close() error { return nil }

func TestSubtitleGETRetriesInterruptedResponseBody(t *testing.T) {
	p := newPublicSubtitleService()
	p.requestTimeout = 3 * time.Second
	calls := 0
	p.client.Transport = subtitleTransport(func(r *http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     make(http.Header),
				Body:       &subtitleFailingBody{},
				Request:    r,
			}, nil
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       io.NopCloser(strings.NewReader(`{"ok":true}`)),
			Request:    r,
		}, nil
	})
	data, err := p.get(context.Background(), "https://subtitles.example/search")
	if err != nil || calls != 2 || string(data) != `{"ok":true}` {
		t.Fatalf("body retry result=%q calls=%d err=%v", data, calls, err)
	}
}

func TestPublicSubtitleSearchUsesIMDBEpisodeAndLanguageWithoutKey(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Api-Key") != "" {
			t.Error("unexpected personal credential")
		}
		if !strings.HasPrefix(r.URL.Path, "/episode-2/imdbid-0903747/season-1/sublanguageid-") {
			t.Error(r.URL.Path)
		}
		language := "chi"
		if strings.HasSuffix(r.URL.Path, "-eng") {
			language = "eng"
		}
		fmt.Fprintf(w, `[{"IDSubtitleFile":"42","SubFileName":"Episode.srt","SubLanguageID":%q,"MovieReleaseName":"Breaking.Bad.S01E02","SubDownloadsCnt":"98","IDMovieImdb":"903747","SeriesSeason":"1","SeriesEpisode":"2","Score":95},{"IDSubtitleFile":"43","SubLanguageID":%q,"SeriesSeason":"1","SeriesEpisode":"3","Score":100}]`, language, language)
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.publicSubs.search = upstream.URL
	response := send(t, s, "POST", "/api/subtitles/search", `{"query":"Breaking Bad","languages":"zh,en","subtitleContext":{"kind":"tv","imdbId":"tt0903747","title":"Breaking Bad","season":1,"episode":2}}`)
	if response.Code != 200 {
		t.Fatal(response.Code, response.Body.String())
	}
	var result struct {
		Items []struct {
			FileID int `json:"fileId"`
			Track  struct {
				LangBCP47 string `json:"lang_bcp47"`
				LangName  string `json:"lang_name"`
			} `json:"track"`
		}
		Match string `json:"matchMode"`
	}
	if json.Unmarshal(response.Body.Bytes(), &result) != nil || result.Match != "imdb" || len(result.Items) != 1 || result.Items[0].FileID != 42 {
		t.Fatal(response.Body.String())
	}
	if result.Items[0].Track.LangBCP47 != "zh" || result.Items[0].Track.LangName != "中文" {
		t.Fatal("search results lack normalized language names", response.Body.String())
	}
}

func TestPublicSubtitleSearchRetainsSuccessfulLanguageWhenAnotherTimesOut(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "-eng") {
			<-r.Context().Done()
			return
		}
		fmt.Fprint(w, `[{"IDSubtitleFile":"42","SubFileName":"Film.srt","SubLanguageID":"chi","MovieReleaseName":"Film","SubDownloadsCnt":"5"}]`)
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.publicSubs.search = upstream.URL
	s.publicSubs.requestTimeout = 75 * time.Millisecond
	started := time.Now()
	response := send(t, s, "POST", "/api/subtitles/search", `{"query":"Film","languages":"zh,en"}`)
	if response.Code != http.StatusOK {
		t.Fatalf("successful language was discarded: %d %s", response.Code, response.Body.String())
	}
	var result struct {
		Items   []json.RawMessage `json:"items"`
		Partial bool              `json:"partial"`
	}
	if json.Unmarshal(response.Body.Bytes(), &result) != nil || len(result.Items) != 1 || !result.Partial {
		t.Fatalf("expected partial result with one retained subtitle: %s", response.Body.String())
	}
	if time.Since(started) > time.Second {
		t.Fatalf("timed-out language held up the result: %s", time.Since(started))
	}
}

func TestPublicSubtitleSearchQueriesLanguagesConcurrently(t *testing.T) {
	started := make(chan string, 4)
	release := make(chan struct{})
	var releaseOnce sync.Once
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		language := r.URL.Path[strings.LastIndex(r.URL.Path, "sublanguageid-")+len("sublanguageid-"):]
		started <- language
		<-release
		ids := map[string]int{"chi": 101, "eng": 102, "fre": 103, "spa": 104}
		fmt.Fprintf(w, `[{"IDSubtitleFile":"%d","SubFileName":"Film.srt","SubLanguageID":%q,"MovieReleaseName":"Film"}]`, ids[language], language)
	}))
	defer func() {
		releaseOnce.Do(func() { close(release) })
		upstream.Close()
	}()
	s := New(product.Load(), "test", false, "")
	s.publicSubs.search = upstream.URL
	response := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		response <- send(t, s, "POST", "/api/subtitles/search", `{"query":"Film","languages":"chi,eng,fre,spa"}`)
	}()
	got := map[string]bool{}
	for len(got) < 4 {
		select {
		case language := <-started:
			got[language] = true
		case <-time.After(2 * time.Second):
			t.Fatalf("language requests were serialized; only started %v", got)
		}
	}
	releaseOnce.Do(func() { close(release) })
	result := <-response
	if result.Code != http.StatusOK || len(got) != 4 {
		t.Fatalf("unexpected subtitle search response: %d %s", result.Code, result.Body.String())
	}
	var body struct {
		Items []json.RawMessage `json:"items"`
	}
	if json.Unmarshal(result.Body.Bytes(), &body) != nil || len(body.Items) != 4 {
		t.Fatalf("all language results should be retained: %s", result.Body.String())
	}
}

func TestSubtitleQueryEncodesTitleAndKeepsMovieOutOfEpisodeSearch(t *testing.T) {
	if path := subtitleSearchPath("A/B & C", subtitleIdentity{Kind: "movie", Season: 1, Episode: 1}, "eng"); path != "/query-A%2FB%20&%20C/sublanguageid-eng" {
		t.Fatal(path)
	}
	if got := strings.Join(publicLanguages("zh,chi,en,eng"), ","); got != "chi,eng" {
		t.Fatal(got)
	}
}
func TestSeriesSubtitleSearchMatchesParentIMDBInsteadOfEpisodeIMDB(t *testing.T) {
	var requested string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requested = r.URL.Path
		fmt.Fprint(w, `[
{"IDSubtitleFile":"1962573127","IDMovieImdb":"32752613","SeriesIMDBParent":"26545992","SeriesSeason":"1","SeriesEpisode":"2","SubLanguageID":"chi","MovieReleaseName":"Simplified_Chinese","Score":10.00785},
{"IDSubtitleFile":"2","IDMovieImdb":32752613,"SeriesIMDBParent":26545992,"SubLanguageID":"chi","SubFileName":"Lanterns.S01E02.srt"},
{"IDSubtitleFile":"3","IDMovieImdb":"32752613","SeriesIMDBParent":"99999999","SeriesSeason":"1","SeriesEpisode":"2","SubLanguageID":"chi"},
{"IDSubtitleFile":"4","IDMovieImdb":"26546824","SeriesIMDBParent":"26545992","SeriesSeason":"1","SeriesEpisode":"1","SubLanguageID":"chi"},
{"IDSubtitleFile":"5","SeriesIMDBParent":"26545992","SubFileName":"Lanterns.S02E02.srt","SubLanguageID":"chi"},
{"IDSubtitleFile":"6","IDMovieImdb":"32752613","SeriesSeason":"1","SeriesEpisode":"2","SubLanguageID":"chi"}
]`)
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.publicSubs.search = upstream.URL
	w := send(t, s, "POST", "/api/subtitles/search", `{"query":"Lanterns","languages":"chi","subtitleContext":{"kind":"tv","imdbId":"tt26545992","title":"Lanterns","season":1,"episode":2}}`)
	var result struct {
		Items []struct {
			FileID uint64 `json:"fileId"`
		} `json:"items"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil {
		t.Fatal(w.Code, w.Body.String())
	}
	if requested != "/episode-2/imdbid-26545992/season-1/sublanguageid-chi" {
		t.Fatal(requested)
	}
	if len(result.Items) != 3 || result.Items[0].FileID != 1962573127 || result.Items[1].FileID != 2 || result.Items[2].FileID != 6 {
		t.Fatal(w.Body.String())
	}
}

func TestSubtitleIdentityUsesKnownSeasonEpisodeAndKeepsMovieIDStrict(t *testing.T) {
	series := subtitleIdentity{Kind: "tv", IMDB: "tt0903747", Season: 1, Episode: 2}
	if !matchesSubtitleIdentity(publicSubtitle{IMDB: 1054724, ParentIMDB: 903747, Season: 1, Episode: 2}, series) {
		t.Fatal("episode ID rejected")
	}
	if matchesSubtitleIdentity(publicSubtitle{IMDB: 1054724}, subtitleIdentity{Kind: "movie", IMDB: "tt0903747"}) {
		t.Fatal("unrelated movie accepted")
	}
	if subtitleSearchPath("Show", subtitleIdentity{Kind: "show", IMDB: "tt0903747", Season: 1, Episode: 2}, "eng") != "/episode-2/imdbid-0903747/season-1/sublanguageid-eng" {
		t.Fatal("library show kind lost season/episode")
	}
	if subtitleSearchPath("Show", subtitleIdentity{Kind: "tv", Season: 2}, "chi") != "/query-Show/season-2/sublanguageid-chi" {
		t.Fatal("season-only path")
	}
	if !matchesSubtitleIdentity(publicSubtitle{FileName: "Show.1x02.srt"}, series) || matchesSubtitleIdentity(publicSubtitle{FileName: "Show.1x03.srt"}, series) {
		t.Fatal("filename episode fallback")
	}
}
func TestPublicSubtitleDownloadDecodesGzipCachesTextAndRejectsHTML(t *testing.T) {
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		if r.URL.Path == "/43.srt" {
			fmt.Fprint(w, "<html>upstream error</html>")
			return
		}
		if r.URL.Path != "/42.srt" {
			t.Error(r.URL.Path)
		}
		var body bytes.Buffer
		gz := gzip.NewWriter(&body)
		_, _ = gz.Write([]byte("1\n00:00:01,000 --> 00:00:02,000\n中文字幕\n"))
		_ = gz.Close()
		_, _ = w.Write(body.Bytes())
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	s.publicSubs.download = upstream.URL + "/"
	const fingerprint = "0123456789abcdef"
	for _, cached := range []bool{false, true} {
		response := send(t, s, "POST", "/api/subtitles/download", `{"fileId":42,"language":"zh","torrentFingerprint":"`+fingerprint+`"}`)
		var result map[string]interface{}
		_ = json.Unmarshal(response.Body.Bytes(), &result)
		if response.Code != 200 || result["cached"] != cached || !strings.Contains(fmt.Sprint(result["text"]), "中文字幕") {
			t.Fatal(response.Code, response.Body.String())
		}
	}
	if calls != 1 {
		t.Fatal("cache downloaded again", calls)
	}
	if !s.isPreviousSubtitleChoice(fingerprint, publicSubtitle{FileID: 42, Language: "chi"}) {
		t.Fatal("successful download was not remembered for the selected video file")
	}
	if response := send(t, s, "POST", "/api/subtitles/download", `{"fileId":43}`); response.Code != 502 {
		t.Fatal(response.Code, response.Body.String())
	}
	if response := send(t, s, "POST", "/api/subtitles/download", `{"fileId":"https://localhost/secret"}`); response.Code != 400 {
		t.Fatal(response.Code)
	}
}
func TestSubtitleIdentitySurvivesHistoryAndLibraryRestart(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "test", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	response := send(t, s, "PUT", "/api/history", `{"id":"sintel","title":"绝命毒师 · 第 1 季 · 第 2 集","position":2,"duration":6,"subtitleContext":{"kind":"tv","tmdbId":1396,"imdbId":"tt0903747","title":"Breaking Bad","displayTitle":"绝命毒师","posterUrl":"https://image.tmdb.org/t/p/w342/poster.jpg","backdropThumbnailUrl":"https://image.tmdb.org/t/p/w780/backdrop.jpg","year":"2008","season":1,"episode":2,"episodeName":"猫在袋里"}}`)
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	s = New(product.Load(), "test2", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	response = send(t, s, "GET", "/api/library", "")
	for _, field := range []string{`"tmdbId":1396`, `"displayTitle":"绝命毒师"`, `"posterUrl":"https://image.tmdb.org/t/p/w342/poster.jpg"`, `"backdropThumbnailUrl":"https://image.tmdb.org/t/p/w780/backdrop.jpg"`, `"season":1`, `"episode":2`, `"episodeName":"猫在袋里"`} {
		if !strings.Contains(response.Body.String(), field) {
			t.Fatalf("library lost TMDB playback metadata %s: %s", field, response.Body.String())
		}
	}
}

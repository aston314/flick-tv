package server

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	product "tv.flick.local"
)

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
		}
		Match string `json:"matchMode"`
	}
	if json.Unmarshal(response.Body.Bytes(), &result) != nil || result.Match != "imdb" || len(result.Items) != 1 || result.Items[0].FileID != 42 {
		t.Fatal(response.Body.String())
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
	for _, cached := range []bool{false, true} {
		response := send(t, s, "POST", "/api/subtitles/download", `{"fileId":42,"language":"zh"}`)
		var result map[string]interface{}
		_ = json.Unmarshal(response.Body.Bytes(), &result)
		if response.Code != 200 || result["cached"] != cached || !strings.Contains(fmt.Sprint(result["text"]), "中文字幕") {
			t.Fatal(response.Code, response.Body.String())
		}
	}
	if calls != 1 {
		t.Fatal("cache downloaded again", calls)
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
	response := send(t, s, "PUT", "/api/history", `{"id":"sintel","title":"Sintel","position":2,"duration":6,"subtitleContext":{"kind":"movie","imdbId":"tt1727587","title":"Sintel"}}`)
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	s = New(product.Load(), "test2", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	response = send(t, s, "GET", "/api/library", "")
	if !strings.Contains(response.Body.String(), `"imdbId":"tt1727587"`) {
		t.Fatal(response.Body.String())
	}
}

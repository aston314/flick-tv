package server

import (
	"archive/zip"
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/traditionalchinese"
	"golang.org/x/text/transform"
	product "tv.flick.local"
)

func TestSupplementalSubtitleSearchEnforcesOriginalLanguageChineseTargetAndEpisode(t *testing.T) {
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if got := r.URL.Query().Get("name"); got != "Series S01E02" {
			t.Errorf("series search name=%q", got)
		}
		fmt.Fprint(w, `{"code":0,"data":[]}`)
	}))
	defer upstream.Close()

	for _, sample := range []struct {
		name, kind, original, languages string
		season, episode                 int
		wantStatus                      int
	}{
		{"series without episode", "tv", "en", "chi", 1, 0, http.StatusBadRequest},
		{"valid series episode", "tv", "en", "chi", 1, 2, http.StatusOK},
		{"Chinese original", "movie", "zh-Hant", "chi", 0, 0, http.StatusBadRequest},
		{"unknown original", "movie", "", "chi", 0, 0, http.StatusBadRequest},
		{"English subtitles", "movie", "en", "eng", 0, 0, http.StatusBadRequest},
		{"no Chinese target", "movie", "fr", "fre", 0, 0, http.StatusBadRequest},
		{"negative season", "tv", "en", "chi", -1, 2, http.StatusBadRequest},
	} {
		t.Run(sample.name, func(t *testing.T) {
			s := New(product.Load(), "test", false, "")
			s.publicSubs.xunleiSearch = upstream.URL
			title := "Film"
			if sample.kind == "tv" {
				title = "Series"
			}
			body := fmt.Sprintf(`{"provider":"xunlei","query":%q,"languages":%q,"subtitleContext":{"kind":%q,"originalLanguage":%q,"title":%q,"season":%d,"episode":%d}}`,
				title, sample.languages, sample.kind, sample.original, title, sample.season, sample.episode)
			w := send(t, s, http.MethodPost, "/api/subtitles/search", body)
			if w.Code != sample.wantStatus {
				t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
			}
		})
	}
	if calls.Load() != 1 {
		t.Fatalf("expected only valid episode search to reach upstream, got %d", calls.Load())
	}
}

func TestSupplementalEpisodeQueryAddsCanonicalMarkerWithoutDuplicatingIt(t *testing.T) {
	for _, sample := range []struct {
		query           string
		season, episode int
		want            string
	}{
		{"Breaking Bad", 1, 2, "Breaking Bad S01E02"},
		{"绝命毒师", 1, 2, "绝命毒师 S01E02"},
		{"Breaking Bad S01E02", 1, 2, "Breaking Bad S01E02"},
		{"Breaking Bad 1x02", 1, 2, "Breaking Bad 1x02"},
		{"Specials", 0, 3, "Specials S00E03"},
	} {
		if got := supplementalEpisodeQuery(sample.query, sample.season, sample.episode); got != sample.want {
			t.Errorf("supplementalEpisodeQuery(%q, %d, %d)=%q, want %q",
				sample.query, sample.season, sample.episode, got, sample.want)
		}
	}
}

func TestSupplementalSeriesSearchUsesLocalizedTitleAndEpisodeForBothProviders(t *testing.T) {
	const want = "测试剧 S02E04"
	xunlei := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.URL.Query().Get("name"); got != want {
			t.Errorf("Xunlei search name=%q, want %q", got, want)
		}
		fmt.Fprint(w, `{"code":0,"data":[]}`)
	}))
	defer xunlei.Close()
	shooter := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			t.Errorf("parse Shooter form: %v", err)
		}
		if got := r.Form.Get("pathinfo"); got != want {
			t.Errorf("Shooter search title=%q, want %q", got, want)
		}
		fmt.Fprint(w, `[]`)
	}))
	defer shooter.Close()

	for _, provider := range []string{"xunlei", "shooter"} {
		t.Run(provider, func(t *testing.T) {
			s := New(product.Load(), "test", false, "")
			s.publicSubs.xunleiSearch = xunlei.URL
			s.publicSubs.shooterSearch = shooter.URL
			body := fmt.Sprintf(`{"provider":%q,"query":"Original Series","languages":"chi","subtitleContext":{"kind":"tv","originalLanguage":"en","title":"Original Series","displayTitle":"测试剧","season":2,"episode":4}}`, provider)
			w := send(t, s, http.MethodPost, "/api/subtitles/search", body)
			if w.Code != http.StatusOK {
				t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
			}
		})
	}
}

func TestXunleiSubtitleSearchUsesLocalizedTitleAndSeparatesSimplifiedTraditional(t *testing.T) {
	var requests atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if got := r.URL.Query().Get("name"); got != "盗梦空间" {
			t.Errorf("search name=%q", got)
		}
		fmt.Fprint(w, `{"code":0,"data":[
{"url":"https://subtitle.v.geilijiasu.com/aa/one.srt","ext":"srt","name":"Inception.2010.chs.srt","simple_name":"简体[SRT]盗梦空间","languages":["简体"]},
{"url":"https://subtitle.v.geilijiasu.com/bb/two.srt","ext":"srt","name":"Inception.2010.cht.srt","simple_name":"繁体[SRT]盗梦空间","languages":["繁体"]},
{"url":"https://example.com/unsafe.srt","ext":"srt","name":"unsafe.srt","languages":["简体"]},
{"url":"https://subtitle.v.geilijiasu.com/cc/archive.zip","ext":"zip","name":"unsupported.zip","languages":["简体"]}
]}`)
	}))
	defer upstream.Close()

	s := New(product.Load(), "test", false, "")
	s.publicSubs.xunleiSearch = upstream.URL
	body := `{"provider":"xunlei","query":"Inception","languages":"chi","locale":"zh-Hans","subtitleContext":{"kind":"movie","tmdbId":197346,"originalLanguage":"en","title":"Inception","displayTitle":"盗梦空间"}}`
	w := send(t, s, http.MethodPost, "/api/subtitles/search", body)
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var result struct {
		Items []struct {
			ID           uint64 `json:"fileId"`
			Provider     string `json:"provider"`
			FileName     string `json:"fileName"`
			Language     string `json:"language"`
			LanguageName string `json:"languageLabel"`
			URL          string `json:"url"`
		} `json:"items"`
		MatchMode string `json:"matchMode"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if requests.Load() != 1 || len(result.Items) != 2 || result.MatchMode != "title" {
		t.Fatalf("requests=%d result=%+v", requests.Load(), result)
	}
	item := result.Items[0]
	if item.ID == 0 || item.Provider != "xunlei" || item.Language != "zh" ||
		item.LanguageName != "简体中文" || !strings.Contains(item.FileName, ".chs.") || item.URL != "" {
		t.Fatalf("unexpected result: %+v", item)
	}
	if _, ok := s.publicSubs.supplementalSubtitle("xunlei", item.ID); !ok {
		t.Fatal("validated download address was not retained for the selected row")
	}
	if result.Items[1].FileName != "unsupported.zip" {
		t.Fatalf("ZIP result was not retained for download: %+v", result.Items[1])
	}
	traditional := strings.Replace(body, `"languages":"chi"`, `"languages":"zht"`, 1)
	w = send(t, s, http.MethodPost, "/api/subtitles/search", traditional)
	if w.Code != http.StatusOK {
		t.Fatalf("traditional search status=%d body=%s", w.Code, w.Body.String())
	}
	result.Items = nil
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Items) != 1 || result.Items[0].LanguageName != "繁体中文" || !strings.Contains(result.Items[0].FileName, ".cht.") {
		t.Fatalf("traditional selection did not filter correctly: %+v", result.Items)
	}
	if code, ok := detectChineseSubtitleLanguage([]string{"繁體"}, "movie.cht.srt"); !ok || code != "zht" {
		t.Fatalf("traditional Chinese not recognized: %q %v", code, ok)
	}
	if code, ok := detectChineseSubtitleLanguage([]string{"简体"}, "movie.chs.srt"); !ok || code != "chi" {
		t.Fatalf("simplified Chinese not recognized: %q %v", code, ok)
	}
}

func TestShooterSubtitleSearchMapsOpaqueHTTPSLinksWithoutExposingThem(t *testing.T) {
	var requests atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if r.Method != http.MethodPost || r.Header.Get("Content-Type") != "application/x-www-form-urlencoded" {
			t.Errorf("unexpected request: %s %s", r.Method, r.Header.Get("Content-Type"))
		}
		if err := r.ParseForm(); err != nil || r.Form.Get("format") != "json" || r.Form.Get("lang") != "Chn" || r.Form.Get("pathinfo") != "The Film" {
			t.Errorf("unexpected Shooter form: %v %v", r.Form, err)
		}
		fmt.Fprint(w, `[{"Desc":"The Film release","Files":[
{"Ext":"srt","Link":"https://www.shooter.cn/api/subapi.php?fetch=opaque&nonce=opaque"},
{"Ext":"zip","Link":"https://www.shooter.cn/api/subapi.php?fetch=archive&nonce=opaque"},
{"Ext":"srt","Link":"https://example.com/api/subapi.php?fetch=bad&nonce=bad"}
]}]`)
	}))
	defer upstream.Close()

	s := New(product.Load(), "test", false, "")
	s.publicSubs.shooterSearch = upstream.URL
	w := send(t, s, http.MethodPost, "/api/subtitles/search",
		`{"provider":"shooter","query":"The Film","languages":"chi","subtitleContext":{"kind":"movie","originalLanguage":"fr","title":"The Film"}}`)
	if w.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
	}
	var result struct {
		Items []struct {
			ID           uint64 `json:"fileId"`
			Provider     string `json:"provider"`
			FileName     string `json:"fileName"`
			Language     string `json:"language"`
			LanguageName string `json:"languageLabel"`
			URL          string `json:"url"`
		} `json:"items"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if requests.Load() != 1 || len(result.Items) != 2 {
		t.Fatalf("requests=%d result=%+v", requests.Load(), result)
	}
	item := result.Items[0]
	if item.ID == 0 || item.Provider != "shooter" || item.Language != "zh" ||
		item.LanguageName != "中文字幕" || item.URL != "" {
		t.Fatalf("unexpected result: %+v", item)
	}
	if _, ok := s.publicSubs.supplementalSubtitle("shooter", item.ID); !ok {
		t.Fatal("validated opaque Shooter link was not retained")
	}
	if result.Items[1].FileName != "The Film release.zip" {
		t.Fatalf("ZIP result was not retained for download: %+v", result.Items[1])
	}
}

func TestSupplementalSubtitleDownloadUsesServerValidatedURLAndProviderScopedCache(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	first, ok := s.publicSubs.rememberSupplementalSubtitle(
		"xunlei", "https://subtitle.v.geilijiasu.com/01/test.srt", "test.srt", "chi",
	)
	if !ok {
		t.Fatal("expected a valid Xunlei result")
	}
	shooter, ok := s.publicSubs.rememberSupplementalSubtitle(
		"shooter", "https://www.shooter.cn/api/subapi.php?fetch=archive&nonce=opaque", "test.zip", "zh", "chi",
	)
	if !ok {
		t.Fatal("expected a valid Shooter result")
	}
	if _, exists := s.publicSubs.supplementalSubtitle("xunlei", first.ID); !exists {
		t.Fatal("registered source URL was not found by provider/id")
	}
	archive := createSubtitleArchive(t, map[string][]byte{
		"nested/test.chs.srt": encodeSubtitle(t, simplifiedchinese.GB18030.NewEncoder(), downloadableSubtitle),
	})
	var requested atomic.Int32
	s.publicSubs.client.Transport = subtitleTransport(func(r *http.Request) (*http.Response, error) {
		requested.Add(1)
		var response []byte
		switch r.URL.Host {
		case "subtitle.v.geilijiasu.com":
			if !strings.HasSuffix(r.URL.Path, "/test.srt") {
				t.Errorf("unexpected Xunlei download path: %s", r.URL)
			}
			response = []byte(downloadableSubtitle)
		case "www.shooter.cn":
			response = archive
		default:
			t.Errorf("unexpected download target: %s", r.URL)
		}
		return &http.Response{
			StatusCode: http.StatusOK, Header: make(http.Header),
			Body:    io.NopCloser(bytes.NewReader(response)),
			Request: r,
		}, nil
	})
	body := fmt.Sprintf(`{"provider":"xunlei","fileId":%d,"url":"https://127.0.0.1/private"}`, first.ID)
	w := send(t, s, http.MethodPost, "/api/subtitles/download", body)
	if w.Code != http.StatusOK || requested.Load() != 1 || !strings.Contains(w.Body.String(), "Hello, everyone.") {
		t.Fatalf("status=%d requests=%d body=%s", w.Code, requested.Load(), w.Body.String())
	}
	w = send(t, s, http.MethodPost, "/api/subtitles/download", fmt.Sprintf(
		`{"provider":"shooter","fileId":%d,"language":"zh"}`, shooter.ID,
	))
	if w.Code != http.StatusOK || requested.Load() != 2 ||
		!strings.Contains(w.Body.String(), "Hello, everyone.") || !strings.Contains(w.Body.String(), `"extension":"srt"`) {
		t.Fatalf("Shooter ZIP download status=%d requests=%d body=%s", w.Code, requested.Load(), w.Body.String())
	}
	if w := send(t, s, http.MethodPost, "/api/subtitles/download", fmt.Sprintf(`{"provider":"shooter","fileId":%d}`, first.ID)); w.Code != http.StatusNotFound {
		t.Fatalf("provider-scoped ID was accepted by another source: %d %s", w.Code, w.Body.String())
	}
}

func TestSupplementalSubtitleNormalizerSupportsLegacyChineseEncodingsAndZIP(t *testing.T) {
	srt := "1\n00:00:01,000 --> 00:00:02,000\n你好，世界。\n"
	for _, sample := range []struct {
		name     string
		encoding transform.Transformer
		language string
		want     string
	}{
		{"GB18030", simplifiedchinese.GB18030.NewEncoder(), "chi", "你好，世界。"},
		{"Big5", traditionalchinese.Big5.NewEncoder(), "zht", "你好，世界。"},
	} {
		t.Run(sample.name, func(t *testing.T) {
			raw := encodeSubtitle(t, sample.encoding, srt)
			got, extension, err := normalizeSupplementalSubtitleData(raw, sample.language)
			if err != nil || extension != "srt" || !strings.Contains(string(got), sample.want) {
				t.Fatalf("normalized=%q extension=%q err=%v", got, extension, err)
			}
		})
	}
	simplified := encodeSubtitle(t, simplifiedchinese.GB18030.NewEncoder(), srt)
	traditionalSRT := "1\n00:00:01,000 --> 00:00:02,000\n繁體字幕。\n"
	traditional := encodeSubtitle(t, traditionalchinese.Big5.NewEncoder(), traditionalSRT)
	archive := createSubtitleArchive(t, map[string][]byte{
		"readme.txt":             []byte("not a subtitle"),
		"movie.chs.srt":          simplified,
		"movie.cht.subtitle.srt": traditional,
	})
	got, extension, err := normalizeSupplementalSubtitleData(archive, "zht")
	if err != nil || extension != "srt" || !strings.Contains(string(got), "繁體字幕") {
		t.Fatalf("ZIP normalization=%q extension=%q err=%v", got, extension, err)
	}
	got, extension, err = normalizeSupplementalSubtitleData(archive, "chi")
	if err != nil || extension != "srt" || !strings.Contains(string(got), "你好") {
		t.Fatalf("simplified ZIP normalization=%q extension=%q err=%v", got, extension, err)
	}
	if _, _, err := normalizeSupplementalSubtitleData([]byte("not a subtitle"), "chi"); err == nil {
		t.Fatal("invalid subtitle text was accepted")
	}
}

func encodeSubtitle(t *testing.T, transformer transform.Transformer, value string) []byte {
	t.Helper()
	encoded, _, err := transform.Bytes(transformer, []byte(value))
	if err != nil {
		t.Fatal(err)
	}
	return encoded
}

func createSubtitleArchive(t *testing.T, files map[string][]byte) []byte {
	t.Helper()
	var buffer bytes.Buffer
	archive := zip.NewWriter(&buffer)
	for name, content := range files {
		writer, err := archive.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := writer.Write(content); err != nil {
			t.Fatal(err)
		}
	}
	if err := archive.Close(); err != nil {
		t.Fatal(err)
	}
	return buffer.Bytes()
}

func TestSupplementalSubtitleURLValidationAndRedirectGuard(t *testing.T) {
	for _, sample := range []struct{ provider, raw string }{
		{"xunlei", "https://subtitle.v.geilijiasu.com/path/file.srt"},
		{"xunlei", "https://subtitle.v.geilijiasu.com/path/archive.zip"},
		{"xunlei", "https://subtitle.v.geilijiasu.com/path/no-extension"},
		{"shooter", "https://www.shooter.cn/api/subapi.php?fetch=a&nonce=b"},
	} {
		if _, _, err := validateSupplementalSubtitleURL(sample.provider, sample.raw); err != nil {
			t.Fatalf("valid URL rejected: %s %v", sample.provider, err)
		}
	}
	for _, sample := range []struct{ provider, raw string }{
		{"xunlei", "http://subtitle.v.geilijiasu.com/path/file.srt"},
		{"xunlei", "https://example.com/file.srt"},
		{"xunlei", "https://subtitle.v.geilijiasu.com/file.rar"},
		{"shooter", "https://shooter.cn/api/subapi.php?fetch=a&nonce=b"},
		{"shooter", "https://www.shooter.cn/api/subapi.php?fetch=a"},
		{"shooter", "https://www.shooter.cn/redirect?fetch=a&nonce=b"},
	} {
		if _, _, err := validateSupplementalSubtitleURL(sample.provider, sample.raw); err == nil {
			t.Fatalf("invalid URL accepted: %s %s", sample.provider, sample.raw)
		}
	}

	p := newPublicSubtitleService()
	var requests atomic.Int32
	p.client.Transport = subtitleTransport(func(r *http.Request) (*http.Response, error) {
		requests.Add(1)
		return &http.Response{
			StatusCode: http.StatusFound, Header: http.Header{"Location": []string{"https://127.0.0.1/private"}},
			Body: io.NopCloser(strings.NewReader("")), Request: r,
		}, nil
	})
	_, _, err := p.fetchDownloadFromHost(context.Background(), "https://subtitle.v.geilijiasu.com/file.srt", "subtitle.v.geilijiasu.com")
	if err == nil || requests.Load() != 1 {
		t.Fatalf("redirect escaped provider host guard: err=%v requests=%d", err, requests.Load())
	}
}

func TestSupplementalSubtitleDownloadURLParserRejectsMalformedClientIDs(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	for _, id := range []string{`"1"`, `-1`, `null`} {
		w := send(t, s, http.MethodPost, "/api/subtitles/download", `{"provider":"xunlei","fileId":`+id+`}`)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("malformed id %s returned %d", id, w.Code)
		}
	}
}

func TestSupplementalSubtitleIDsKeepChineseScriptVariantsSeparate(t *testing.T) {
	p := newPublicSubtitleService()
	const rawURL = "https://subtitle.v.geilijiasu.com/archive.zip"
	simplified, ok := p.rememberSupplementalSubtitle("xunlei", rawURL, "movie.zip", "zh", "chi")
	if !ok {
		t.Fatal("expected simplified search result")
	}
	traditional, ok := p.rememberSupplementalSubtitle("xunlei", rawURL, "movie.zip", "zh", "zht")
	if !ok {
		t.Fatal("expected traditional search result")
	}
	if simplified.ID == traditional.ID {
		t.Fatal("script variants reused one opaque ID")
	}
	for _, sample := range []struct {
		id   uint64
		want string
	}{
		{simplified.ID, "chi"},
		{traditional.ID, "zht"},
	} {
		file, ok := p.supplementalSubtitle("xunlei", sample.id)
		if !ok || file.EncodingHint != sample.want {
			t.Fatalf("result id=%d hint=%q found=%t", sample.id, file.EncodingHint, ok)
		}
	}
}

func TestSupplementalSubtitleURLCanBeParsedByStandardURLRules(t *testing.T) {
	value := "https://www.shooter.cn/api/subapi.php?fetch=" + url.QueryEscape("a+b") + "&nonce=n"
	if _, _, err := validateSupplementalSubtitleURL("shooter", value); err != nil {
		t.Fatal(err)
	}
}

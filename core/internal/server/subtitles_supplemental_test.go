package server

import (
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

	product "tv.flick.local"
)

func TestSupplementalSubtitleSearchEnforcesMovieLanguageAndChineseTarget(t *testing.T) {
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		fmt.Fprint(w, `{"code":0,"data":[]}`)
	}))
	defer upstream.Close()

	for _, sample := range []struct {
		name, kind, original, languages string
	}{
		{"series", "tv", "en", "chi"},
		{"Chinese original", "movie", "zh-Hant", "chi"},
		{"unknown original", "movie", "", "chi"},
		{"English subtitles", "movie", "en", "eng"},
		{"no Chinese target", "movie", "fr", "fre"},
	} {
		t.Run(sample.name, func(t *testing.T) {
			s := New(product.Load(), "test", false, "")
			s.publicSubs.xunleiSearch = upstream.URL
			body := fmt.Sprintf(`{"provider":"xunlei","query":"Film","languages":%q,"subtitleContext":{"kind":%q,"originalLanguage":%q,"title":"Film"}}`,
				sample.languages, sample.kind, sample.original)
			w := send(t, s, http.MethodPost, "/api/subtitles/search", body)
			if w.Code != http.StatusBadRequest {
				t.Fatalf("status=%d body=%s", w.Code, w.Body.String())
			}
		})
	}
	if calls.Load() != 0 {
		t.Fatalf("ineligible requests reached upstream: %d", calls.Load())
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
	if requests.Load() != 1 || len(result.Items) != 1 || result.MatchMode != "title" {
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
			Language     string `json:"language"`
			LanguageName string `json:"languageLabel"`
			URL          string `json:"url"`
		} `json:"items"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if requests.Load() != 1 || len(result.Items) != 1 {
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
	if _, exists := s.publicSubs.supplementalSubtitle("xunlei", first.ID); !exists {
		t.Fatal("registered source URL was not found by provider/id")
	}
	var requested atomic.Int32
	s.publicSubs.client.Transport = subtitleTransport(func(r *http.Request) (*http.Response, error) {
		requested.Add(1)
		if r.URL.Host != "subtitle.v.geilijiasu.com" || !strings.HasSuffix(r.URL.Path, "/test.srt") {
			t.Errorf("unexpected download target: %s", r.URL)
		}
		return &http.Response{
			StatusCode: http.StatusOK, Header: make(http.Header),
			Body:    io.NopCloser(strings.NewReader(downloadableSubtitle)),
			Request: r,
		}, nil
	})
	body := fmt.Sprintf(`{"provider":"xunlei","fileId":%d,"url":"https://127.0.0.1/private"}`, first.ID)
	w := send(t, s, http.MethodPost, "/api/subtitles/download", body)
	if w.Code != http.StatusOK || requested.Load() != 1 || !strings.Contains(w.Body.String(), "Hello, everyone.") {
		t.Fatalf("status=%d requests=%d body=%s", w.Code, requested.Load(), w.Body.String())
	}
	if w := send(t, s, http.MethodPost, "/api/subtitles/download", fmt.Sprintf(`{"provider":"shooter","fileId":%d}`, first.ID)); w.Code != http.StatusNotFound {
		t.Fatalf("provider-scoped ID was accepted by another source: %d %s", w.Code, w.Body.String())
	}
}

func TestSupplementalSubtitleURLValidationAndRedirectGuard(t *testing.T) {
	for _, sample := range []struct{ provider, raw string }{
		{"xunlei", "https://subtitle.v.geilijiasu.com/path/file.srt"},
		{"shooter", "https://www.shooter.cn/api/subapi.php?fetch=a&nonce=b"},
	} {
		if _, _, err := validateSupplementalSubtitleURL(sample.provider, sample.raw); err != nil {
			t.Fatalf("valid URL rejected: %s %v", sample.provider, err)
		}
	}
	for _, sample := range []struct{ provider, raw string }{
		{"xunlei", "http://subtitle.v.geilijiasu.com/path/file.srt"},
		{"xunlei", "https://example.com/file.srt"},
		{"xunlei", "https://subtitle.v.geilijiasu.com/file.zip"},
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

func TestSupplementalSubtitleURLCanBeParsedByStandardURLRules(t *testing.T) {
	value := "https://www.shooter.cn/api/subapi.php?fetch=" + url.QueryEscape("a+b") + "&nonce=n"
	if _, _, err := validateSupplementalSubtitleURL("shooter", value); err != nil {
		t.Fatal(err)
	}
}

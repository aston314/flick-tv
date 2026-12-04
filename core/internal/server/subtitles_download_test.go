package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	product "tv.flick.local"
)

const downloadableSubtitle = "1\n00:00:01,000 --> 00:00:03,000\nHello, everyone.\n"

type subtitleTransport func(*http.Request) (*http.Response, error)

func (f subtitleTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestSubtitleDownloadRetriesTransientFailuresOnce(t *testing.T) {
	for _, code := range []int{408, 503, 0} {
		t.Run(fmt.Sprint(code), func(t *testing.T) {
			var calls atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if calls.Add(1) == 1 {
					w.WriteHeader(code)
					return
				}
				fmt.Fprint(w, downloadableSubtitle)
			}))
			defer upstream.Close()
			s := New(product.Load(), "test", false, "")
			s.publicSubs.download = upstream.URL + "/"
			if code == 0 {
				transport := http.DefaultTransport
				s.publicSubs.client.Transport = subtitleTransport(func(r *http.Request) (*http.Response, error) {
					if calls.CompareAndSwap(0, 1) {
						return nil, context.DeadlineExceeded
					}
					return transport.RoundTrip(r)
				})
			}
			result := send(t, s, "POST", "/api/subtitles/download", `{"fileId":42,"language":"en"}`)
			var value map[string]interface{}
			json.Unmarshal(result.Body.Bytes(), &value)
			if result.Code != 200 || calls.Load() != 2 || value["downloadAttempts"] != float64(2) {
				t.Fatal(result.Code, value, calls.Load())
			}
			if s.publicSubs.client.Timeout != 15*time.Second {
				t.Fatal("download mutated the search timeout")
			}
		})
	}
}

func TestSubtitleDownloadPermanentFailureAndRateLimitAreSpecificAndNotRepeated(t *testing.T) {
	for _, code := range []int{403, 404, 429, 200} {
		t.Run(fmt.Sprint(code), func(t *testing.T) {
			var calls atomic.Int32
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				if code == 429 {
					w.Header().Set("Retry-After", "60")
				}
				w.WriteHeader(code)
				fmt.Fprint(w, "<html>private upstream response</html>")
			}))
			defer upstream.Close()
			s := New(product.Load(), "test", false, "")
			s.publicSubs.download = upstream.URL + "/"
			result := send(t, s, "POST", "/api/subtitles/download", `{"fileId":42}`)
			if calls.Load() != 1 || result.Code == 200 {
				t.Fatal(calls.Load(), result.Code)
			}
			if !strings.Contains(result.Body.String(), `"code":"subtitle_`) || strings.Contains(result.Body.String(), "private upstream") {
				t.Fatal(result.Body.String())
			}
			if code == 429 && (result.Code != 429 || result.Header().Get("Retry-After") != "60") {
				t.Fatal(result.Code, result.Header())
			}
		})
	}
}

func TestSubtitleDownloadOtherFilesProceedAndSameFileReusesCache(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	var calls atomic.Int32
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.URL.Path == "/42.srt" {
			close(entered)
			<-release
		}
		fmt.Fprint(w, downloadableSubtitle)
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.publicSubs.download = upstream.URL + "/"
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	first, duplicate, other := make(chan *httptest.ResponseRecorder, 1), make(chan *httptest.ResponseRecorder, 1), make(chan *httptest.ResponseRecorder, 1)
	go func() { first <- send(t, s, "POST", "/api/subtitles/download", `{"fileId":42}`) }()
	<-entered
	go func() { duplicate <- send(t, s, "POST", "/api/subtitles/download", `{"fileId":42}`) }()
	go func() { other <- send(t, s, "POST", "/api/subtitles/download", `{"fileId":43}`) }()
	select {
	case result := <-other:
		if result.Code != 200 {
			t.Error(result.Code)
		}
	case <-time.After(2 * time.Second):
		t.Error("unrelated file blocked behind slow download")
	}
	close(release)
	if a, b := <-first, <-duplicate; a.Code != 200 || b.Code != 200 || !strings.Contains(b.Body.String(), `"cached":true`) {
		t.Fatal(a.Code, b.Code, b.Body.String())
	}
	if calls.Load() != 2 {
		t.Fatal("same file downloaded repeatedly", calls.Load())
	}
}

func TestSubtitleDownloadCancelledWaitAndTimeoutClassification(t *testing.T) {
	p := newPublicSubtitleService()
	unlock, err := p.lockDownload(context.Background(), 42)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = p.lockDownload(ctx, 42); err != context.Canceled {
		t.Fatal(err)
	}
	unlock()
	if len(p.downloads) != 0 {
		t.Fatal("file flight retained")
	}
	w := httptest.NewRecorder()
	subtitleDownloadError(w, subtitleNetworkError(context.DeadlineExceeded), 2)
	if w.Code != 504 || !strings.Contains(w.Body.String(), `"code":"subtitle_timeout"`) {
		t.Fatal(w.Code, w.Body.String())
	}
}

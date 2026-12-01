package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	product "tv.flick.local"
	"tv.flick.local/core/internal/passivesubs"
)

func TestIndependentCacheSubtitleService(t *testing.T) {
	b, err := os.ReadFile("../passivesubs/testdata/text-tracks.mkv")
	if err != nil {
		t.Fatal(err)
	}
	var mu sync.Mutex
	generation := "session-one"
	active := true
	miss := false
	reads := 0
	cache := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if !active {
			http.NotFound(w, r)
			return
		}
		switch r.URL.Path {
		case "/cache/ranges":
			writeJSON(w, 200, map[string]any{"session": generation, "file_size": len(b), "ranges": []passivesubs.Range{{Start: 0, End: int64(len(b))}}})
		case "/cache/read":
			reads++
			if miss || r.URL.Query().Get("session") != generation {
				http.NotFound(w, r)
				return
			}
			at, _ := strconv.Atoi(r.URL.Query().Get("offset"))
			n, _ := strconv.Atoi(r.URL.Query().Get("len"))
			if n <= 0 || at < 0 || at+n > len(b) {
				t.Error("bad passive bounds")
				http.Error(w, "invalid", 400)
				return
			}
			w.Write(b[at : at+n])
		default:
			t.Errorf("subtitle service attempted media/noncache access: %s", r.URL.Path)
			http.Error(w, "forbidden", 500)
		}
	}))
	defer cache.Close()
	s := New(product.Load(), "test", false, cache.URL)
	query := "/api/subtitles/embedded?hash=" + strings.Repeat("a", 40) + "&id=0&track=2&position=1"
	var got struct {
		State, DocumentID string
		Revision          uint64
		Unchanged         bool
		Tracks            []passivesubs.Track
		Cues              []passivesubs.Cue
	}
	call := func() {
		t.Helper()
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, httptest.NewRequest("GET", query, nil))
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &got) != nil {
			t.Fatal(rec.Code, rec.Body.String())
		}
	}
	mu.Lock()
	miss = true
	mu.Unlock()
	call()
	if got.State != "waiting-header" || len(got.Cues) != 0 {
		t.Fatal(got)
	}
	mu.Lock()
	miss = false
	mu.Unlock()
	s.passive.last = time.Time{}
	call()
	if got.State != "ready" || len(got.Tracks) != 2 || len(got.Cues) != 3 || got.Cues[0].Start != 1.125 || got.Cues[0].End != 3.75 {
		t.Fatal(got)
	}
	old := got.DocumentID
	recUnchanged := httptest.NewRecorder()
	s.ServeHTTP(recUnchanged, httptest.NewRequest("GET", query+"&documentId="+url.QueryEscape(old)+"&revision="+strconv.FormatUint(got.Revision, 10), nil))
	var unchanged struct {
		Unchanged bool
		Cues      []passivesubs.Cue
	}
	if json.Unmarshal(recUnchanged.Body.Bytes(), &unchanged) != nil || !unchanged.Unchanged || len(unchanged.Cues) != 0 {
		t.Fatal("unchanged cue store was retransmitted", recUnchanged.Body.String())
	}
	mu.Lock()
	before := reads
	mu.Unlock()
	call()
	mu.Lock()
	after := reads
	mu.Unlock()
	if before != after {
		t.Fatal("poll throttling did not prevent duplicate scans")
	}
	mu.Lock()
	generation = "session-two"
	miss = true
	mu.Unlock()
	call()
	if old == got.DocumentID || len(got.Cues) != 0 {
		t.Fatal("old session cues leaked", got)
	}
	// Late close of a previous player cannot clear a newly started session.
	rec := httptest.NewRecorder()
	s.ServeHTTP(rec, httptest.NewRequest("DELETE", "/api/subtitles/embedded?documentId="+url.QueryEscape(old), nil))
	if s.passive.extractor == nil {
		t.Fatal("stale release cleared current session")
	}
	rec = httptest.NewRecorder()
	s.ServeHTTP(rec, httptest.NewRequest("DELETE", "/api/subtitles/embedded?documentId="+url.QueryEscape(got.DocumentID), nil))
	if s.passive.extractor != nil {
		t.Fatal("close retained subtitle session")
	}
	mu.Lock()
	active = false
	mu.Unlock()
	call()
	if got.State != "inactive" || s.passive.extractor != nil {
		t.Fatal("inactive session")
	}
}

func TestPassiveCacheHTTPRedirectAndPartialResponseAreRejected(t *testing.T) {
	for _, mode := range []string{"redirect", "short"} {
		t.Run(mode, func(t *testing.T) {
			cache := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path == "/cache/ranges" {
					writeJSON(w, 200, map[string]any{"session": "s", "file_size": 100, "ranges": []passivesubs.Range{{Start: 0, End: 100}}})
					return
				}
				if r.URL.Path != "/cache/read" {
					t.Error("followed redirect into media reader")
					http.Error(w, "forbidden", 500)
					return
				}
				if mode == "redirect" {
					http.Redirect(w, r, "/media", 307)
				} else {
					w.Write([]byte{1})
				}
			}))
			defer cache.Close()
			s := New(product.Load(), "test", false, cache.URL)
			rec := httptest.NewRecorder()
			s.ServeHTTP(rec, httptest.NewRequest("GET", "/api/subtitles/embedded?hash="+strings.Repeat("a", 40)+"&id=0&track=1", nil))
			if rec.Code != 200 || !strings.Contains(rec.Body.String(), "waiting-header") {
				t.Fatal(rec.Code, rec.Body.String())
			}
		})
	}
}

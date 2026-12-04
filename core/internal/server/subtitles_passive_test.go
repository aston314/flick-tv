package server

import (
	"bytes"
	"encoding/json"
	"fmt"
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

func TestPlaybackOwnersReleaseRepeatedEpisodesAndRejectLateReads(t *testing.T) {
	b, err := os.ReadFile("../passivesubs/testdata/text-tracks.mkv")
	if err != nil {
		t.Fatal(err)
	}
	cache := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/cache/ranges" {
			writeJSON(w, 200, map[string]any{"session": "same-cache-generation", "file_size": len(b), "ranges": []passivesubs.Range{{Start: 0, End: int64(len(b))}}})
			return
		}
		at, _ := strconv.Atoi(r.URL.Query().Get("offset"))
		n, _ := strconv.Atoi(r.URL.Query().Get("len"))
		w.Write(b[at : at+n])
	}))
	defer cache.Close()
	s := New(product.Load(), "test", false, cache.URL)
	base := "/api/subtitles/embedded?hash=" + strings.Repeat("a", 40) + "&id=0&track=2"
	call := func(method, owner, doc string) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, httptest.NewRequest(method, base+"&owner="+owner+"&documentId="+url.QueryEscape(doc), nil))
		return rec
	}
	var doc string
	for i := 0; i < 80; i++ {
		owner := fmt.Sprintf("playback-%d", i)
		rec := call("GET", owner, "")
		var result struct{ DocumentID string }
		json.Unmarshal(rec.Body.Bytes(), &result)
		if rec.Code != 200 || s.passive.extractor == nil {
			t.Fatal(rec.Code, rec.Body.String())
		}
		doc = result.DocumentID
		if i > 0 {
			previous := fmt.Sprintf("playback-%d", i-1)
			current := s.passive.extractor
			call("DELETE", previous, doc)
			if s.passive.extractor != current {
				t.Fatal("late cleanup cleared same-file new owner")
			}
			if late := call("GET", previous, doc); late.Code != 409 {
				t.Fatal("old owner resumed scanning", late.Code)
			}
		}
		call("DELETE", owner, doc)
		if s.passive.extractor != nil || s.passive.key != "" || s.passive.session != "" || s.passive.owner != "" {
			t.Fatal("episode retained parser/source state")
		}
		if len(s.passive.retired) > 64 {
			t.Fatal("closed owner history grew unbounded")
		}
	}
	call("DELETE", "cancelled-before-first-poll", "")
	if rec := call("GET", "cancelled-before-first-poll", ""); rec.Code != 409 {
		t.Fatal("late initial request restarted work")
	}
}

func TestPassiveHTTPSubtitleCompletesAfterPrefixEviction(t *testing.T) {
	b, err := os.ReadFile("../passivesubs/testdata/text-tracks.mkv")
	if err != nil {
		t.Fatal(err)
	}
	cut := int64(bytes.Index(b, []byte("First caption")) + 5)
	if cut <= 5 {
		t.Fatal("missing fixture caption")
	}
	var mu sync.Mutex
	ranges := []passivesubs.Range{{Start: 0, End: cut}}
	cache := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		switch r.URL.Path {
		case "/cache/ranges":
			writeJSON(w, 200, map[string]any{"session": "same-generation", "file_size": len(b), "ranges": ranges})
		case "/cache/read":
			at, _ := strconv.ParseInt(r.URL.Query().Get("offset"), 10, 64)
			n, _ := strconv.ParseInt(r.URL.Query().Get("len"), 10, 64)
			found := false
			for _, available := range ranges {
				if at >= available.Start && n > 0 && at+n <= available.End {
					found = true
					break
				}
			}
			if !found {
				t.Errorf("requested evicted/unavailable bytes %d+%d in %v", at, n, ranges)
				http.NotFound(w, r)
				return
			}
			w.Write(b[at : at+n])
		default:
			t.Errorf("unexpected noncache endpoint %s", r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	defer cache.Close()
	s := New(product.Load(), "test", false, cache.URL)
	var result struct {
		Cues    []passivesubs.Cue
		Pending passivesubs.PendingStats
	}
	call := func() {
		t.Helper()
		rec := httptest.NewRecorder()
		s.ServeHTTP(rec, httptest.NewRequest("GET", "/api/subtitles/embedded?hash="+strings.Repeat("a", 40)+"&id=0&track=2&position=1", nil))
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &result) != nil {
			t.Fatal(rec.Code, rec.Body.String())
		}
	}
	call()
	if len(result.Cues) != 0 || result.Pending.Bytes == 0 {
		t.Fatal("prefix was not retained", result)
	}
	mu.Lock()
	ranges = []passivesubs.Range{{Start: cut, End: int64(len(b))}}
	mu.Unlock()
	s.passive.last = time.Now().Add(-time.Second)
	call()
	if len(result.Cues) != 3 || result.Cues[0].Text != "First caption" || result.Cues[0].Start != 1.125 || result.Cues[0].End != 3.75 {
		t.Fatal("HTTP path lost the split cue", result)
	}
}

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
		Pending           passivesubs.PendingStats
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
	if got.Pending.LimitBytes != 2<<20 || got.Pending.TTLSeconds != 60 || got.Pending.PeakBytes == 0 || got.Pending.Bytes > got.Pending.LimitBytes {
		t.Fatal("missing/broken pending diagnostics", got.Pending)
	}
	localized := httptest.NewRecorder()
	s.ServeHTTP(localized, httptest.NewRequest("GET", query+"&locale=en", nil))
	var english struct {
		DocumentID string
		Tracks     []passivesubs.Track
		Cues       []passivesubs.Cue
	}
	if json.Unmarshal(localized.Body.Bytes(), &english) != nil || english.DocumentID != got.DocumentID || len(english.Tracks) != 2 || english.Tracks[0].LangBCP47 != "en" || english.Tracks[0].LangName != "English" || english.Tracks[0].TrackID != 2 || len(english.Cues) != 3 {
		t.Fatal("locale changed subtitle identity", localized.Body.String())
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
	if got.Pending.PeakBytes != 0 || got.Pending.Bytes != 0 {
		t.Fatal("fragment state crossed cache generations", got.Pending)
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

func TestUrgentPassiveScanBypassesThrottleButCoalescesRepeatedWakeups(t *testing.T) {
	b, err := os.ReadFile("../passivesubs/testdata/text-tracks.mkv")
	if err != nil {
		t.Fatal(err)
	}
	cache := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/cache/ranges" {
			writeJSON(w, 200, map[string]any{"session": "wake-test", "file_size": len(b), "ranges": []passivesubs.Range{{Start: 0, End: int64(len(b))}}})
			return
		}
		off, _ := strconv.Atoi(r.URL.Query().Get("offset"))
		n, _ := strconv.Atoi(r.URL.Query().Get("len"))
		w.Write(b[off : off+n])
	}))
	defer cache.Close()
	s := New(product.Load(), "wake", false, cache.URL)
	base := "/api/subtitles/embedded?hash=" + strings.Repeat("a", 40) + "&id=0&track=2&owner=wake"
	call := func(extra string) struct {
		Scan struct {
			Sequence  uint64
			Performed bool
		}
	} {
		t.Helper()
		r := httptest.NewRecorder()
		s.ServeHTTP(r, httptest.NewRequest("GET", base+extra, nil))
		var result struct {
			Scan struct {
				Sequence  uint64
				Performed bool
			}
		}
		if r.Code != 200 || json.Unmarshal(r.Body.Bytes(), &result) != nil {
			t.Fatal(r.Code, r.Body.String())
		}
		return result
	}
	first := call("")
	regular := call("")
	urgent := call("&urgent=1")
	again := call("&urgent=1")
	if !first.Scan.Performed || regular.Scan.Performed || !urgent.Scan.Performed || again.Scan.Performed || urgent.Scan.Sequence != first.Scan.Sequence+1 || again.Scan.Sequence != urgent.Scan.Sequence {
		t.Fatal(first, regular, urgent, again)
	}
}

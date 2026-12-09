package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestPlaybackSourceSnapshotSurvivesRestartAndProgressOnlyUpdates(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "source-history", false, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	for _, row := range []struct{ id, source string }{
		{strings.Repeat("a", 40) + ":2", `{"type":"torrent","quality":"2160p","sizeBytes":8589934592,"release":"WEB-DL","group":"NTb"}`},
		{"online-movie-42", `{"type":"online","provider":"Hexa","line":"Alpha"}`},
	} {
		body := `{"id":"` + row.id + `","title":"Film","position":20,"duration":100,"subtitleContext":{"kind":"movie","tmdbId":42},"playbackSource":` + row.source + `}`
		if w := send(t, s, "PUT", "/api/history", body); w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
		if w := send(t, s, "PUT", "/api/history", `{"id":"`+row.id+`","position":30,"duration":100,"subtitleContext":{"kind":"movie","tmdbId":42}}`); w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	restarted := New(product.Load(), "source-history-restart", false, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	w := send(t, restarted, "GET", "/api/library", "")
	var result struct {
		Items []struct {
			PlaybackSource *playbackSource `json:"playbackSource"`
			Position       float64         `json:"position"`
		} `json:"items"`
	}
	if json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Items) != 2 {
		t.Fatal(w.Body.String())
	}
	for _, item := range result.Items {
		if item.Position != 30 || item.PlaybackSource == nil {
			t.Fatal(w.Body.String())
		}
		if item.PlaybackSource.Type == "online" && item.PlaybackSource.Line != "Alpha" ||
			item.PlaybackSource.Type == "torrent" && item.PlaybackSource.SizeBytes != 8589934592 {
			t.Fatal(w.Body.String())
		}
	}
}

func TestLibraryExposesKnownFileFactsWithoutStartingOrInspectingMedia(t *testing.T) {
	requests := 0
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests++
		if r.URL.Path != "/v1/library" || r.Method != http.MethodGet {
			t.Errorf("unexpected media request: %s %s", r.Method, r.URL.Path)
		}
		writeJSON(w, 200, map[string]interface{}{"items": []map[string]interface{}{
			{"id": "hash:2", "torrentId": "hash", "filename": "Film.1080p.mkv", "sizeBytes": 2147483648},
		}})
	}))
	defer engine.Close()
	s := New(product.Load(), "source-library", false, engine.URL)
	w := send(t, s, "GET", "/api/library", "")
	if w.Code != 200 || requests != 1 || !strings.Contains(w.Body.String(), `"sizeBytes":2147483648`) || !strings.Contains(w.Body.String(), `"filename":"Film.1080p.mkv"`) {
		t.Fatal(w.Code, w.Body.String(), requests)
	}
}

func TestPlaybackSourceRejectsInvalidSnapshotsAndDoesNotRetainURLs(t *testing.T) {
	s := New(product.Load(), "source-validation", true, "")
	for _, source := range []string{
		`{"type":"file"}`, `{"type":"torrent","sizeBytes":-1}`, `{"type":"torrent","sizeBytes":9007199254740992}`,
		`{"type":"online","line":"line\nbreak"}`, `{"type":"online","provider":"` + strings.Repeat("x", 121) + `"}`,
	} {
		w := send(t, s, "PUT", "/api/history", `{"id":"sintel","position":2,"duration":6,"playbackSource":`+source+`}`)
		if w.Code != 400 {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	w := send(t, s, "PUT", "/api/history", `{"id":"sintel","position":2,"duration":6,"playbackSource":{"type":"online","provider":"Hexa","line":"Alpha","source":"https://private.test/token","headers":{"Authorization":"secret"}}}`)
	if w.Code != 200 || strings.Contains(w.Body.String(), "private.test") || strings.Contains(w.Body.String(), "secret") {
		t.Fatal(w.Code, w.Body.String())
	}
}

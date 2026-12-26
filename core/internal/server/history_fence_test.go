package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	product "tv.flick.local"
)

const testHistoryWriter = "1234567890abcdef1234567890abcdef"

func historyWrite(t *testing.T, s *Server, id string, sequence uint64, position int) *httptest.ResponseRecorder {
	t.Helper()
	return send(t, s, http.MethodPut, "/api/history", fmt.Sprintf(`{"id":%q,"title":"test","position":%d,"duration":100,"clientWriter":%q,"clientSequence":%d}`, id, position, testHistoryWriter, sequence))
}

func TestHistoryWriterNewerSequenceAndDeletionFenceSurviveRestart(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "first", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if w := historyWrite(t, s, "target", 11, 44); w.Code != http.StatusOK {
		t.Fatal(w.Code, w.Body.String())
	}
	// Equal sequence acknowledgement is idempotent; earlier requests cannot rewind a newer checkpoint.
	for _, seq := range []uint64{10, 11} {
		w := historyWrite(t, s, "target", seq, 1)
		if w.Code != http.StatusOK || s.state.History["target"].Position != 44 {
			t.Fatalf("old write changed progress: %d %s", w.Code, w.Body.String())
		}
	}
	w := send(t, s, http.MethodPost, "/api/library/remove", fmt.Sprintf(`{"collection":"history","ids":["target"],"historyWriter":%q,"historyCutoff":12}`, testHistoryWriter))
	if w.Code != http.StatusOK {
		t.Fatal(w.Code, w.Body.String())
	}
	// An old in-flight request arriving after acknowledged deletion must not recreate it.
	if w = historyWrite(t, s, "target", 12, 90); w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), "history_fenced") {
		t.Fatal(w.Code, w.Body.String())
	}
	restarted := New(product.Load(), "second", true, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if w = historyWrite(t, restarted, "target", 11, 44); w.Code != http.StatusConflict {
		t.Fatal("old journal replay resurrected canceled history", w.Code, w.Body.String())
	}
	if _, exists := restarted.state.History["target"]; exists {
		t.Fatal("deleted history resurrected")
	}
	// Unrelated pending records are re-sequenced before deletion, and new legitimate rewatch is allowed.
	if w := historyWrite(t, restarted, "other", 13, 9); w.Code != http.StatusOK {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := historyWrite(t, restarted, "target", 14, 3); w.Code != http.StatusOK || restarted.state.History["target"].Position != 3 {
		t.Fatal(w.Code, w.Body.String())
	}
}

func TestTorrentHistoryFenceRollsBackOnEngineRejectsAndPersistsOnSuccess(t *testing.T) {
	hash := strings.Repeat("a", 40)
	var fail atomic.Bool
	fail.Store(true)
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload map[string]json.RawMessage
		if err := json.NewDecoder(r.Body).Decode(&payload); err != nil || len(payload) != 1 || payload["ids"] == nil {
			t.Errorf("unexpected engine payload: %v %v", payload, err)
		}
		if fail.Load() {
			http.Error(w, "engine unavailable", http.StatusBadGateway)
			return
		}
		writeJSON(w, http.StatusOK, map[string]int{"removed": 1})
	}))
	defer engine.Close()
	s := New(product.Load(), "torrent", false, engine.URL)
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	if w := historyWrite(t, s, hash+":2", 5, 20); w.Code != http.StatusOK {
		t.Fatal(w.Code, w.Body.String())
	}
	body := fmt.Sprintf(`{"ids":[%q],"historyWriter":%q,"historyCutoff":8}`, hash, testHistoryWriter)
	if w := send(t, s, http.MethodPost, "/api/torrent/remove", body); w.Code != http.StatusBadGateway {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := historyWrite(t, s, hash+":2", 6, 33); w.Code != http.StatusOK || s.state.History[hash+":2"].Position != 33 {
		t.Fatal("failed delete lost pending history", w.Code, w.Body.String())
	}
	fail.Store(false)
	if w := send(t, s, http.MethodPost, "/api/torrent/remove", body); w.Code != http.StatusOK {
		t.Fatal(w.Code, w.Body.String())
	}
	if w := historyWrite(t, s, hash+":2", 7, 88); w.Code != http.StatusConflict {
		t.Fatal("late history recreated deleted torrent", w.Code, w.Body.String())
	}
	if _, exists := s.state.History[hash+":2"]; exists {
		t.Fatal("removed history remained")
	}
}

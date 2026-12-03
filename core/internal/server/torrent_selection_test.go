package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestReselectHiddenTorrentRestoresOnlySelectedFileAcrossRestart(t *testing.T) {
	hash := strings.Repeat("a", 40)
	selectedID, siblingID, unrelatedID := hash+":0", hash+":2", strings.Repeat("b", 40)+":0"
	engineResult := map[string]interface{}{
		"infohash": hash, "name": "Sintel", "cache_mode": "ram",
		"files": []map[string]interface{}{
			{"index": 0, "path": "Sintel.mkv", "selected": true},
			{"index": 2, "path": "Extra.mkv", "selected": false},
		},
	}
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v1/torrents/resolve", "/v1/torrents":
			if r.Method != "POST" {
				t.Error("unexpected selection method", r.Method)
			}
			writeJSON(w, 200, engineResult)
		case "/v1/library":
			items := make([]map[string]interface{}, 0)
			for _, id := range []string{selectedID, siblingID, unrelatedID} {
				items = append(items, map[string]interface{}{"id": id, "torrentId": strings.Split(id, ":")[0], "index": map[string]int{selectedID: 0, siblingID: 2, unrelatedID: 0}[id]})
			}
			writeJSON(w, 200, map[string]interface{}{"items": items})
		default:
			http.NotFound(w, r)
		}
	}))
	defer engine.Close()
	dir := t.TempDir()
	s := New(product.Load(), "reselect", false, engine.URL)
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if w := send(t, s, "PUT", "/api/history", `{"id":"`+selectedID+`","title":"Sintel","position":5,"duration":100}`); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	removal, _ := json.Marshal(libraryRemoveRequest{Collection: "media", IDs: []string{selectedID, siblingID, unrelatedID}})
	if w := send(t, s, "POST", "/api/library/remove", string(removal)); w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	assertVisible := func(server *Server, expected ...string) {
		t.Helper()
		w := send(t, server, "GET", "/api/library", "")
		var result struct {
			Items []struct {
				ID string `json:"id"`
			} `json:"items"`
		}
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil || len(result.Items) != len(expected) {
			t.Fatalf("wrong visible selection: %d %s", w.Code, w.Body.String())
		}
		for i, id := range expected {
			if result.Items[i].ID != id {
				t.Fatal("unrelated deleted media was restored", result.Items[i].ID)
			}
		}
	}
	assertVisible(s)
	// Browsing/metadata resolution is not authorization to restore a deletion.
	if w := send(t, s, "POST", "/api/torrent/resolve", `{"input":"magnet:test"}`); w.Code != 200 {
		t.Fatal(w.Code)
	}
	assertVisible(s)
	w := send(t, s, "POST", "/api/torrent/start", `{"input":"magnet:test","files":[0]}`)
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"cache_mode":"ram"`) {
		t.Fatal("accepted engine response changed", w.Code, w.Body.String())
	}
	assertVisible(s, selectedID)
	if _, exists := s.state.History[selectedID]; exists {
		t.Fatal("deleted watch history was resurrected")
	}
	restarted := New(product.Load(), "reselected-restart", false, engine.URL)
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	assertVisible(restarted, selectedID)
}

func TestTorrentSelectionFailureDoesNotRestoreHiddenMedia(t *testing.T) {
	hash := strings.Repeat("c", 40)
	for _, tc := range []struct {
		name   string
		status int
		body   string
		want   int
	}{
		{"engine rejects", 502, `{"error":"no peers"}`, 502},
		{"malformed result", 200, `broken`, 502},
		{"missing hash", 200, `{"files":[{"index":0,"selected":true}]}`, 502},
		{"no selected files", 200, `{"infohash":"` + hash + `","files":[{"index":0,"selected":false}]}`, 502},
	} {
		t.Run(tc.name, func(t *testing.T) {
			engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			defer engine.Close()
			s := New(product.Load(), tc.name, false, engine.URL)
			s.state.HiddenMedia[hash+":0"] = true
			w := send(t, s, "POST", "/api/torrent/start", `{"input":"magnet:test","files":[0]}`)
			if w.Code != tc.want || !s.state.HiddenMedia[hash+":0"] {
				t.Fatal("failed selection changed deletion", w.Code, w.Body.String())
			}
		})
	}
}

func TestTorrentSelectionRollsBackIfRestoredStateCannotBeSaved(t *testing.T) {
	hash := strings.Repeat("d", 40)
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]interface{}{"infohash": hash, "files": []map[string]interface{}{{"index": 0, "selected": true}}})
	}))
	defer engine.Close()
	s := New(product.Load(), "restore-save-failed", false, engine.URL)
	s.state.HiddenMedia[hash+":0"] = true
	s.state.HiddenMedia[hash+":1"] = true
	s.stateDir = filepath.Join(t.TempDir(), "not-a-directory")
	if err := os.WriteFile(s.stateDir, []byte("blocked"), 0600); err != nil {
		t.Fatal(err)
	}
	w := send(t, s, "POST", "/api/torrent/start", `{"input":"magnet:test","files":[0]}`)
	if w.Code != 500 || !s.state.HiddenMedia[hash+":0"] || !s.state.HiddenMedia[hash+":1"] {
		t.Fatal("save failure did not preserve deletions", w.Code, w.Body.String())
	}
}

func TestFixtureSelectionRestoresOnlyTheExplicitlySelectedVideo(t *testing.T) {
	s := New(product.Load(), "fixture-reselect", true, "")
	if err := s.OpenState(t.TempDir()); err != nil {
		t.Fatal(err)
	}
	s.state.HiddenMedia["fixture-sintel:5"] = true
	s.state.HiddenMedia["sintel"] = true
	w := send(t, s, "POST", "/api/torrent/start", `{"input":"magnet:test","files":[5]}`)
	if w.Code != 200 || s.state.HiddenMedia["fixture-sintel:5"] || !s.state.HiddenMedia["sintel"] {
		t.Fatal("fixture selection did not match the real restore contract", w.Code)
	}
}

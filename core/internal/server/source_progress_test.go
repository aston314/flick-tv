package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestSourceProgressUsesExactHashAndPreservesEpisodeIdentityWithoutEngineReads(t *testing.T) {
	calls := 0
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { calls++; http.Error(w, "unexpected request", 500) }))
	defer engine.Close()
	s := New(product.Load(), "progress", false, engine.URL)
	a, b, c := strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("c", 40)
	for _, entry := range []HistoryEntry{
		{ID: a + ":1", Position: 600, Duration: 1200, UpdatedAt: 1, SubtitleContext: &subtitleIdentity{Kind: "tv", TMDBID: 42, Season: 2, Episode: 4}},
		{ID: a + ":2", Position: 900, Duration: 1200, UpdatedAt: 2, SubtitleContext: &subtitleIdentity{Kind: "tv", TMDBID: 42, Season: 2, Episode: 5}},
		{ID: b + ":0", Position: 300, Duration: 1200, Completed: true, UpdatedAt: 3, SubtitleContext: &subtitleIdentity{Kind: "tv", TMDBID: 42, Season: 2, Episode: 5}},
		{ID: c + ":0", Position: 500, Duration: 1200, SubtitleContext: &subtitleIdentity{Kind: "tv", TMDBID: 99}},
		{ID: a + ":3", Position: 200, Duration: 1200},
	} {
		s.state.History[entry.ID] = entry
	}
	s.state.HiddenMedia[a+":3"] = true
	body, _ := json.Marshal(map[string]interface{}{"kind": "tv", "tmdbId": 42, "hashes": []string{strings.ToUpper(a), b, c}})
	w := send(t, s, "POST", "/api/catalog/source-progress", string(body))
	var response struct {
		Items map[string][]sourcePlaybackProgress `json:"items"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if w.Code != 200 || len(response.Items[a]) != 2 || response.Items[a][0].Episode != 5 || response.Items[a][0].Progress != .75 || response.Items[b][0].Progress != 1 || len(response.Items[c]) != 0 || calls != 0 {
		t.Fatalf("%d %+v calls=%d", w.Code, response, calls)
	}
	if len(s.state.History) != 5 {
		t.Fatal("read changed history")
	}
}

func TestSourceProgressRejectsInvalidRequestsAndClearedRecordsDisappear(t *testing.T) {
	s := New(product.Load(), "progress", false, "")
	for _, body := range []string{`{}`, `{"kind":"tv","tmdbId":1,"hashes":["bad"]}`, `{"kind":"person","tmdbId":1,"hashes":[]}`} {
		if w := send(t, s, "POST", "/api/catalog/source-progress", body); w.Code != 400 {
			t.Fatalf("accepted %s", body)
		}
	}
	if w := send(t, s, "GET", "/api/catalog/source-progress", ""); w.Code != 405 {
		t.Fatal(w.Code)
	}
	hash := strings.Repeat("a", 40)
	s.state.History[hash+":0"] = HistoryEntry{ID: hash + ":0", Position: 20, Duration: 100}
	if w := send(t, s, "POST", "/api/library/remove", `{"collection":"history","ids":["`+hash+`:0"]}`); w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	w := send(t, s, "POST", "/api/catalog/source-progress", `{"kind":"movie","tmdbId":1,"hashes":["`+hash+`"]}`)
	if w.Code != 200 || strings.Contains(w.Body.String(), "fileId") {
		t.Fatal(w.Body.String())
	}
}

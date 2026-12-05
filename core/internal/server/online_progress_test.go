package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestOnlineProgressUsesIndependentTMDBHistoryAndEpisodeIdentity(t *testing.T) {
	s := New(product.Load(), "online-progress", false, "")
	s.state.History["online-movie-603"] = HistoryEntry{ID: "online-movie-603", Position: 600, Duration: 1200, Started: true, UpdatedAt: 3, SubtitleContext: &subtitleIdentity{Kind: "movie", TMDBID: 603}}
	s.state.History["online-tv-1396-s1-e2"] = HistoryEntry{ID: "online-tv-1396-s1-e2", Position: 500, Duration: 1000, Started: true, UpdatedAt: 4, SubtitleContext: &subtitleIdentity{Kind: "tv", TMDBID: 1396, Season: 1, Episode: 2}}
	// A torrent for the same TMDB movie must not leak into online resume state.
	hash := strings.Repeat("a", 40)
	s.state.History[hash+":0"] = HistoryEntry{ID: hash + ":0", Position: 900, Duration: 1000, Started: true, SubtitleContext: &subtitleIdentity{Kind: "movie", TMDBID: 603}}

	var movie struct {
		Item *onlineWatchProgress `json:"item"`
	}
	response := send(t, s, http.MethodGet, "/api/catalog/online-progress?kind=movie&tmdbId=603", "")
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &movie) != nil || movie.Item == nil || movie.Item.Position != 600 || movie.Item.Progress != .5 {
		t.Fatalf("movie progress: %d %s", response.Code, response.Body.String())
	}
	response = send(t, s, http.MethodGet, "/api/catalog/online-progress?kind=tv&tmdbId=1396&season=1&episode=2", "")
	var episode struct {
		Item *onlineWatchProgress `json:"item"`
	}
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &episode) != nil || episode.Item == nil || episode.Item.Position != 500 {
		t.Fatalf("episode progress: %d %s", response.Code, response.Body.String())
	}
	response = send(t, s, http.MethodGet, "/api/catalog/online-progress?kind=tv&tmdbId=1396&season=1&episode=3", "")
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"item":null`) {
		t.Fatalf("different episode inherited progress: %s", response.Body.String())
	}
}

func TestOnlineProgressValidationAndRemoval(t *testing.T) {
	s := New(product.Load(), "online-progress", false, "")
	for _, path := range []string{
		"/api/catalog/online-progress",
		"/api/catalog/online-progress?kind=person&tmdbId=1",
		"/api/catalog/online-progress?kind=movie&tmdbId=0",
		"/api/catalog/online-progress?kind=movie&tmdbId=1&season=1",
		"/api/catalog/online-progress?kind=tv&tmdbId=1&season=x&episode=2",
		"/api/catalog/online-progress?kind=tv&tmdbId=1&season=1",
	} {
		if response := send(t, s, http.MethodGet, path, ""); response.Code != http.StatusBadRequest {
			t.Fatalf("accepted invalid request %s: %d", path, response.Code)
		}
	}
	if response := send(t, s, http.MethodPost, "/api/catalog/online-progress?kind=movie&tmdbId=603", ""); response.Code != http.StatusMethodNotAllowed {
		t.Fatalf("accepted non-GET request: %d", response.Code)
	}
	s.state.History["online-movie-603"] = HistoryEntry{ID: "online-movie-603", Position: 50, Duration: 100, Started: true}
	if response := send(t, s, http.MethodPost, "/api/library/remove", `{"collection":"history","ids":["online-movie-603"]}`); response.Code != http.StatusOK {
		t.Fatal(response.Body.String())
	}
	if response := send(t, s, http.MethodGet, "/api/catalog/online-progress?kind=movie&tmdbId=603", ""); response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"item":null`) {
		t.Fatalf("removed progress still visible: %s", response.Body.String())
	}
}

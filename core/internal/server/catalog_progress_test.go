package server

import (
	"encoding/json"
	"testing"

	product "tv.flick.local"
)

func TestEpisodeProgressUsesLatestSameSeriesHistoryAndLegacyIMDb(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	identity := func(id, season, episode int) *subtitleIdentity {
		return &subtitleIdentity{Kind: "tv", TMDBID: id, IMDB: "tt37433759", Season: season, Episode: episode}
	}
	s.state.History = map[string]HistoryEntry{
		"old":      {SubtitleContext: identity(294607, 1, 1), Position: 200, Duration: 200, Completed: true, UpdatedAt: 10},
		"new":      {SubtitleContext: identity(294607, 1, 1), Position: 50, Duration: 200, UpdatedAt: 20},
		"legacy":   {SubtitleContext: identity(0, 1, 2), Position: 180, Duration: 200, Completed: true, UpdatedAt: 30},
		"wrong":    {SubtitleContext: identity(999, 1, 3), Position: 100, Duration: 200, UpdatedAt: 30},
		"season":   {SubtitleContext: identity(294607, 2, 4), Position: 100, Duration: 200, UpdatedAt: 30},
		"hidden":   {SubtitleContext: identity(294607, 1, 5), Position: 100, Duration: 200, UpdatedAt: 30},
		"no-label": {Position: 100, Duration: 200, UpdatedAt: 30},
	}
	s.state.HiddenMedia["hidden"] = true
	w := send(t, s, "GET", "/api/catalog/tv/294607/progress?season=1&imdbId=tt37433759", "")
	var result struct {
		Episodes map[int]catalogEpisodeProgress `json:"episodes"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != 200 {
		t.Fatal(w.Code, w.Body.String(), err)
	}
	if len(result.Episodes) != 2 || result.Episodes[1].Progress != .25 || result.Episodes[1].Completed || !result.Episodes[2].Completed {
		t.Fatal("wrong season/series/older source must not replace current progress", result.Episodes)
	}
	for _, path := range []string{"/api/catalog/tv/0/progress?season=1", "/api/catalog/tv/1/progress?season=-1", "/api/catalog/tv/1/progress?season=1&imdbId=bad"} {
		if invalid := send(t, s, "GET", path, ""); invalid.Code != 400 {
			t.Fatal(path, invalid.Code)
		}
	}
}

func TestEpisodeProgressWithoutSeasonReturnsLatestPlayedEpisodeAcrossSeasons(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	identity := func(season, episode int) *subtitleIdentity {
		return &subtitleIdentity{Kind: "tv", TMDBID: 1396, IMDB: "tt0903747", Season: season, Episode: episode}
	}
	s.state.History = map[string]HistoryEntry{
		"old":       {SubtitleContext: identity(1, 6), Position: 600, Duration: 1200, UpdatedAt: 10},
		"latest":    {SubtitleContext: identity(3, 2), Position: 1100, Duration: 1200, UpdatedAt: 20},
		"unrelated": {SubtitleContext: &subtitleIdentity{Kind: "tv", TMDBID: 99, Season: 8, Episode: 4}, Position: 100, Duration: 200, UpdatedAt: 30},
	}
	w := send(t, s, "GET", "/api/catalog/tv/1396/progress?imdbId=tt0903747", "")
	var result struct {
		Latest *catalogEpisodeProgress `json:"latest"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != 200 {
		t.Fatal(w.Code, w.Body.String(), err)
	}
	if result.Latest == nil || result.Latest.Season != 3 || result.Latest.Episode != 2 || result.Latest.Progress != 1100.0/1200.0 {
		t.Fatalf("wrong resume target: %+v", result.Latest)
	}
}

func TestMovieDetailProgressLatestExactTitleAndHiddenHistory(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	movie := func(id int) *subtitleIdentity {
		return &subtitleIdentity{Kind: "movie", TMDBID: id, IMDB: "tt1234567"}
	}
	s.state.History = map[string]HistoryEntry{
		"online-movie-41": {Position: 10, Duration: 100, UpdatedAt: 1},
		"torrent":         {SubtitleContext: movie(41), Position: 55, Duration: 100, UpdatedAt: 3},
		"hidden":          {SubtitleContext: movie(41), Position: 90, Duration: 100, UpdatedAt: 7},
		"wrong":           {SubtitleContext: movie(42), Position: 90, Duration: 100, UpdatedAt: 9},
		"legacy":          {SubtitleContext: movie(0), Position: 99, Duration: 100, UpdatedAt: 2},
		"tv":              {SubtitleContext: &subtitleIdentity{Kind: "tv", TMDBID: 41, Episode: 5}, Position: 99, Duration: 100, UpdatedAt: 10},
		"unstarted":       {SubtitleContext: movie(41), Duration: 100, UpdatedAt: 12},
	}
	s.state.HiddenMedia["hidden"] = true
	w := send(t, s, "GET", "/api/catalog/movie/41/progress?imdbId=tt1234567", "")
	var result struct {
		Latest *onlineWatchProgress `json:"latest"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != 200 || result.Latest == nil || result.Latest.Progress != .55 {
		t.Fatalf("wrong movie progress: %d %s %v", w.Code, w.Body.String(), err)
	}
	w = send(t, s, "GET", "/api/catalog/movie/99/progress", "")
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || result.Latest != nil {
		t.Fatalf("unexpected movie history: %s", w.Body.String())
	}
	for _, path := range []string{"/api/catalog/movie/0/progress", "/api/catalog/movie/41/progress?season=1", "/api/catalog/movie/41/progress?imdbId=bad"} {
		if got := send(t, s, "GET", path, ""); got.Code != 400 {
			t.Fatal(path, got.Code)
		}
	}
}

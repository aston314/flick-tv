package server

import (
	"fmt"
	"math"
	"net/http"
)

type onlineWatchProgress struct {
	Position  float64 `json:"position"`
	Duration  float64 `json:"duration"`
	Progress  float64 `json:"progress"`
	Completed bool    `json:"completed"`
	UpdatedAt int64   `json:"updatedAt"`
}

// Online playback uses a stable TMDB identity, separate from torrent hash IDs.
// Each provider and line for the same title/episode therefore shares resume state.
func (s *Server) onlineProgress(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		catalogError(w, http.StatusMethodNotAllowed, "GET required")
		return
	}
	query := r.URL.Query()
	kind := query.Get("kind")
	tmdbID, validID := catalogInt(query.Get("tmdbId"), 1, 2147483647)
	if !validID || (kind != "movie" && kind != "tv") {
		catalogError(w, http.StatusBadRequest, "无效的在线播放标识")
		return
	}
	id := fmt.Sprintf("online-%s-%d", kind, tmdbID)
	season, episode := 0, 0
	if kind == "tv" {
		var validSeason, validEpisode bool
		season, validSeason = catalogInt(query.Get("season"), 0, 10000)
		episode, validEpisode = catalogInt(query.Get("episode"), 1, 10000)
		if !validSeason || !validEpisode {
			catalogError(w, http.StatusBadRequest, "请选择有效的季和集")
			return
		}
		id += fmt.Sprintf("-s%d-e%d", season, episode)
	} else if query.Has("season") || query.Has("episode") {
		catalogError(w, http.StatusBadRequest, "电影不包含季集参数")
		return
	}

	s.mu.RLock()
	entry, exists := s.state.History[id]
	hidden := s.state.HiddenMedia[id]
	s.mu.RUnlock()
	if !exists || hidden || entry.Duration <= 0 || entry.Position < 0 || math.IsNaN(entry.Position) || math.IsInf(entry.Position, 0) || math.IsNaN(entry.Duration) || math.IsInf(entry.Duration, 0) || (!entry.Started && entry.Position == 0 && !entry.Completed) {
		writeJSON(w, http.StatusOK, map[string]interface{}{"item": nil})
		return
	}
	if identity := entry.SubtitleContext; identity != nil {
		if identity.Kind != "" && identity.Kind != kind || identity.TMDBID > 0 && identity.TMDBID != tmdbID || kind == "tv" && (identity.Season != 0 && identity.Season != season || identity.Episode != 0 && identity.Episode != episode) {
			writeJSON(w, http.StatusOK, map[string]interface{}{"item": nil})
			return
		}
	}
	position := math.Min(entry.Position, entry.Duration)
	progress := position / entry.Duration
	if entry.Completed {
		progress = 1
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"item": onlineWatchProgress{Position: position, Duration: entry.Duration, Progress: progress, Completed: entry.Completed, UpdatedAt: entry.UpdatedAt}})
}

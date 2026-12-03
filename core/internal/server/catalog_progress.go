package server

import (
	"math"
	"net/http"
	"regexp"
)

var catalogProgressIMDB = regexp.MustCompile(`^tt[0-9]{5,12}$`)

type catalogEpisodeProgress struct {
	Episode   int     `json:"episode"`
	Position  float64 `json:"position"`
	Duration  float64 `json:"duration"`
	Completed bool    `json:"completed"`
	Progress  float64 `json:"progress"`
	UpdatedAt int64   `json:"updatedAt"`
}

// Resolve progress from the same persisted history used by the library. Exact
// TMDB IDs take precedence; older records can match the verified series IMDb ID.
func (s *Server) catalogEpisodeProgress(w http.ResponseWriter, r *http.Request, rawID string) {
	id, valid := catalogInt(rawID, 1, 2147483647)
	season, seasonValid := catalogInt(r.URL.Query().Get("season"), 0, 10000)
	if !valid || !seasonValid {
		catalogError(w, 400, "无效的剧集或季数")
		return
	}
	imdb := r.URL.Query().Get("imdbId")
	if imdb != "" && !catalogProgressIMDB.MatchString(imdb) {
		catalogError(w, 400, "无效的 IMDb ID")
		return
	}
	items := make(map[int]catalogEpisodeProgress)
	s.mu.RLock()
	for key, entry := range s.state.History {
		identity := entry.SubtitleContext
		if s.state.HiddenMedia[key] || identity == nil || identity.Kind != "tv" || identity.Season != season || identity.Episode <= 0 {
			continue
		}
		if identity.TMDBID > 0 {
			if identity.TMDBID != id {
				continue
			}
		} else if imdb == "" || identity.IMDB != imdb {
			continue
		}
		if entry.Duration <= 0 || entry.Position < 0 || math.IsNaN(entry.Duration) || math.IsNaN(entry.Position) || math.IsInf(entry.Duration, 0) || math.IsInf(entry.Position, 0) {
			continue
		}
		progress := math.Min(1, entry.Position/entry.Duration)
		candidate := catalogEpisodeProgress{Episode: identity.Episode, Position: entry.Position, Duration: entry.Duration, Completed: entry.Completed, Progress: progress, UpdatedAt: entry.UpdatedAt}
		current, exists := items[identity.Episode]
		if !exists || candidate.UpdatedAt > current.UpdatedAt || (candidate.UpdatedAt == current.UpdatedAt && candidate.Progress > current.Progress) {
			items[identity.Episode] = candidate
		}
	}
	s.mu.RUnlock()
	writeJSON(w, 200, map[string]interface{}{"tmdbId": id, "season": season, "episodes": items})
}

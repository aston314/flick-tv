package server

import (
	"fmt"
	"math"
	"net/http"
	"regexp"
)

var catalogProgressIMDB = regexp.MustCompile(`^tt[0-9]{5,12}$`)

type catalogEpisodeProgress struct {
	Season    int     `json:"season,omitempty"`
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
	rawSeason := r.URL.Query().Get("season")
	season := 0
	if rawSeason != "" {
		var seasonValid bool
		season, seasonValid = catalogInt(rawSeason, 0, 10000)
		if !seasonValid {
			catalogError(w, 400, "无效的剧集或季数")
			return
		}
	}
	if !valid {
		catalogError(w, 400, "无效的剧集或季数")
		return
	}
	imdb := r.URL.Query().Get("imdbId")
	if imdb != "" && !catalogProgressIMDB.MatchString(imdb) {
		catalogError(w, 400, "无效的 IMDb ID")
		return
	}
	items := make(map[int]catalogEpisodeProgress)
	var latest *catalogEpisodeProgress
	s.mu.RLock()
	for key, entry := range s.state.History {
		identity := entry.SubtitleContext
		if s.state.HiddenMedia[key] || identity == nil || identity.Kind != "tv" || identity.Episode <= 0 {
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
		candidate := catalogEpisodeProgress{Season: identity.Season, Episode: identity.Episode, Position: entry.Position, Duration: entry.Duration, Completed: entry.Completed, Progress: progress, UpdatedAt: entry.UpdatedAt}
		if latest == nil || candidate.UpdatedAt > latest.UpdatedAt || (candidate.UpdatedAt == latest.UpdatedAt && candidate.Progress > latest.Progress) {
			copy := candidate
			latest = &copy
		}
		if rawSeason == "" || identity.Season != season {
			continue
		}
		current, exists := items[identity.Episode]
		if !exists || candidate.UpdatedAt > current.UpdatedAt || (candidate.UpdatedAt == current.UpdatedAt && candidate.Progress > current.Progress) {
			items[identity.Episode] = candidate
		}
	}
	s.mu.RUnlock()
	result := map[string]interface{}{"tmdbId": id, "episodes": items}
	if rawSeason != "" {
		result["season"] = season
	}
	if latest != nil {
		result["latest"] = latest
	} else {
		result["latest"] = nil
	}
	writeJSON(w, 200, result)
}

// Movie detail shows the latest genuine persisted viewing record, regardless
// of the source used. It is informational and does not change source routing.
func (s *Server) catalogMovieProgress(w http.ResponseWriter, r *http.Request, rawID string) {
	id, valid := catalogInt(rawID, 1, 2147483647)
	imdb := r.URL.Query().Get("imdbId")
	if !valid || (imdb != "" && !catalogProgressIMDB.MatchString(imdb)) || r.URL.Query().Has("season") || r.URL.Query().Has("episode") {
		catalogError(w, 400, "无效的电影标识")
		return
	}
	var latest *onlineWatchProgress
	onlineID := fmt.Sprintf("online-movie-%d", id)
	s.mu.RLock()
	for key, entry := range s.state.History {
		if s.state.HiddenMedia[key] || entry.Duration <= 0 || entry.Position < 0 ||
			math.IsNaN(entry.Duration) || math.IsNaN(entry.Position) || math.IsInf(entry.Duration, 0) || math.IsInf(entry.Position, 0) ||
			(!entry.Started && entry.Position == 0 && !entry.Completed) {
			continue
		}
		identity := entry.SubtitleContext
		if identity == nil {
			if key != onlineID {
				continue
			}
		} else if identity.Kind != "movie" || identity.Season != 0 || identity.Episode != 0 ||
			(identity.TMDBID > 0 && identity.TMDBID != id) ||
			(identity.TMDBID <= 0 && (imdb == "" || identity.IMDB != imdb)) {
			continue
		}
		position := math.Min(entry.Position, entry.Duration)
		progress := position / entry.Duration
		if entry.Completed {
			progress = 1
		}
		candidate := onlineWatchProgress{Position: position, Duration: entry.Duration, Completed: entry.Completed, Progress: progress, UpdatedAt: entry.UpdatedAt}
		if latest == nil || candidate.UpdatedAt > latest.UpdatedAt || (candidate.UpdatedAt == latest.UpdatedAt && candidate.Progress > latest.Progress) {
			copy := candidate
			latest = &copy
		}
	}
	s.mu.RUnlock()
	writeJSON(w, 200, map[string]interface{}{"latest": latest})
}

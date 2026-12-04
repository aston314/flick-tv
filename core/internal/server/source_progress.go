package server

import (
	"encoding/json"
	"math"
	"net/http"
	"sort"
	"strings"
)

type sourcePlaybackProgress struct {
	FileID    string  `json:"fileId"`
	Position  float64 `json:"position"`
	Duration  float64 `json:"duration"`
	Progress  float64 `json:"progress"`
	Completed bool    `json:"completed"`
	Season    int     `json:"season,omitempty"`
	Episode   int     `json:"episode,omitempty"`
	UpdatedAt int64   `json:"updatedAt"`
}

// This reads only app history. It does not resolve metadata or open a torrent.
func (s *Server) sourceProgress(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		catalogError(w, http.StatusMethodNotAllowed, "POST required")
		return
	}
	var in struct {
		Kind   string   `json:"kind"`
		TMDBID int      `json:"tmdbId"`
		Hashes []string `json:"hashes"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&in); err != nil || (in.Kind != "movie" && in.Kind != "tv") || in.TMDBID <= 0 || len(in.Hashes) > 2000 {
		catalogError(w, http.StatusBadRequest, "无效的资源进度请求")
		return
	}
	wanted := make(map[string]bool, len(in.Hashes))
	for _, raw := range in.Hashes {
		hash := canonicalHash(raw)
		if hash == "" {
			catalogError(w, http.StatusBadRequest, "无效的种子标识")
			return
		}
		wanted[hash] = true
	}
	items := make(map[string][]sourcePlaybackProgress)
	s.mu.RLock()
	for id, entry := range s.state.History {
		hash, index, ok := strings.Cut(id, ":")
		if !ok || index == "" || !wanted[canonicalHash(hash)] || s.state.HiddenMedia[id] || entry.Duration <= 0 || entry.Position < 0 || math.IsNaN(entry.Position) || math.IsInf(entry.Position, 0) || math.IsNaN(entry.Duration) || math.IsInf(entry.Duration, 0) || (!entry.Completed && entry.Position == 0) {
			continue
		}
		progress := sourcePlaybackProgress{FileID: id, Position: math.Min(entry.Position, entry.Duration), Duration: entry.Duration, Completed: entry.Completed, UpdatedAt: entry.UpdatedAt}
		if context := entry.SubtitleContext; context != nil {
			if (context.Kind != "" && context.Kind != in.Kind) || (context.TMDBID > 0 && context.TMDBID != in.TMDBID) {
				continue
			}
			progress.Season, progress.Episode = context.Season, context.Episode
		}
		progress.Progress = progress.Position / progress.Duration
		if progress.Completed {
			progress.Progress = 1
		}
		hash = canonicalHash(hash)
		items[hash] = append(items[hash], progress)
	}
	s.mu.RUnlock()
	for hash := range items {
		sort.Slice(items[hash], func(i, j int) bool {
			a, b := items[hash][i], items[hash][j]
			if a.UpdatedAt != b.UpdatedAt {
				return a.UpdatedAt > b.UpdatedAt
			}
			if a.Progress != b.Progress {
				return a.Progress > b.Progress
			}
			return a.FileID < b.FileID
		})
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{"items": items})
}

package server

import (
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"
)

const maxBrowseEntries = 500

// BrowseEntry is a small title snapshot, independent of playable resources.
type BrowseEntry struct {
	ID                   string  `json:"id"`
	Kind                 string  `json:"kind"`
	TMDBID               int     `json:"tmdbId"`
	Title                string  `json:"title"`
	OriginalTitle        string  `json:"originalTitle,omitempty"`
	PosterURL            string  `json:"posterUrl,omitempty"`
	BackdropThumbnailURL string  `json:"backdropThumbnailUrl,omitempty"`
	Year                 string  `json:"year,omitempty"`
	Score                float64 `json:"score,omitempty"`
	UpdatedAt            int64   `json:"updatedAt"`
}

func browseList(entries map[string]BrowseEntry) []BrowseEntry {
	items := make([]BrowseEntry, 0, len(entries))
	for _, entry := range entries {
		items = append(items, entry)
	}
	sort.Slice(items, func(i, j int) bool {
		if items[i].UpdatedAt == items[j].UpdatedAt {
			return items[i].ID < items[j].ID
		}
		return items[i].UpdatedAt > items[j].UpdatedAt
	})
	return items
}

func (s *Server) browsed(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		s.mu.RLock()
		items := browseList(s.state.Browsing)
		s.mu.RUnlock()
		writeJSON(w, http.StatusOK, map[string]interface{}{"items": items, "total": len(items)})
		return
	}
	if r.Method != http.MethodPut {
		http.Error(w, "GET or PUT required", http.StatusMethodNotAllowed)
		return
	}
	var entry BrowseEntry
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&entry); err != nil || (entry.Kind != "movie" && entry.Kind != "tv") || entry.TMDBID < 1 || entry.TMDBID > 1<<31-1 || strings.TrimSpace(entry.Title) == "" || len(entry.Title) > 1024 || len(entry.OriginalTitle) > 1024 || len(entry.Year) > 16 || len(entry.PosterURL) > 2048 || len(entry.BackdropThumbnailURL) > 2048 || math.IsNaN(entry.Score) || math.IsInf(entry.Score, 0) || entry.Score < 0 || entry.Score > 10 {
		http.Error(w, "invalid browsed title", http.StatusBadRequest)
		return
	}
	if entry.PosterURL != "" {
		if !validPublicImageURL(entry.PosterURL) {
			http.Error(w, "invalid poster URL", http.StatusBadRequest)
			return
		}
	}
	if entry.BackdropThumbnailURL != "" && !validPublicImageURL(entry.BackdropThumbnailURL) {
		http.Error(w, "invalid backdrop URL", http.StatusBadRequest)
		return
	}
	entry.ID = fmt.Sprintf("tmdb-%s-%d", entry.Kind, entry.TMDBID)
	entry.Title = strings.TrimSpace(entry.Title)
	entry.UpdatedAt = time.Now().UnixMilli()
	s.mu.Lock()
	previous := s.state.Browsing
	if saved, ok := previous[entry.ID]; ok {
		if entry.OriginalTitle == "" {
			entry.OriginalTitle = saved.OriginalTitle
		}
		if entry.PosterURL == "" {
			entry.PosterURL = saved.PosterURL
		}
		if entry.BackdropThumbnailURL == "" {
			entry.BackdropThumbnailURL = saved.BackdropThumbnailURL
		}
		if entry.Year == "" {
			entry.Year = saved.Year
		}
		if entry.Score <= 0 {
			entry.Score = saved.Score
		}
	}
	next := make(map[string]BrowseEntry, len(previous)+1)
	for id, saved := range previous {
		next[id] = saved
	}
	// Visits within the same millisecond must still have a strict recency order.
	for _, saved := range previous {
		if entry.UpdatedAt <= saved.UpdatedAt {
			entry.UpdatedAt = saved.UpdatedAt + 1
		}
	}
	next[entry.ID] = entry
	items := browseList(next)
	for _, old := range items[min(len(items), maxBrowseEntries):] {
		delete(next, old.ID)
	}
	s.state.Browsing = next
	if err := s.saveStateLocked(); err != nil {
		s.state.Browsing = previous
		s.mu.Unlock()
		http.Error(w, "could not save browsing history", http.StatusInternalServerError)
		return
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, entry)
}

func validPublicImageURL(value string) bool {
	parsed, err := url.Parse(value)
	return err == nil && parsed.Host != "" && (parsed.Scheme == "https" || parsed.Scheme == "http") && parsed.User == nil
}

func (s *Server) removeBrowsing(w http.ResponseWriter, ids []string) {
	s.mu.Lock()
	previous := s.state.Browsing
	next := make(map[string]BrowseEntry, len(previous))
	for id, entry := range previous {
		next[id] = entry
	}
	for _, id := range ids {
		delete(next, id)
	}
	s.state.Browsing = next
	if err := s.saveStateLocked(); err != nil {
		s.state.Browsing = previous
		s.mu.Unlock()
		http.Error(w, "could not remove browsing history", http.StatusInternalServerError)
		return
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]interface{}{"collection": "browsing", "removed": len(ids)})
}

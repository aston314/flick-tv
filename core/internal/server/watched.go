package server

import (
	"fmt"
	"math"
	"net/http"
	"strings"
	"time"
)

// Keep title entry points independent from per-resource resume progress.
// Browsing snapshots supply metadata only; they are never proof of playback.
func watchedTitle(entry HistoryEntry, fallback *subtitleIdentity, snapshot BrowseEntry) (BrowseEntry, bool) {
	identity := entry.SubtitleContext
	if identity == nil {
		identity = fallback
	}
	if identity != nil && identity.Kind == "" {
		copy := *identity
		if strings.HasPrefix(entry.ID, "online-movie-") {
			copy.Kind = "movie"
		} else if strings.HasPrefix(entry.ID, "online-tv-") {
			copy.Kind = "tv"
		}
		identity = &copy
	}
	if identity == nil || (identity.Kind != "movie" && identity.Kind != "tv") || identity.TMDBID <= 0 {
		return BrowseEntry{}, false
	}
	title := identity.DisplayTitle
	if title == "" {
		title = identity.Title
	}
	if title == "" {
		title = entry.Title
	}
	if identity.DisplayTitle == "" && snapshot.Title != "" {
		title = snapshot.Title
	}
	if title == "" {
		return BrowseEntry{}, false
	}
	out := BrowseEntry{ID: fmt.Sprintf("tmdb-%s-%d", identity.Kind, identity.TMDBID), Kind: identity.Kind, TMDBID: identity.TMDBID, Title: title, OriginalTitle: identity.Title, PosterURL: identity.PosterURL, BackdropThumbnailURL: identity.BackdropThumbnailURL, Year: identity.Year, Score: identity.Score, UpdatedAt: entry.UpdatedAt * 1000}
	if out.PosterURL == "" {
		out.PosterURL = snapshot.PosterURL
	}
	if out.BackdropThumbnailURL == "" {
		out.BackdropThumbnailURL = snapshot.BackdropThumbnailURL
	}
	if out.Year == "" {
		out.Year = snapshot.Year
	}
	if out.Score <= 0 || out.Score > 10 || math.IsNaN(out.Score) || math.IsInf(out.Score, 0) {
		out.Score = snapshot.Score
	}
	return out, true
}

func (s *Server) migrateWatched() {
	next := make(map[string]BrowseEntry)
	for id, entry := range s.state.History {
		if s.state.HiddenMedia[id] || (!entry.Started && entry.Position <= 0 && !entry.Completed) {
			continue
		}
		fallback := s.state.MediaTitles[id]
		item, ok := watchedTitle(entry, &fallback, BrowseEntry{})
		if !ok {
			continue
		}
		item, _ = watchedTitle(entry, &fallback, s.state.Browsing[item.ID])
		if previous, exists := next[item.ID]; !exists || item.UpdatedAt > previous.UpdatedAt {
			next[item.ID] = item
		}
	}
	s.state.Watched = next
	s.state.WatchedSchema = 1
	trimWatched(s.state.Watched)
}

func trimWatched(items map[string]BrowseEntry) {
	rows := browseList(items)
	for _, old := range rows[min(len(rows), maxBrowseEntries):] {
		delete(items, old.ID)
	}
}

func (s *Server) recordWatched(entry HistoryEntry) {
	fallback := s.state.MediaTitles[entry.ID]
	item, ok := watchedTitle(entry, &fallback, BrowseEntry{})
	if !ok || s.state.HiddenMedia[entry.ID] {
		return
	}
	snapshot := s.state.Watched[item.ID]
	if snapshot.ID == "" {
		snapshot = s.state.Browsing[item.ID]
	}
	item, _ = watchedTitle(entry, &fallback, snapshot)
	item.UpdatedAt = time.Now().UnixMilli()
	next := make(map[string]BrowseEntry, len(s.state.Watched)+1)
	for id, saved := range s.state.Watched {
		next[id] = saved
		if item.UpdatedAt <= saved.UpdatedAt {
			item.UpdatedAt = saved.UpdatedAt + 1
		}
	}
	next[item.ID] = item
	trimWatched(next)
	s.state.Watched = next
}

func (s *Server) watched(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "GET required", http.StatusMethodNotAllowed)
		return
	}
	s.mu.RLock()
	items := browseList(s.state.Watched)
	s.mu.RUnlock()
	writeJSON(w, http.StatusOK, map[string]interface{}{"items": items, "total": len(items)})
}

func (s *Server) removeWatched(w http.ResponseWriter, ids []string) {
	s.mu.Lock()
	previous := s.state.Watched
	next := make(map[string]BrowseEntry, len(previous))
	for id, item := range previous {
		next[id] = item
	}
	for _, id := range ids {
		delete(next, id)
	}
	s.state.Watched = next
	if err := s.saveStateLocked(); err != nil {
		s.state.Watched = previous
		s.mu.Unlock()
		http.Error(w, "could not remove watched history", http.StatusInternalServerError)
		return
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]interface{}{"collection": "watched", "removed": len(ids)})
}

// Metadata refreshes update existing cards without recording a visit or changing
// watch order. A late detail response cannot restore a removed watched title.
func (s *Server) updateWatchedMetadata(title catalogTitle) {
	id := fmt.Sprintf("tmdb-%s-%d", title.Kind, title.TMDBID)
	s.mu.Lock()
	defer s.mu.Unlock()
	old, ok := s.state.Watched[id]
	if !ok {
		return
	}
	next := old
	next.Title = title.Title
	next.OriginalTitle = title.OriginalTitle
	next.PosterURL = title.Poster
	if title.BackdropThumbnail != "" {
		next.BackdropThumbnailURL = title.BackdropThumbnail
	}
	next.Year = title.Year
	next.Score = title.Score
	if next == old {
		return
	}
	s.state.Watched[id] = next
	if err := s.saveStateLocked(); err != nil {
		s.state.Watched[id] = old
	}
}

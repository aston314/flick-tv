package server

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"strings"
	"time"
)

type sourceFetchError struct{ Code, Message string }

func (e *sourceFetchError) Error() string { return e.Message }

func (s *Server) movieSourceProviders(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	providers := []map[string]string{{"id": "yts", "name": "YTS"}, {"id": "torrentio", "name": "Torrentio"}}
	if strings.TrimSpace(os.Getenv("FLICK_MAGNET_SEARCH_URL")) != "" {
		providers = []map[string]string{{"id": "custom", "name": "种子搜索"}}
	}
	writeJSON(w, 200, map[string]interface{}{"providers": providers})
}

func (s *sourceService) cacheResult(key string, result sourceResult) {
	if result.Partial {
		return
	}
	b, _ := json.Marshal(result)
	if len(b) > 10<<20 {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.cache, key)
	bytes := 0
	for k, entry := range s.cache {
		if time.Now().After(entry.until) {
			delete(s.cache, k)
		} else {
			bytes += entry.bytes
		}
	}
	for len(s.cache) >= 32 || bytes+len(b) > 10<<20 {
		for k, entry := range s.cache {
			delete(s.cache, k)
			bytes -= entry.bytes
			break
		}
	}
	s.cache[key] = sourceCacheEntry{result: result, until: time.Now().Add(5 * time.Minute), bytes: len(b)}
}

// Independently cache successful providers; a failed Torrentio retry neither
// fetches YTS again nor erases the already usable YTS entries.
func (s *sourceService) movieProvider(ctx context.Context, provider, imdb string) sourceResult {
	key := "movie:" + imdb + ":" + provider
	s.mu.Lock()
	cached, ok := s.cache[key]
	s.mu.Unlock()
	if ok && time.Now().Before(cached.until) {
		return cached.result
	}
	started := time.Now()
	name := "YTS"
	var items []magnetChoice
	var err error
	if provider == "yts" {
		items, err = s.movieYTS(ctx, imdb)
	} else {
		name = "Torrentio"
		items, err = s.movieTorrentio(ctx, imdb)
	}
	status := providerStatus{Name: name, Status: "ok", Count: len(items), ElapsedMS: time.Since(started).Milliseconds()}
	if err != nil {
		status.Status = "error"
		status.Message = err.Error()
		status.Code = "invalid_response"
		var failure *sourceFetchError
		if errors.As(err, &failure) {
			status.Code = failure.Code
		}
	}
	result := sourceResult{IMDBID: imdb, Items: mergeChoices(items), Providers: []providerStatus{status}, Partial: err != nil}
	result.Total = len(result.Items)
	if ctx.Err() == nil {
		s.cacheResult(key, result)
	}
	log.Printf("torrent_source provider=%s status=%s code=%s elapsed_ms=%d count=%d", provider, status.Status, status.Code, status.ElapsedMS, status.Count)
	return result
}

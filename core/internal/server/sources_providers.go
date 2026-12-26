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

type sourceFetchError struct {
	Code, Message string
	Attempts      int
}

func (e *sourceFetchError) Error() string { return e.Message }

func (s *Server) movieSourceProviders(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	providers := []map[string]string{{"id": "yts", "name": "YTS"}, {"id": "torrentio", "name": "Torrentio"}, {"id": "apibay", "name": "API Bay"}}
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

// Independently cache successful providers; retrying one failed movie index
// neither refetches the others nor erases their already usable entries.
func (s *sourceService) movieProvider(ctx context.Context, provider, imdb string, refresh bool) sourceResult {
	key := "movie:" + imdb + ":" + provider
	s.mu.Lock()
	cached, ok := s.cache[key]
	s.mu.Unlock()
	if !refresh && ok && time.Now().Before(cached.until) {
		result := cached.result
		result.Cached = true
		return result
	}
	started := time.Now()
	name := ""
	var items []magnetChoice
	var err error
	switch provider {
	case "yts":
		name = "YTS"
		items, err = s.movieYTS(ctx, imdb)
	case "torrentio":
		name = "Torrentio"
		items, err = s.movieTorrentio(ctx, imdb)
	case "apibay":
		name = "API Bay"
		items, err = s.movieAPIBay(ctx, imdb)
	default:
		name = "未知来源"
		err = errors.New("不支持的种子来源")
	}
	status := providerStatus{Name: name, Status: "ok", Count: len(items), ElapsedMS: time.Since(started).Milliseconds()}
	if err != nil {
		status.Status = "error"
		status.Message = err.Error()
		status.Code = "invalid_response"
		var failure *sourceFetchError
		if errors.As(err, &failure) {
			status.Code = failure.Code
			status.Attempts = failure.Attempts
		}
	}
	result := sourceResult{IMDBID: imdb, Items: mergeChoices(items), Providers: []providerStatus{status}, Partial: err != nil, SearchedAt: time.Now().UnixMilli()}
	result.Total = len(result.Items)
	if ctx.Err() == nil {
		s.cacheResult(key, result)
	}
	log.Printf("torrent_source provider=%s status=%s code=%s elapsed_ms=%d count=%d", provider, status.Status, status.Code, status.ElapsedMS, status.Count)
	return result
}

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

func torrentProviderList(kind string, custom bool) []map[string]string {
	if custom {
		return []map[string]string{{"id": "custom", "name": "种子搜索"}}
	}
	if kind == "tv" {
		return []map[string]string{{"id": "eztv", "name": "EZTV"}, {"id": "apibay", "name": "API Bay"}, {"id": "knaben", "name": "Knaben"}}
	}
	return []map[string]string{{"id": "yts", "name": "YTS"}, {"id": "torrentio", "name": "Torrentio"}, {"id": "apibay", "name": "API Bay"}, {"id": "knaben", "name": "Knaben"}}
}

func supportsTorrentProvider(kind, provider string, custom bool) bool {
	for _, site := range torrentProviderList(kind, custom) {
		if site["id"] == provider {
			return true
		}
	}
	return false
}

func (s *Server) torrentSourceProviders(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	kind := r.URL.Query().Get("kind")
	if kind == "" {
		kind = "movie" // preserve the original movie discovery contract
	}
	if kind != "movie" && kind != "tv" {
		catalogError(w, 400, "无效的影片类型")
		return
	}
	writeJSON(w, 200, map[string]interface{}{"providers": torrentProviderList(kind, strings.TrimSpace(os.Getenv("FLICK_MAGNET_SEARCH_URL")) != "")})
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

func (s *sourceService) movieProvider(ctx context.Context, provider, imdb string, refresh bool) sourceResult {
	return s.torrentProvider(ctx, "movie", provider, imdb, refresh)
}

// Every title kind/provider has its own cache and status; retrying one source
// neither refetches the others nor erases their already usable entries.
func (s *sourceService) torrentProvider(ctx context.Context, kind, provider, imdb string, refresh bool) sourceResult {
	key := kind + ":" + imdb + ":" + provider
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
	var result sourceResult
	var items []magnetChoice
	var err error
	skipped := 0
	switch {
	case kind == "tv" && provider == "eztv":
		name = "EZTV"
		// Retain the existing EZTV parser and partial-page semantics.
		result, err = s.television(ctx, imdb)
	case kind == "tv" && provider == "apibay":
		name = "API Bay"
		items, skipped, err = s.apiBayChoices(ctx, imdb, true)
	case kind == "movie" && provider == "yts":
		name = "YTS"
		items, err = s.movieYTS(ctx, imdb)
	case kind == "movie" && provider == "torrentio":
		name = "Torrentio"
		items, err = s.movieTorrentio(ctx, imdb)
	case kind == "movie" && provider == "apibay":
		name = "API Bay"
		items, err = s.movieAPIBay(ctx, imdb)
	default:
		name = "未知来源"
		err = errors.New("不支持的种子来源")
	}
	status := providerStatus{Name: name, Status: "ok", Count: len(items)}
	if len(result.Providers) > 0 {
		status = result.Providers[0]
	} else {
		result = sourceResult{IMDBID: imdb, Items: mergeChoices(items)}
		result.Total = len(result.Items)
		status.Count = len(result.Items)
	}
	status.ElapsedMS = time.Since(started).Milliseconds()
	if skipped > 0 && err == nil {
		status.Message = "部分结果无法确认季集，已过滤"
	}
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
	result.IMDBID = imdb
	result.Providers = []providerStatus{status}
	result.Partial = result.Partial || err != nil
	result.SearchedAt = time.Now().UnixMilli()
	if ctx.Err() == nil {
		s.cacheResult(key, result)
	}
	log.Printf("torrent_source provider=%s status=%s code=%s elapsed_ms=%d count=%d", provider, status.Status, status.Code, status.ElapsedMS, status.Count)
	return result
}

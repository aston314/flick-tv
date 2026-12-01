package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	product "tv.flick.local"
	"tv.flick.local/ui"
)

type Server struct {
	cfg           product.Config
	version       string
	instance      string
	fixture       bool
	transfer      string
	mu            sync.RWMutex
	state         diskState
	stateDir      string
	client        *http.Client
	previewVideos []map[string]interface{}
	catalog       catalogService
	sources       sourceService
	publicSubs    publicSubtitleService
	translation   *translationService
	passive       passiveSubtitleService
}

func New(cfg product.Config, instance string, fixture bool, transferURL string) *Server {
	return &Server{
		cfg:         cfg,
		version:     cfg.VersionName + "-dev",
		instance:    instance,
		fixture:     fixture,
		transfer:    strings.TrimRight(transferURL, "/"),
		state:       defaultState(),
		client:      &http.Client{Timeout: 75 * time.Second},
		catalog:     newCatalogService(),
		sources:     newSourceService(),
		publicSubs:  newPublicSubtitleService(),
		translation: newTranslationService(),
	}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		if origin := r.Header.Get("Origin"); origin != "" {
			parsed, err := url.Parse(origin)
			if err != nil || parsed.Host != r.Host {
				http.Error(w, "origin not allowed", http.StatusForbidden)
				return
			}
		}
	}
	switch {
	case r.URL.Path == "/health":
		s.health(w)
	case r.URL.Path == "/" || r.URL.Path == "/index.html":
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(ui.IndexHTML)
	case strings.HasPrefix(r.URL.Path, "/ui/"):
		s.asset(w, r, strings.TrimPrefix(r.URL.Path, "/ui/"))
	case r.URL.Path == "/api/library":
		s.library(w, r)
	case strings.HasPrefix(r.URL.Path, "/api/catalog/"):
		s.serveCatalog(w, r)
	case r.URL.Path == "/api/settings":
		s.settings(w, r)
	case r.URL.Path == "/api/history":
		s.history(w, r)
	case r.URL.Path == "/api/posters":
		s.posters(w, r)
	case r.URL.Path == "/api/transfers":
		s.transfers(w, r)
	case r.URL.Path == "/api/capabilities":
		s.capabilities(w)
	case r.URL.Path == "/api/torrent/resolve":
		if s.fixture && s.transfer == "" {
			s.fixtureTorrent(w, r, false)
			return
		}
		s.proxyTransfer(w, r, "/v1/torrents/resolve")
	case r.URL.Path == "/api/torrent/start":
		if s.fixture && s.transfer == "" {
			s.fixtureTorrent(w, r, true)
			return
		}
		s.proxyTransfer(w, r, "/v1/torrents")
	case strings.HasPrefix(r.URL.Path, "/api/torrent/") && strings.HasSuffix(r.URL.Path, "/prepare"):
		id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/torrent/"), "/prepare")
		if id == "" || strings.Contains(id, "/") {
			http.Error(w, "invalid torrent id", http.StatusBadRequest)
			return
		}
		s.proxyTransfer(w, r, "/v1/torrents/"+url.PathEscape(id)+"/prepare")
	case strings.HasPrefix(r.URL.Path, "/api/torrent/") && strings.HasSuffix(r.URL.Path, "/release"):
		id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/torrent/"), "/release")
		decoded, err := url.PathUnescape(id)
		if err != nil || decoded == "" || strings.Contains(decoded, "/") {
			http.Error(w, "invalid torrent id", http.StatusBadRequest)
			return
		}
		s.proxyTransfer(w, r, "/v1/torrents/"+url.PathEscape(decoded)+"/release")
	case strings.HasPrefix(r.URL.Path, "/api/torrent/media/"):
		if s.fixture && s.transfer == "" {
			http.Redirect(w, r, "/ui/assets/fixture.mp4", http.StatusTemporaryRedirect)
			return
		}
		id := strings.TrimPrefix(r.URL.Path, "/api/torrent/media/")
		if id == "" {
			http.Error(w, "missing torrent id", http.StatusBadRequest)
			return
		}
		// Media is a hot path. Redirect the player to the TorrServer engine so Go
		// does not copy every verified byte through a second HTTP response.
		// 307 preserves the method, query string and Range header used by
		// libmpv while probing and seeking.
		s.redirectTransfer(w, r, "/v1/torrents/"+url.PathEscape(id)+"/media")
	case r.URL.Path == "/api/subtitles/search":
		s.subtitles(w, r, "search")
	case r.URL.Path == "/api/subtitles/download":
		s.subtitles(w, r, "download")
	case r.URL.Path == "/api/subtitles/translate":
		s.translateSubtitles(w, r)
	case r.URL.Path == "/api/subtitles/translation-cache":
		s.restoreTranslationCache(w, r)
	case r.URL.Path == "/api/subtitles/embedded":
		s.passiveSubtitles(w, r)
	case r.URL.Path == "/api/subtitles/tracks":
		s.subtitleTracks(w, r)
	case r.URL.Path == "/api/player/source":
		s.playerSource(w, r)
	default:
		http.NotFound(w, r)
	}
}

func (s *Server) health(w http.ResponseWriter) {
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"ready":       true,
		"product":     s.cfg.ProductID,
		"version":     s.version,
		"versionCode": s.cfg.VersionCode,
		"instanceId":  s.instance,
		"capabilities": map[string]bool{
			"fixture":        s.fixture,
			"library":        true,
			"torrent":        true,
			"playback":       true,
			"remoteLibrary":  false,
			"linkDownloads":  false,
			"nativeMpv":      false,
			"torrentSidecar": s.transfer != "",
		},
	})
}

func (s *Server) asset(w http.ResponseWriter, r *http.Request, name string) {
	asset, ok := ui.Asset(name)
	if !ok {
		http.Error(w, "asset not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", asset.ContentType)
	http.ServeContent(w, r, name, time.Time{}, bytes.NewReader(asset.Data))
}

func (s *Server) library(w http.ResponseWriter, r *http.Request) {
	items := []map[string]interface{}{}
	if s.fixture {
		items = fixtureLibrary()
		s.mu.RLock()
		for _, original := range s.previewVideos {
			copy := make(map[string]interface{}, len(original))
			for key, value := range original {
				copy[key] = value
			}
			items = append([]map[string]interface{}{copy}, items...)
		}
		s.mu.RUnlock()
	}
	if s.transfer != "" {
		var payload struct {
			Items []map[string]interface{} `json:"items"`
		}
		if !s.proxyJSON(r, "/v1/library", &payload) {
			http.Error(w, "media library unavailable", http.StatusBadGateway)
			return
		}
		items = append(payload.Items, items...)
	}
	s.mu.RLock()
	for _, item := range items {
		if id, ok := item["id"].(string); ok && s.stateDir != "" {
			if info, err := os.Stat(s.posterPath(id)); err == nil {
				item["posterUrl"] = "/api/posters?id=" + url.QueryEscape(id)
				item["posterVersion"] = info.ModTime().UnixNano()
			}
		}
		if h, ok := s.state.History[item["id"].(string)]; ok {
			if h.SubtitleContext != nil {
				item["subtitleContext"] = h.SubtitleContext
			}
			item["position"], item["duration"], item["completed"] = h.Position, h.Duration, h.Completed
			if h.Duration > 0 {
				item["progress"] = h.Position / h.Duration
			}
		}
	}
	s.mu.RUnlock()
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"items":   items,
		"total":   len(items),
		"page":    1,
		"hasMore": false,
		"fixture": s.fixture,
	})
}

func (s *Server) transfers(w http.ResponseWriter, r *http.Request) {
	if s.transfer != "" {
		var payload []struct {
			ID                     string  `json:"infohash"`
			Name                   string  `json:"name"`
			State                  string  `json:"state"`
			VerifiedBytes          uint64  `json:"verified_bytes"`
			TotalBytes             uint64  `json:"total_bytes"`
			Peers                  uint32  `json:"peers"`
			DownloadBytesPerSecond uint64  `json:"download_bytes_per_second"`
			Error                  *string `json:"error"`
			CacheBytes             int64   `json:"cache_bytes"`
			CacheLimitBytes        int64   `json:"cache_limit_bytes"`
			CacheMode              string  `json:"cache_mode"`
			Readers                int     `json:"readers"`
			Files                  []struct {
				Index    int    `json:"index"`
				Path     string `json:"path"`
				Selected bool   `json:"selected"`
				Length   uint64 `json:"length"`
			} `json:"files"`
		}
		if !s.proxyJSON(r, "/v1/torrents", &payload) {
			transferUnavailable(w)
			return
		}
		items := make([]map[string]interface{}, 0, len(payload))
		for _, item := range payload {
			progress := float64(0)
			if item.TotalBytes > 0 {
				progress = float64(item.VerifiedBytes) / float64(item.TotalBytes)
			}
			state := item.State
			if item.Error != nil {
				state = "error"
			}
			fileIndex := -1
			for _, file := range item.Files {
				if file.Selected && isVideoPath(file.Path) {
					fileIndex = file.Index
					break
				}
			}
			items = append(items, map[string]interface{}{
				"id":                     item.ID,
				"name":                   item.Name,
				"state":                  state,
				"progress":               progress,
				"verifiedBytes":          item.VerifiedBytes,
				"totalBytes":             item.TotalBytes,
				"peers":                  item.Peers,
				"downloadBytesPerSecond": item.DownloadBytesPerSecond,
				"error":                  item.Error,
				"fileIndex":              fileIndex,
				"files":                  item.Files,
				"cacheBytes":             item.CacheBytes, "cacheLimitBytes": item.CacheLimitBytes, "cacheMode": item.CacheMode, "readers": item.Readers,
			})
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{"items": items, "total": len(items)})
		return
	}
	if !s.fixture {
		writeJSON(w, http.StatusOK, map[string]interface{}{"items": []interface{}{}, "total": 0})
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"items": []map[string]interface{}{
			{
				"id":                     "fixture-sintel",
				"name":                   "Sintel",
				"state":                  "paused",
				"progress":               0.42,
				"verifiedBytes":          54100000,
				"totalBytes":             129000000,
				"peers":                  3,
				"downloadBytesPerSecond": 0,
			},
		},
		"total": 1,
	})
}

func isVideoPath(path string) bool {
	path = strings.ToLower(path)
	for _, extension := range []string{".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".mpeg", ".mpg", ".ts", ".m2ts", ".mts", ".wmv", ".flv", ".ogv", ".3gp", ".vob"} {
		if strings.HasSuffix(path, extension) {
			return true
		}
	}
	return false
}

func (s *Server) proxyTransfer(w http.ResponseWriter, r *http.Request, path string) {
	if s.transfer == "" {
		transferUnavailable(w)
		return
	}
	target := s.transfer + path
	if r.URL.RawQuery != "" {
		target += "?" + r.URL.RawQuery
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, target, r.Body)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	for _, key := range []string{"Content-Type", "Range", "Accept"} {
		if value := r.Header.Get(key); value != "" {
			req.Header.Set(key, value)
		}
	}
	resp, err := s.client.Do(req)
	if err != nil {
		transferUnavailable(w)
		return
	}
	defer resp.Body.Close()
	for key, values := range resp.Header {
		for _, value := range values {
			w.Header().Add(key, value)
		}
	}
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

func (s *Server) redirectTransfer(w http.ResponseWriter, r *http.Request, path string) {
	if s.transfer == "" {
		transferUnavailable(w)
		return
	}
	target := s.transfer + path
	if r.URL.RawQuery != "" {
		target += "?" + r.URL.RawQuery
	}
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, target, http.StatusTemporaryRedirect)
}

func transferUnavailable(w http.ResponseWriter) {
	writeJSON(w, http.StatusServiceUnavailable, map[string]string{
		"code":  "torrent_engine_unavailable",
		"error": "种子播放引擎未就绪，请重新启动应用后重试",
	})
}

func (s *Server) proxyJSON(r *http.Request, path string, value interface{}) bool {
	if s.transfer == "" {
		return false
	}
	target := s.transfer + path
	if r.URL.RawQuery != "" {
		target += "?" + r.URL.RawQuery
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, target, r.Body)
	if err != nil {
		return false
	}
	if contentType := r.Header.Get("Content-Type"); contentType != "" {
		req.Header.Set("Content-Type", contentType)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return false
	}
	return json.NewDecoder(resp.Body).Decode(value) == nil
}

func (s *Server) capabilities(w http.ResponseWriter) {
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"remoteLibrary":  false,
		"linkDownloads":  false,
		"torrent":        true,
		"torrentSidecar": s.transfer != "",
		"nativePlayer":   "libmpv-android",
		"fixture":        s.fixture,
	})
}

func (s *Server) playerSource(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	if id == "" {
		http.Error(w, "missing id", http.StatusBadRequest)
		return
	}
	if s.fixture {
		http.Redirect(w, r, "/ui/assets/fixture.mp4", http.StatusTemporaryRedirect)
		return
	}
	http.Error(w, "source unavailable", http.StatusNotFound)
}

// The public subtitle adapter requires no user credential.
func (s *Server) subtitles(w http.ResponseWriter, r *http.Request, action string) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return
	}
	var body map[string]interface{}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64*1024)).Decode(&body); err != nil || body == nil {
		http.Error(w, "invalid subtitle request", http.StatusBadRequest)
		return
	}
	s.mu.RLock()
	if _, ok := body["languages"]; !ok {
		body["languages"] = s.state.Settings.SubtitleLanguages
	}
	s.mu.RUnlock()
	if s.fixture && s.transfer == "" {
		s.fixtureSubtitles(w, body, action)
		return
	}
	if action == "search" {
		s.publicSubtitleSearch(w, r, body)
	} else {
		s.publicSubtitleDownload(w, r, body)
	}
}

func fixtureLibrary() []map[string]interface{} {
	return []map[string]interface{}{
		{
			"id":       "sintel",
			"title":    "Sintel",
			"year":     2010,
			"kind":     "movie",
			"source":   "/ui/assets/fixture.mp4",
			"duration": 6,
			"position": 3,
			"progress": 0.58,
			"meta":     "预览短片 · 6 秒",
			"poster":   "poster-sintel",
			"state":    "watching",
		},
		{
			"id":     "cosmos-s01",
			"title":  "Cosmos Laundromat · 第 1 集",
			"series": "Cosmos Laundromat", "seriesKey": "cosmos", "season": 1, "episode": 1,
			"source":   "/ui/assets/fixture.mp4",
			"year":     2015,
			"kind":     "show",
			"duration": 6,
			"position": 0,
			"progress": 0,
			"meta":     "短片 · 1 集",
			"poster":   "poster-cosmos",
			"state":    "new",
		},
		{
			"id": "cosmos-s01e02", "title": "Cosmos Laundromat · 第 2 集",
			"series": "Cosmos Laundromat", "seriesKey": "cosmos", "season": 1, "episode": 2,
			"source": "/ui/assets/fixture.mp4", "duration": 6, "position": 0, "progress": 0,
			"meta": "预览剧集 · 第 2 集", "poster": "poster-cosmos",
		},
		{
			"id":       "spring",
			"source":   "/ui/assets/fixture.mp4",
			"title":    "Spring",
			"year":     2019,
			"kind":     "movie",
			"duration": 6,
			"position": 0,
			"progress": 0,
			"meta":     "本地文件 · 1080p",
			"poster":   "poster-spring",
			"state":    "new",
		},
		{
			"id":       "big-buck-bunny",
			"source":   "/ui/assets/fixture.mp4",
			"title":    "Big Buck Bunny",
			"year":     2008,
			"kind":     "movie",
			"duration": 6,
			"position": 2,
			"progress": 0.48,
			"meta":     "本地文件 · 720p",
			"poster":   "poster-bunny",
			"state":    "watching",
		},
	}
}

func writeJSON(w http.ResponseWriter, status int, value interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

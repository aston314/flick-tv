package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"

	product "tv.flick.local"
	"tv.flick.local/ui"
)

type Server struct {
	cfg      product.Config
	version  string
	instance string
	fixture  bool
	transfer string
	mu       sync.RWMutex
}

func New(cfg product.Config, instance string, fixture bool, transferURL string) *Server {
	return &Server{
		cfg:      cfg,
		version:  cfg.VersionName + "-dev",
		instance: instance,
		fixture:  fixture,
		transfer: strings.TrimRight(transferURL, "/"),
	}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	switch {
	case r.URL.Path == "/health":
		s.health(w)
	case r.URL.Path == "/" || r.URL.Path == "/index.html":
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(ui.IndexHTML)
	case strings.HasPrefix(r.URL.Path, "/ui/"):
		s.asset(w, strings.TrimPrefix(r.URL.Path, "/ui/"))
	case r.URL.Path == "/api/library":
		s.library(w)
	case r.URL.Path == "/api/transfers":
		s.transfers(w, r)
	case r.URL.Path == "/api/capabilities":
		s.capabilities(w)
	case r.URL.Path == "/api/torrent/resolve":
		s.proxyTransfer(w, r, "/v1/torrents/resolve")
	case r.URL.Path == "/api/torrent/start":
		s.proxyTransfer(w, r, "/v1/torrents")
	case strings.HasPrefix(r.URL.Path, "/api/torrent/media/"):
		id := strings.TrimPrefix(r.URL.Path, "/api/torrent/media/")
		if id == "" {
			http.Error(w, "missing torrent id", http.StatusBadRequest)
			return
		}
		// Media is a hot path. Redirect the player to the Rust sidecar so Go
		// does not copy every verified byte through a second HTTP response.
		// 307 preserves the method, query string and Range header used by
		// libmpv while probing and seeking.
		s.redirectTransfer(w, r, "/v1/torrents/"+url.PathEscape(id)+"/media")
	case r.URL.Path == "/api/subtitles/search":
		s.proxyTransfer(w, r, "/v1/subtitles/search")
	case r.URL.Path == "/api/subtitles/download":
		s.proxyTransfer(w, r, "/v1/subtitles/download")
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

func (s *Server) asset(w http.ResponseWriter, name string) {
	asset, ok := ui.Asset(name)
	if !ok {
		http.Error(w, "asset not found", http.StatusNotFound)
		return
	}
	w.Header().Set("Content-Type", asset.ContentType)
	_, _ = w.Write(asset.Data)
}

func (s *Server) library(w http.ResponseWriter) {
	items := fixtureLibrary()
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"items":   items,
		"total":   len(items),
		"page":    1,
		"hasMore": false,
	})
}

func (s *Server) transfers(w http.ResponseWriter, r *http.Request) {
	if s.transfer != "" {
		var payload struct {
			Items []struct {
				ID                     string  `json:"infohash"`
				Name                   string  `json:"name"`
				State                  string  `json:"state"`
				VerifiedBytes          uint64  `json:"verified_bytes"`
				TotalBytes             uint64  `json:"total_bytes"`
				Peers                  uint32  `json:"peers"`
				DownloadBytesPerSecond uint64  `json:"download_bytes_per_second"`
				Error                  *string `json:"error"`
				Files                  []struct {
					Index    int    `json:"index"`
					Path     string `json:"path"`
					Selected bool   `json:"selected"`
				} `json:"files"`
			} `json:"items"`
		}
		if !s.proxyJSON(r, "/v1/torrents", &payload) {
			http.Error(w, "torrent sidecar unavailable", http.StatusBadGateway)
			return
		}
		items := make([]map[string]interface{}, 0, len(payload.Items))
		for _, item := range payload.Items {
			progress := float64(0)
			if item.TotalBytes > 0 {
				progress = float64(item.VerifiedBytes) / float64(item.TotalBytes)
			}
			state := item.State
			if item.Error != nil {
				state = "error"
			}
			fileIndex := 0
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
			})
		}
		writeJSON(w, http.StatusOK, map[string]interface{}{"items": items, "total": len(items)})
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
	for _, extension := range []string{".mp4", ".mkv", ".webm", ".mov", ".avi", ".m4v", ".ts"} {
		if strings.HasSuffix(path, extension) {
			return true
		}
	}
	return false
}

func (s *Server) proxyTransfer(w http.ResponseWriter, r *http.Request, path string) {
	if s.transfer == "" {
		http.Error(w, "torrent sidecar unavailable", http.StatusNotImplemented)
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
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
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
		http.Error(w, "torrent sidecar unavailable", http.StatusNotImplemented)
		return
	}
	target := s.transfer + path
	if r.URL.RawQuery != "" {
		target += "?" + r.URL.RawQuery
	}
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, target, http.StatusTemporaryRedirect)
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
	resp, err := http.DefaultClient.Do(req)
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
		"status":         "native adapters are staged separately",
	})
}

func (s *Server) playerSource(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	if id == "" {
		http.Error(w, "missing id", http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"id":       id,
		"kind":     "pending",
		"message":  "The libmpv Android adapter will open this source.",
		"position": 0,
	})
}

func fixtureLibrary() []map[string]interface{} {
	return []map[string]interface{}{
		{
			"id":       "sintel",
			"title":    "Sintel",
			"year":     2010,
			"kind":     "movie",
			"duration": 888,
			"position": 514,
			"progress": 0.58,
			"meta":     "Torrent · 129 MB · 已验证 42%",
			"poster":   "poster-sintel",
			"state":    "watching",
		},
		{
			"id":       "cosmos-s01",
			"title":    "Cosmos Laundromat",
			"year":     2015,
			"kind":     "show",
			"duration": 720,
			"position": 0,
			"progress": 0,
			"meta":     "短片 · 1 集",
			"poster":   "poster-cosmos",
			"state":    "new",
		},
		{
			"id":       "spring",
			"title":    "Spring",
			"year":     2019,
			"kind":     "movie",
			"duration": 480,
			"position": 0,
			"progress": 0,
			"meta":     "本地文件 · 1080p",
			"poster":   "poster-spring",
			"state":    "new",
		},
		{
			"id":       "big-buck-bunny",
			"title":    "Big Buck Bunny",
			"year":     2008,
			"kind":     "movie",
			"duration": 596,
			"position": 286,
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

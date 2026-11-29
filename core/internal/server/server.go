package server

import (
	"encoding/json"
	"net/http"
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
	mu       sync.RWMutex
}

func New(cfg product.Config, instance string, fixture bool) *Server {
	return &Server{
		cfg:      cfg,
		version:  cfg.VersionName + "-dev",
		instance: instance,
		fixture:  fixture,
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
		s.transfers(w)
	case r.URL.Path == "/api/capabilities":
		s.capabilities(w)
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
			"torrentSidecar": false,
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

func (s *Server) transfers(w http.ResponseWriter) {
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

func (s *Server) capabilities(w http.ResponseWriter) {
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"remoteLibrary": false,
		"linkDownloads": false,
		"torrent":       true,
		"nativePlayer":  "libmpv-android",
		"status":        "native adapters are staged separately",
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

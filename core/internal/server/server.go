package server

import (
	"bytes"
	"context"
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
	cfg                     product.Config
	version                 string
	instance                string
	fixture                 bool
	transfer                string
	mu                      sync.RWMutex
	historyRemovalMu        sync.Mutex
	state                   diskState
	stateDir                string
	client                  *http.Client
	previewVideos           []map[string]interface{}
	fixtureRemovedTransfers map[string]bool
	catalog                 catalogService
	sources                 sourceService
	online                  onlineService
	publicSubs              publicSubtitleService
	translation             *translationService
	passive                 passiveSubtitleService
	phoneInput              phoneInputService
	desktopMedia            *desktopMedia
	updates                 updateService
	mediaInfo               torrentMediaInfoService
}

func New(cfg product.Config, instance string, fixture bool, transferURL string) *Server {
	return &Server{
		cfg:                     cfg,
		version:                 cfg.VersionName + "-dev",
		instance:                instance,
		fixture:                 fixture,
		transfer:                strings.TrimRight(transferURL, "/"),
		state:                   defaultState(),
		client:                  &http.Client{Timeout: 75 * time.Second},
		fixtureRemovedTransfers: make(map[string]bool),
		catalog:                 newCatalogService(),
		sources:                 newSourceService(),
		online:                  newOnlineService(),
		publicSubs:              newPublicSubtitleService(),
		translation:             newTranslationService(),
	}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet && r.Method != http.MethodHead && !(r.Method == http.MethodOptions && strings.HasPrefix(r.URL.Path, "/desktop/media/")) {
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
	case r.URL.Path == "/api/library/browsed":
		s.browsed(w, r)
	case r.URL.Path == "/api/library/watched":
		s.watched(w, r)
	case r.URL.Path == "/api/phone-input" || strings.HasPrefix(r.URL.Path, "/api/phone-input/"):
		s.phoneInputAPI(w, r)
	case r.URL.Path == "/api/library/remove":
		s.removeLibraryEntries(w, r)
	case r.URL.Path == "/api/catalog/connection":
		s.tmdbConnectionStatus(w, r)
	case strings.HasPrefix(r.URL.Path, "/api/catalog/artwork/"):
		s.tmdbArtwork(w, r)
	case r.URL.Path == "/api/catalog/source-providers":
		s.torrentSourceProviders(w, r)
	case strings.HasPrefix(r.URL.Path, "/api/catalog/"):
		s.serveCatalog(w, r)
	case r.URL.Path == "/api/updates":
		s.updateAPI(w, r)
	case r.URL.Path == "/api/settings":
		s.settings(w, r)
	case r.URL.Path == "/api/downloaders/config":
		s.downloaderConfigAPI(w, r)
	case r.URL.Path == "/api/downloaders/test":
		s.testDownloaderAPI(w, r)
	case r.URL.Path == "/api/downloaders/add":
		s.addDownloaderTaskAPI(w, r)
	case r.URL.Path == "/api/history":
		s.history(w, r)
	case r.URL.Path == "/api/posters":
		s.posters(w, r)
	case r.URL.Path == "/api/transfers":
		s.transfers(w, r)
	case r.URL.Path == "/api/torrent/remove":
		s.removeTorrents(w, r)
	case r.URL.Path == "/api/capabilities":
		s.capabilities(w)
	case r.URL.Path == "/api/torrent/media-info":
		s.torrentMediaInfo(w, r)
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
	case r.URL.Path == "/api/torrent/remove":
		s.removeTorrents(w, r)
	case strings.HasPrefix(r.URL.Path, "/api/torrent/") && strings.HasSuffix(r.URL.Path, "/stats"):
		id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/torrent/"), "/stats")
		if id == "" || strings.Contains(id, "/") || r.Method != http.MethodGet {
			http.Error(w, "invalid stats request", http.StatusBadRequest)
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 1500*time.Millisecond)
		defer cancel()
		s.proxyTransfer(w, r.WithContext(ctx), "/v1/torrents/"+url.PathEscape(id)+"/stats")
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
	case r.URL.Path == "/api/player/smart-skip":
		s.smartSkip(w, r)
	case r.URL.Path == "/api/player/source":
		s.playerSource(w, r)
	case r.URL.Path == "/api/player/online/providers":
		s.onlineProvidersAPI(w, r)
	case r.URL.Path == "/api/player/online/preference":
		s.onlinePreference(w, r)
	case r.URL.Path == "/api/player/online/diagnostics":
		s.onlineDiagnostics(w, r)
	case strings.HasPrefix(r.URL.Path, "/api/player/online/manifest/"):
		s.online.serveManifest(w, r)
	case r.URL.Path == "/api/player/online":
		s.resolveOnline(w, r)
	case r.URL.Path == "/api/player/desktop-media":
		s.registerDesktopMedia(w, r)
	case strings.HasPrefix(r.URL.Path, "/desktop/media/"):
		if s.desktopMedia == nil {
			http.NotFound(w, r)
		} else {
			s.desktopMedia.serve(w, r)
		}
	default:
		http.NotFound(w, r)
	}
}

// ConfigureDesktopMediaOrigin is called after binding the core's private
// loopback listener. Android continues using its own native player bridges.
func (s *Server) ConfigureDesktopMediaOrigin(origin string) {
	s.desktopMedia = newDesktopMedia(origin, s.transfer)
}

func (s *Server) registerDesktopMedia(w http.ResponseWriter, r *http.Request) {
	if s.desktopMedia == nil {
		http.NotFound(w, r)
		return
	}
	s.desktopMedia.register(w, r, func(source string) (string, map[string]string, bool) {
		return s.online.desktopMediaSource(source)
	})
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
	known := make(map[string]bool, len(items))
	for _, item := range items {
		id, _ := item["id"].(string)
		known[id] = true
	}
	for id, history := range s.state.History {
		if known[id] || s.state.HiddenMedia[id] || history.SubtitleContext == nil || history.SubtitleContext.TMDBID <= 0 {
			continue
		}
		items = append(items, map[string]interface{}{"id": id, "title": history.Title, "subtitleContext": history.SubtitleContext, "catalogOnly": true})
		known[id] = true
	}
	for id, identity := range s.state.MediaTitles {
		// Online sources are resolved again through details. Torrent titles only
		// remain in All Media while their task or playback history still exists.
		if strings.HasPrefix(id, "online-") && !known[id] && !s.state.HiddenMedia[id] {
			items = append(items, map[string]interface{}{"id": id, "title": identity.DisplayTitle, "subtitleContext": identity, "catalogOnly": true})
		}
	}
	visibleItems := items[:0]
	for _, item := range items {
		id, _ := item["id"].(string)
		if s.state.HiddenMedia[id] {
			continue
		}
		if identity, ok := s.state.MediaTitles[id]; ok {
			item["subtitleContext"] = identity
		}
		if id, ok := item["id"].(string); ok && s.stateDir != "" {
			if info, err := os.Stat(s.posterPath(id)); err == nil {
				item["posterUrl"] = "/api/posters?id=" + url.QueryEscape(id)
				item["posterVersion"] = info.ModTime().UnixNano()
			}
		}
		if h, ok := s.state.History[id]; ok {
			if h.PlaybackSource != nil {
				item["playbackSource"] = h.PlaybackSource
			}
			if h.SubtitleContext != nil {
				item["subtitleContext"] = h.SubtitleContext
			}
			item["position"], item["duration"], item["completed"] = h.Position, h.Duration, h.Completed
			item["updatedAt"] = h.UpdatedAt
			if h.Duration > 0 {
				item["progress"] = h.Position / h.Duration
			}
		}
		visibleItems = append(visibleItems, item)
	}
	s.mu.RUnlock()
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"items":   visibleItems,
		"total":   len(visibleItems),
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
		"items": func() []map[string]interface{} {
			s.mu.RLock()
			defer s.mu.RUnlock()
			if s.fixtureRemovedTransfers["fixture-sintel"] {
				return []map[string]interface{}{}
			}
			return []map[string]interface{}{{
				"id":                     "fixture-sintel",
				"name":                   "Sintel",
				"state":                  "paused",
				"progress":               0.42,
				"verifiedBytes":          54100000,
				"totalBytes":             129000000,
				"peers":                  3,
				"downloadBytesPerSecond": 0,
			}}
		}(),
		"total": func() int {
			s.mu.RLock()
			defer s.mu.RUnlock()
			if s.fixtureRemovedTransfers["fixture-sintel"] {
				return 0
			}
			return 1
		}(),
	})
}

func (s *Server) removeTorrents(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", http.StatusMethodNotAllowed)
		return
	}
	var body struct {
		historyFence
		IDs []string `json:"ids"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body); err != nil || len(body.IDs) == 0 || len(body.IDs) > 5000 || !body.historyFence.valid() {
		http.Error(w, "invalid torrent removal", http.StatusBadRequest)
		return
	}
	ids := make(map[string]struct{}, len(body.IDs))
	for _, id := range body.IDs {
		if id == "" || len(id) > 256 || strings.ContainsAny(id, "/?#") {
			http.Error(w, "invalid torrent id", http.StatusBadRequest)
			return
		}
		ids[id] = struct{}{}
	}
	// A slow engine failure must not roll back over a later acknowledged delete.
	s.historyRemovalMu.Lock()
	defer s.historyRemovalMu.Unlock()
	if r.Context().Err() != nil {
		return
	}
	if s.transfer != "" {
		// Remove local progress before asking the engine to forget the task.
		// If the engine rejects the request, restore the progress records so the
		// library remains consistent with the still-existing torrent task.
		previous, fence, err := s.removeTorrentHistory(ids, body.historyFence)
		if err != nil {
			http.Error(w, "could not save torrent removal", http.StatusInternalServerError)
			return
		}
		target := s.transfer + "/v1/torrents/remove"
		requestBody, err := json.Marshal(struct {
			IDs []string `json:"ids"`
		}{IDs: body.IDs})
		if err != nil {
			s.restoreTorrentHistory(previous, fence)
			http.Error(w, "could not encode torrent removal", http.StatusBadGateway)
			return
		}
		req, err := http.NewRequestWithContext(r.Context(), http.MethodPost, target, bytes.NewReader(requestBody))
		if err != nil {
			s.restoreTorrentHistory(previous, fence)
			http.Error(w, "could not remove torrent task", http.StatusBadGateway)
			return
		}
		if contentType := r.Header.Get("Content-Type"); contentType != "" {
			req.Header.Set("Content-Type", contentType)
		}
		resp, err := s.client.Do(req)
		if err != nil {
			s.restoreTorrentHistory(previous, fence)
			transferUnavailable(w)
			return
		}
		defer resp.Body.Close()
		responseBody, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		if readErr != nil {
			s.restoreTorrentHistory(previous, fence)
			http.Error(w, "could not read torrent removal response", http.StatusBadGateway)
			return
		}
		if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
			s.restoreTorrentHistory(previous, fence)
		}
		for key, values := range resp.Header {
			for _, value := range values {
				w.Header().Add(key, value)
			}
		}
		w.WriteHeader(resp.StatusCode)
		_, _ = w.Write(responseBody)
		return
	}
	if !s.fixture {
		transferUnavailable(w)
		return
	}
	s.mu.Lock()
	for id := range ids {
		if id != "fixture-sintel" {
			s.mu.Unlock()
			http.Error(w, "torrent not found", http.StatusNotFound)
			return
		}
	}
	fence, fenceErr := s.applyHistoryFenceLocked(body.historyFence)
	if fenceErr != nil {
		s.mu.Unlock()
		http.Error(w, "too many pending history writers", http.StatusConflict)
		return
	}
	previousHistory := make(map[string]HistoryEntry)
	for historyID, entry := range s.state.History {
		if torrentHistoryID(ids, historyID) {
			previousHistory[historyID] = entry
			delete(s.state.History, historyID)
		}
	}
	previousVideos := append([]map[string]interface{}(nil), s.previewVideos...)
	previousRemoved := make(map[string]bool, len(ids))
	for id := range ids {
		previousRemoved[id] = s.fixtureRemovedTransfers[id]
	}
	for id := range ids {
		s.fixtureRemovedTransfers[id] = true
	}
	kept := s.previewVideos[:0]
	for _, item := range s.previewVideos {
		torrentID, _ := item["torrentId"].(string)
		if _, remove := ids[torrentID]; !remove {
			kept = append(kept, item)
		}
	}
	s.previewVideos = kept
	if err := s.saveStateLocked(); err != nil {
		for id, wasRemoved := range previousRemoved {
			if wasRemoved {
				s.fixtureRemovedTransfers[id] = true
			} else {
				delete(s.fixtureRemovedTransfers, id)
			}
		}
		for historyID, entry := range previousHistory {
			s.state.History[historyID] = entry
		}
		s.previewVideos = previousVideos
		s.rollbackHistoryFenceLocked(fence)
		s.mu.Unlock()
		http.Error(w, "could not save torrent removal", http.StatusInternalServerError)
		return
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]int{"removed": len(ids)})
}

func torrentHistoryID(torrentIDs map[string]struct{}, historyID string) bool {
	for torrentID := range torrentIDs {
		if historyID == torrentID || strings.HasPrefix(historyID, torrentID+":") {
			return true
		}
	}
	return false
}

func (s *Server) removeTorrentHistory(torrentIDs map[string]struct{}, requestFence historyFence) (map[string]HistoryEntry, historyFenceSnapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	fence, err := s.applyHistoryFenceLocked(requestFence)
	if err != nil {
		return nil, fence, err
	}
	previous := make(map[string]HistoryEntry)
	for historyID, entry := range s.state.History {
		if torrentHistoryID(torrentIDs, historyID) {
			previous[historyID] = entry
			delete(s.state.History, historyID)
		}
	}
	if err := s.saveStateLocked(); err != nil {
		for historyID, entry := range previous {
			s.state.History[historyID] = entry
		}
		s.rollbackHistoryFenceLocked(fence)
		return nil, fence, err
	}
	return previous, fence, nil
}

func (s *Server) restoreTorrentHistory(previous map[string]HistoryEntry, fence historyFenceSnapshot) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.rollbackHistoryFenceLocked(fence)
	for historyID, entry := range previous {
		// Preserve newer progress if playback resumed while the engine request
		// was in flight.
		// This history ID was removed before the engine RPC, so any entry
		// currently present was created later, even within the same second.
		if _, exists := s.state.History[historyID]; exists {
			continue
		}
		s.state.History[historyID] = entry
	}
	_ = s.saveStateLocked()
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
	if path == "/v1/torrents" && r.Method == http.MethodPost && resp.StatusCode >= 200 && resp.StatusCode < 300 {
		// Restore only the files accepted by the engine, before the caller reloads
		// /api/library to build its playback queue. Other deleted media stay hidden.
		data, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20+1))
		if err != nil || len(data) > 2<<20 {
			catalogError(w, http.StatusBadGateway, "无法读取种子启动结果，请重试")
			return
		}
		ids, err := startedTorrentMediaIDs(data)
		if err != nil {
			catalogError(w, http.StatusBadGateway, err.Error())
			return
		}
		if err := s.restoreSelectedMedia(ids); err != nil {
			catalogError(w, http.StatusInternalServerError, "无法恢复选定的视频，请重试")
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(resp.StatusCode)
		_, _ = w.Write(data)
		return
	}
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
		if provider, _ := body["provider"].(string); provider != "" && provider != "opensubtitles-public" {
			supplemental := provider == "xunlei" || provider == "shooter"
			if supplemental {
				s.supplementalSubtitleSearch(w, r, body, provider)
			} else {
				s.subtitleDBSearch(w, r, body)
			}
			return
		}
		if fallbackReason := s.addTorrentSubtitleFingerprint(r, body); fallbackReason != "" {
			body["hashFallbackReason"] = fallbackReason
		}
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

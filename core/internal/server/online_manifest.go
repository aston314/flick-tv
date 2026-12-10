package server

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type onlineManifestLease struct {
	item    onlinePlayback
	touched time.Time
}
type onlineManifestStore struct {
	mu      sync.Mutex
	entries map[string]onlineManifestLease
}

func (s *onlineService) desktopMediaSource(source string) (string, map[string]string, bool) {
	const prefix = "/api/player/online/manifest/"
	if !strings.HasPrefix(source, prefix) {
		return "", nil, false
	}
	id := strings.TrimPrefix(source, prefix)
	if len(id) != 32 {
		return "", nil, false
	}
	s.manifests.mu.Lock()
	defer s.manifests.mu.Unlock()
	lease, ok := s.manifests.entries[id]
	if !ok || time.Since(lease.touched) > 6*time.Hour {
		return "", nil, false
	}
	return lease.item.Source, lease.item.Headers, true
}

func newOnlineManifestStore() *onlineManifestStore {
	return &onlineManifestStore{entries: map[string]onlineManifestLease{}}
}

func (s *onlineManifestStore) register(item onlinePlayback) string {
	var token [16]byte
	if _, err := rand.Read(token[:]); err != nil {
		return item.Source
	}
	key := hex.EncodeToString(token[:])
	now := time.Now()
	s.mu.Lock()
	defer s.mu.Unlock()
	for id, lease := range s.entries {
		if now.Sub(lease.touched) > 6*time.Hour {
			delete(s.entries, id)
		}
	}
	if len(s.entries) >= 64 {
		oldest := ""
		var when time.Time
		for id, lease := range s.entries {
			if oldest == "" || lease.touched.Before(when) {
				oldest = id
				when = lease.touched
			}
		}
		delete(s.entries, oldest)
	}
	s.entries[key] = onlineManifestLease{item: item, touched: now}
	return "/api/player/online/manifest/" + key
}

func (s *onlineService) serveManifest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		http.Error(w, "GET required", 405)
		return
	}
	key := strings.TrimPrefix(r.URL.Path, "/api/player/online/manifest/")
	now := time.Now()
	s.manifests.mu.Lock()
	lease, ok := s.manifests.entries[key]
	if ok && now.Sub(lease.touched) > 6*time.Hour {
		delete(s.manifests.entries, key)
		ok = false
	}
	if ok {
		lease.touched = now
		s.manifests.entries[key] = lease
	}
	s.manifests.mu.Unlock()
	if !ok {
		writeOnlinePlaybackLinkError(w, http.StatusNotFound)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, lease.item.Source, nil)
	if err != nil {
		http.Error(w, "清单不可用", 502)
		return
	}
	for name, value := range lease.item.Headers {
		req.Header.Set(name, value)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		http.Error(w, "清单暂时不可用", 502)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusGone {
		writeOnlinePlaybackLinkError(w, resp.StatusCode)
		return
	}
	if resp.StatusCode != 200 {
		http.Error(w, "清单暂时不可用", 502)
		return
	}
	const limit = 512 * 1024
	body, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || len(body) > limit {
		http.Error(w, "清单无效", 502)
		return
	}
	body, err = prepareOnlineManifest(body, lease.item.Source)
	if err != nil {
		http.Error(w, "清单无效", 502)
		return
	}
	w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
	w.Header().Set("Cache-Control", "no-store")
	if r.Method == http.MethodGet {
		_, _ = w.Write(body)
	}
}

func writeOnlinePlaybackLinkError(w http.ResponseWriter, status int) {
	writeJSON(w, status, map[string]interface{}{"code": "playback_link_unavailable", "error": "播放链接已失效，请重新获取播放资源"})
}

var onlineHLSURI = regexp.MustCompile(`URI="([^"]+)"`)

// Filter at the manifest boundary, so all player adapters have the same ladder.
// Only the master passes through Go; audio, keys and media segments stay direct.
func prepareOnlineManifest(body []byte, base string) ([]byte, error) {
	text := strings.TrimSpace(strings.TrimPrefix(string(body), "\ufeff"))
	if !strings.HasPrefix(text, "#EXTM3U\n") && !strings.HasPrefix(text, "#EXTM3U\r\n") {
		return nil, errors.New("not HLS")
	}
	origin, err := url.Parse(base)
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	type variant struct {
		start, end int
		low        bool
	}
	var variants []variant
	hasHigher := false
	for i, line := range lines {
		if !strings.HasPrefix(line, "#EXT-X-STREAM-INF:") {
			continue
		}
		attrs := strings.TrimPrefix(line, "#EXT-X-STREAM-INF:")
		m := hlsResolution.FindStringSubmatch(attrs)
		for j := i + 1; j < len(lines); j++ {
			next := strings.TrimSpace(lines[j])
			if next == "" {
				continue
			}
			if strings.HasPrefix(next, "#") {
				break
			}
			low := false
			if len(m) == 3 {
				width, _ := strconv.Atoi(m[1])
				height, _ := strconv.Atoi(m[2])
				low = height == 360 || (width == 640 && height > 0 && height <= 360)
				if width > 640 || height > 360 {
					hasHigher = true
				}
			}
			variants = append(variants, variant{i, j, low})
			break
		}
	}
	skip := map[int]bool{}
	if hasHigher {
		for _, v := range variants {
			if v.low {
				for i := v.start; i <= v.end; i++ {
					skip[i] = true
				}
			}
		}
	}
	absolute := func(raw string) (string, error) {
		if strings.HasPrefix(raw, "data:") {
			return raw, nil
		}
		child, err := url.Parse(raw)
		if err != nil {
			return "", err
		}
		return validOnlineMediaURL(origin.ResolveReference(child).String())
	}
	var result []string
	for i, line := range lines {
		if skip[i] {
			continue
		}
		line = strings.TrimSpace(line)
		if line != "" && !strings.HasPrefix(line, "#") {
			line, err = absolute(line)
			if err != nil {
				return nil, err
			}
		} else {
			var uriErr error
			line = onlineHLSURI.ReplaceAllStringFunc(line, func(match string) string {
				raw := onlineHLSURI.FindStringSubmatch(match)[1]
				resolved, e := absolute(raw)
				if e != nil {
					uriErr = e
					return match
				}
				return `URI="` + resolved + `"`
			})
			if uriErr != nil {
				return nil, uriErr
			}
		}
		result = append(result, line)
	}
	return []byte(strings.Join(result, "\n") + "\n"), nil
}

package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"reflect"
	"regexp"
	"strings"
	"sync"
	"time"
)

const (
	tmdbOfficialAPI       = "https://api.themoviedb.org/3"
	tmdbProxyAPI          = "https://apitmdb.cub.red/3"
	tmdbOfficialImages    = "https://image.tmdb.org/t/p/"
	tmdbProxyImages       = "https://imagetmdb.cub.red/t/p/"
	tmdbBackupProxyAPI    = "https://apitmdb.cubnotrip.top/3"
	tmdbBackupProxyImages = "https://imagetmdb.cubnotrip.top/t/p/"
	tmdbRouteHold         = 5 * time.Minute
)

// API and artwork have independent reachability. The selected setting controls
// the order, but a confirmed fallback is briefly preferred to avoid repeated
// failed requests. No token, URL, query or user identity is exposed by status.
type tmdbRouteStatus struct {
	Active   string `json:"active,omitempty"`
	Provider string `json:"provider,omitempty"`
	State    string `json:"state"`
	Fallback bool   `json:"fallback"`
	until    time.Time
}
type tmdbRoutes struct {
	mu         sync.Mutex
	mode       string
	generation uint64
	api, image tmdbRouteStatus
}

func validTMDBConnection(mode string) bool {
	return mode == "auto" || mode == "direct" || mode == "proxy"
}
func normalizedTMDBConnection(mode string) string {
	if validTMDBConnection(mode) {
		return mode
	}
	return "auto"
}
func (r *tmdbRoutes) setMode(mode string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	mode = normalizedTMDBConnection(mode)
	if normalizedTMDBConnection(r.mode) != mode {
		r.generation++
		r.api = tmdbRouteStatus{}
		r.image = tmdbRouteStatus{}
	}
	r.mode = mode
}
func (r *tmdbRoutes) isCurrent(generation uint64) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.generation == generation
}
func (r *tmdbRoutes) field(kind string) *tmdbRouteStatus {
	if kind == "image" {
		return &r.image
	}
	return &r.api
}
func tmdbPreferred(mode string) string {
	if mode == "proxy" {
		return "proxy"
	}
	return "direct"
}
func (r *tmdbRoutes) plan(kind string, allowProxy bool, now time.Time, backups ...bool) ([]string, uint64) {
	r.mu.Lock()
	defer r.mu.Unlock()
	mode := normalizedTMDBConnection(r.mode)
	if mode == "direct" || !allowProxy {
		return []string{"direct"}, r.generation
	}
	preferred := tmdbPreferred(mode)
	routes := []string{"direct", "proxy"}
	if mode == "proxy" {
		routes = []string{"proxy", "direct"}
	}
	if len(backups) > 0 && backups[0] {
		if mode == "proxy" {
			routes = []string{"proxy", "proxy-backup", "direct"}
		} else {
			routes = []string{"direct", "proxy", "proxy-backup"}
		}
	}
	st := r.field(kind)
	first := preferred
	if st.State == "ok" && st.Fallback && now.Before(st.until) {
		first = st.Active
		if st.Provider == "skaz" {
			first = "proxy-backup"
		}
	}
	for i, route := range routes {
		if route == first && i > 0 {
			copy(routes[1:i+1], routes[:i])
			routes[0] = route
			break
		}
	}
	return routes, r.generation
}
func (r *tmdbRoutes) record(kind, route string, generation uint64, ok bool, now time.Time) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if generation != r.generation {
		return
	}
	st := r.field(kind)
	if !ok {
		*st = tmdbRouteStatus{State: "failed"}
		return
	}
	fallback := route != tmdbPreferred(normalizedTMDBConnection(r.mode))
	until := time.Time{}
	if fallback { // Do not extend the retry deadline for each successful fallback request.
		until = now.Add(tmdbRouteHold)
		if st.State == "ok" && (st.Active == route && st.Provider != "skaz" || route == "proxy-backup" && st.Provider == "skaz") && now.Before(st.until) {
			until = st.until
		}
	}
	provider := ""
	if route == "proxy" {
		provider = "cub"
	}
	if route == "proxy-backup" {
		route = "proxy"
		provider = "skaz"
	}
	*st = tmdbRouteStatus{Active: route, Provider: provider, State: "ok", Fallback: fallback, until: until}
}
func (r *tmdbRoutes) status() map[string]interface{} {
	r.mu.Lock()
	defer r.mu.Unlock()
	api, image := r.api, r.image
	if api.State == "" {
		api.State = "unknown"
	}
	if image.State == "" {
		image.State = "unknown"
	}
	return map[string]interface{}{"mode": normalizedTMDBConnection(r.mode), "api": api, "image": image}
}
func (s *Server) tmdbConnectionStatus(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodPost {
		if s.fixture && s.transfer == "" {
			writeJSON(w, 200, s.catalog.routes.status())
			return
		}
		// A user-initiated test uses real public metadata and one small image.
		// Use the same route logic and no account or playback data.
		s.catalog.routes.mu.Lock()
		s.catalog.routes.generation++
		s.catalog.routes.api, s.catalog.routes.image = tmdbRouteStatus{}, tmdbRouteStatus{}
		s.catalog.routes.mu.Unlock()
		var done sync.WaitGroup
		done.Add(2)
		go func() {
			defer done.Done()
			token := s.tmdbCredential()
			if token == "" {
				return
			}
			q := url.Values{"language": {"zh"}}
			key := len(token) == 32 && !strings.Contains(token, ".")
			if key {
				q.Set("api_key", token)
			}
			var value map[string]interface{}
			_, _, _ = s.catalog.fetchTMDB(r.Context(), "api", "/configuration?"+q.Encode(), token, key, &value)
		}()
		go func() {
			defer done.Done()
			_, _, _ = s.catalog.fetchTMDB(r.Context(), "image", "w185/lCySuYjhXix3FzQdS4oceDDrXKI.jpg", "", false, nil)
		}()
		done.Wait()
	} else if r.Method != http.MethodGet {
		http.Error(w, "GET or POST required", http.StatusMethodNotAllowed)
		return
	}
	writeJSON(w, 200, s.catalog.routes.status())
}

// Route selection only uses fixed HTTPS origins in production. Test transports
// can replace both bases; an overridden direct fixture must not fall through to
// a real third-party service. All redirects remain disabled by the client.
func (c *catalogService) fetchTMDB(ctx context.Context, kind, suffix, token string, queryKey bool, value interface{}) ([]byte, int, error) {
	direct, proxy, backup := c.base, c.proxyBase, c.backupProxyBase
	productionDirect, productionProxy, productionBackup := tmdbOfficialAPI, tmdbProxyAPI, tmdbBackupProxyAPI
	if kind == "image" {
		direct, proxy, backup = c.imageBase, c.imageProxyBase, c.imageBackupProxyBase
		productionDirect, productionProxy, productionBackup = tmdbOfficialImages, tmdbProxyImages, tmdbBackupProxyImages
	}
	allowProxy := proxy != "" && ((kind == "api" && (direct == tmdbOfficialAPI || proxy != tmdbProxyAPI)) || (kind == "image" && (direct == tmdbOfficialImages || proxy != tmdbProxyImages)))
	// Only the configured production route pair or an explicitly overridden
	// test backup may be used; loopback fixtures never leak to the public proxy.
	allowBackup := allowProxy && backup != "" && ((direct == productionDirect && proxy == productionProxy) || backup != productionBackup)
	plans, generation := c.routes.plan(kind, allowProxy, time.Now(), allowBackup)
	parent := ctx
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	var lastCode int
	var lastErr error
	for i, route := range plans {
		if ctx.Err() != nil || !c.routes.isCurrent(generation) {
			break
		}
		base := direct
		if route == "proxy" {
			base = proxy
		} else if route == "proxy-backup" {
			base = backup
		}
		attemptCtx := ctx
		stop := func() {}
		if i+1 < len(plans) {
			attemptCtx, stop = context.WithTimeout(ctx, 4*time.Second)
		}
		data, code, retry, err := c.tmdbAttempt(attemptCtx, kind, base+suffix, token, queryKey, value, route)
		stop()
		if err == nil {
			c.routes.record(kind, route, generation, true, time.Now())
			return data, code, nil
		}
		lastCode, lastErr = code, err
		if !retry { // A valid semantic response is not a connectivity failure.
			if code == 401 || code == 404 || code == 429 {
				c.routes.record(kind, route, generation, true, time.Now())
			}
			return nil, code, err
		}
	}
	if parent.Err() == nil {
		c.routes.record(kind, "", generation, false, time.Now())
	}
	if lastErr == nil {
		lastCode, lastErr = 502, fmt.Errorf("无法连接媒体库，请稍后重试")
	}
	return nil, lastCode, lastErr
}
func (c *catalogService) tmdbAttempt(ctx context.Context, kind, target, token string, queryKey bool, value interface{}, route string) ([]byte, int, bool, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, 502, true, fmt.Errorf("无法创建媒体库请求")
	}
	if kind == "api" {
		req.Header.Set("Accept", "application/json")
		if !queryKey {
			req.Header.Set("Authorization", "Bearer "+strings.TrimPrefix(token, "Bearer "))
		}
	} else {
		req.Header.Set("Accept", "image/jpeg,image/png,image/webp")
	}
	resp, err := c.client.Do(req)
	if err != nil {
		return nil, 502, true, fmt.Errorf("无法连接媒体库，请稍后重试")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		switch resp.StatusCode {
		case 401:
			return nil, 401, route != "direct", fmt.Errorf("TMDB 凭据暂时无法使用")
		case 403:
			return nil, 401, true, fmt.Errorf("TMDB 连接受限，请稍后重试")
		case 404:
			return nil, 404, false, fmt.Errorf("没有找到该影片或剧集")
		case 429:
			return nil, 429, false, fmt.Errorf("片库请求较多，请稍后重试")
		default:
			return nil, 502, true, fmt.Errorf("片库暂时不可用，请重试")
		}
	}
	limit := int64(2 * 1024 * 1024)
	if kind == "image" {
		limit = 5 * 1024 * 1024
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, limit+1))
	if err != nil || int64(len(data)) > limit {
		return nil, 502, true, fmt.Errorf("媒体库响应过大或不完整")
	}
	if kind == "api" {
		// Decode into a fresh value so a malformed proxy response cannot leave
		// fields behind when the other route succeeds.
		trim := bytes.TrimSpace(data)
		target := reflect.ValueOf(value)
		if len(trim) == 0 || trim[0] != '{' || !target.IsValid() || target.Kind() != reflect.Ptr || target.IsNil() {
			return nil, 502, true, fmt.Errorf("无法读取 TMDB 数据")
		}
		next := reflect.New(target.Elem().Type())
		if json.Unmarshal(data, next.Interface()) != nil {
			return nil, 502, true, fmt.Errorf("无法读取 TMDB 数据")
		}
		target.Elem().Set(next.Elem())
	} else {
		switch http.DetectContentType(data) {
		case "image/jpeg", "image/png", "image/webp":
		default:
			return nil, 502, true, fmt.Errorf("无法读取 TMDB 图片")
		}
	}
	return data, 200, false, nil
}

var tmdbArtworkPath = regexp.MustCompile(`^(?:w(?:92|154|185|200|300|342|500|780|1280)|h632|original)/[A-Za-z0-9_-]{1,160}\.(?:jpg|jpeg|png|webp)$`)

func (s *Server) tmdbArtwork(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "GET required", http.StatusMethodNotAllowed)
		return
	}
	path := strings.TrimPrefix(r.URL.Path, "/api/catalog/artwork/")
	if !tmdbArtworkPath.MatchString(path) || r.URL.RawQuery != "" {
		http.Error(w, "invalid artwork path", http.StatusBadRequest)
		return
	}
	// Browser fixtures must never make live CDN requests.
	if s.fixture && s.transfer == "" {
		http.NotFound(w, r)
		return
	}
	// Limit concurrent full-image buffers on low-memory TV hardware.
	if s.catalog.imageSlots != nil {
		select {
		case s.catalog.imageSlots <- struct{}{}:
			defer func() { <-s.catalog.imageSlots }()
		case <-r.Context().Done():
			return
		}
	}
	data, code, err := s.catalog.fetchTMDB(r.Context(), "image", path, "", false, nil)
	if err != nil {
		http.Error(w, "图片暂时无法加载", code)
		return
	}
	w.Header().Set("Content-Type", http.DetectContentType(data))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Cache-Control", "private, max-age=86400")
	_, _ = w.Write(data)
}

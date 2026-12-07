package server

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Desktop media leases preserve provider headers while giving native WebViews
// a loopback HTTP Range endpoint. They never expose a generic URL fetch route.
type desktopMedia struct {
	mu       sync.Mutex
	leases   map[string]*desktopLease
	origin   string
	transfer string
	client   *http.Client
}
type desktopLease struct {
	headers   map[string]string
	touched   time.Time
	resources map[string]string
	reverse   map[string]string
}
type desktopMediaRequest struct {
	Source  string            `json:"source"`
	Headers map[string]string `json:"headers"`
}

func newDesktopMedia(origin, transfer string) *desktopMedia {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = 20 * time.Second
	d := &desktopMedia{leases: map[string]*desktopLease{}, origin: strings.TrimRight(origin, "/"), transfer: strings.TrimRight(transfer, "/")}
	d.client = &http.Client{Transport: transport, CheckRedirect: func(r *http.Request, via []*http.Request) error {
		if len(via) >= 5 {
			return errors.New("too many media redirects")
		}
		return d.validURL(r.URL)
	}}
	return d
}
func (d *desktopMedia) validURL(u *url.URL) error {
	if u.User != nil || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
		return errors.New("invalid media URL")
	}
	host := strings.ToLower(u.Hostname())
	ip := net.ParseIP(host)
	localAddress := host == "localhost" || strings.HasSuffix(host, ".localhost")
	if ip != nil {
		localAddress = localAddress || ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast()
	}
	if localAddress {
		core, _ := url.Parse(d.origin)
		transfer, _ := url.Parse(d.transfer)
		if core != nil && u.Scheme == core.Scheme && u.Host == core.Host && (strings.HasPrefix(u.Path, "/ui/assets/") || strings.HasPrefix(u.Path, "/api/player/online/manifest/")) {
			return nil
		}
		if transfer != nil && u.Scheme == transfer.Scheme && u.Host == transfer.Host && strings.HasPrefix(u.Path, "/v1/torrents/") {
			return nil
		}
		return errors.New("local media URL not allowed")
	}
	return nil
}
func randomMediaID() string {
	var b [24]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b[:])
}
func (d *desktopMedia) register(w http.ResponseWriter, r *http.Request, lookup func(string) (string, map[string]string, bool)) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", 405)
		return
	}
	var input desktopMediaRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&input); err != nil || len(input.Source) > 8192 {
		http.Error(w, "invalid media", 400)
		return
	}
	target, err := url.Parse(input.Source)
	if err != nil {
		http.Error(w, "invalid media URL", 400)
		return
	}
	if !target.IsAbs() {
		switch {
		case strings.HasPrefix(target.Path, "/api/player/online/manifest/"):
			source, headers, ok := lookup(target.Path)
			if !ok {
				http.Error(w, "播放链接已过期，请重新选择资源", 404)
				return
			}
			input.Source = source
			input.Headers = headers
			target, err = url.Parse(source)
		case strings.HasPrefix(target.Path, "/api/torrent/media/"):
			id := strings.TrimPrefix(target.Path, "/api/torrent/media/")
			if d.transfer == "" || id == "" || strings.Contains(id, "/") {
				http.Error(w, "torrent media is unavailable", 400)
				return
			}
			target, _ = url.Parse(d.transfer + "/v1/torrents/" + id + "/media?" + target.RawQuery)
		case strings.HasPrefix(target.Path, "/ui/assets/"):
			target, _ = url.Parse(d.origin + target.RequestURI())
		default:
			http.Error(w, "invalid media URL", 400)
			return
		}
	}
	if err != nil || d.validURL(target) != nil {
		http.Error(w, "invalid media URL", 400)
		return
	}
	headers := map[string]string{}
	for key, value := range input.Headers {
		switch strings.ToLower(key) {
		case "user-agent", "referer", "origin", "accept", "authorization", "cookie":
			headers[key] = value
		}
	}
	id := randomMediaID()
	lease := &desktopLease{headers: headers, touched: time.Now(), resources: map[string]string{"0": target.String()}, reverse: map[string]string{target.String(): "0"}}
	d.mu.Lock()
	now := time.Now()
	for key, value := range d.leases {
		if now.Sub(value.touched) > 6*time.Hour {
			delete(d.leases, key)
		}
	}
	if len(d.leases) >= 16 {
		oldest := ""
		var touched time.Time
		for key, value := range d.leases {
			if oldest == "" || value.touched.Before(touched) {
				oldest, touched = key, value.touched
			}
		}
		delete(d.leases, oldest)
	}
	d.leases[id] = lease
	d.mu.Unlock()
	writeJSON(w, 200, map[string]string{"source": d.origin + "/desktop/media/" + id + "/0", "lease": id})
}
func (d *desktopMedia) serve(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS, DELETE")
	w.Header().Set("Access-Control-Allow-Headers", "Range, If-Range")
	w.Header().Set("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges")
	if r.Method == http.MethodOptions {
		w.WriteHeader(204)
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodDelete {
		http.Error(w, "method not allowed", 405)
		return
	}
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/desktop/media/"), "/")
	if len(parts) != 2 {
		http.NotFound(w, r)
		return
	}
	d.mu.Lock()
	lease := d.leases[parts[0]]
	source := ""
	if lease != nil && time.Since(lease.touched) <= 6*time.Hour {
		source = lease.resources[parts[1]]
		lease.touched = time.Now()
	} else {
		lease = nil
	}
	if r.Method == http.MethodDelete {
		delete(d.leases, parts[0])
		d.mu.Unlock()
		w.WriteHeader(204)
		return
	}
	d.mu.Unlock()
	if lease == nil || source == "" {
		http.NotFound(w, r)
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, source, nil)
	if err != nil {
		http.Error(w, "invalid media", 502)
		return
	}
	for key, value := range lease.headers {
		req.Header.Set(key, value)
	}
	for _, key := range []string{"Range", "If-Range"} {
		if value := r.Header.Get(key); value != "" {
			req.Header.Set(key, value)
		}
	}
	resp, err := d.client.Do(req)
	if err != nil {
		http.Error(w, "视频读取失败，请重试", 502)
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 && resp.StatusCode != 206 {
		http.Error(w, "视频源返回 "+strconv.Itoa(resp.StatusCode), resp.StatusCode)
		return
	}
	reader := bufio.NewReader(resp.Body)
	contentType := resp.Header.Get("Content-Type")
	peek, _ := reader.Peek(7)
	if r.Method != http.MethodHead && (strings.Contains(strings.ToLower(contentType), "mpegurl") || bytes.HasPrefix(peek, []byte("#EXTM3U"))) {
		body, err := io.ReadAll(io.LimitReader(reader, (2<<20)+1))
		if err != nil || len(body) > 2<<20 {
			http.Error(w, "invalid HLS", 502)
			return
		}
		body, err = prepareOnlineManifest(body, resp.Request.URL.String())
		if err != nil {
			http.Error(w, "invalid HLS manifest", 502)
			return
		}
		body, err = d.rewrite(parts[0], lease, resp.Request.URL, body)
		if err != nil {
			http.Error(w, "invalid HLS resource", 502)
			return
		}
		w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
		w.Header().Set("Cache-Control", "no-store")
		w.WriteHeader(resp.StatusCode)
		_, _ = w.Write(body)
		return
	}
	for _, key := range []string{"Content-Type", "Content-Length", "Content-Range", "Accept-Ranges", "Last-Modified", "ETag"} {
		if value := resp.Header.Get(key); value != "" {
			w.Header().Set(key, value)
		}
	}
	w.WriteHeader(resp.StatusCode)
	if r.Method != http.MethodHead {
		_, _ = io.Copy(w, reader)
	}
}
func (d *desktopMedia) rewrite(id string, lease *desktopLease, base *url.URL, body []byte) ([]byte, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	resource := func(raw string) (string, error) {
		parsed, err := url.Parse(raw)
		if err != nil {
			return "", err
		}
		target := base.ResolveReference(parsed)
		if err = d.validURL(target); err != nil {
			return "", err
		}
		key, ok := lease.reverse[target.String()]
		if !ok {
			if len(lease.resources) >= 16384 {
				return "", errors.New("HLS resource limit")
			}
			key = fmt.Sprint(len(lease.resources))
			lease.resources[key] = target.String()
			lease.reverse[target.String()] = key
		}
		return d.origin + "/desktop/media/" + id + "/" + key, nil
	}
	lines := strings.Split(strings.ReplaceAll(string(body), "\r\n", "\n"), "\n")
	for i, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			continue
		}
		if !strings.HasPrefix(trimmed, "#") {
			value, err := resource(trimmed)
			if err != nil {
				return nil, err
			}
			lines[i] = value
			continue
		}
		var replaceErr error
		lines[i] = onlineHLSURI.ReplaceAllStringFunc(line, func(match string) string {
			raw := onlineHLSURI.FindStringSubmatch(match)[1]
			value, err := resource(raw)
			if err != nil {
				replaceErr = err
				return match
			}
			return `URI="` + value + `"`
		})
		if replaceErr != nil {
			return nil, replaceErr
		}
	}
	return []byte(strings.Join(lines, "\n")), nil
}

package server

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

const onlineUserAgent = "Mozilla/5.0 (Android 11; SHIELD Android TV) AppleWebKit/537.36 Chrome/120 Safari/537.36"

// URL obfuscation in Vidrock's public player, not media/DRM encryption.
// Verified assets/index-luXK8qtp.js SHA256:
// 6c4b11e665e65ad130ca76ddf359d6f8405a608b9582763d77e30e5bad3d4171.
const vidrockURLKey = "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f"

var vidrockOrder = []string{"Nova", "Atlas", "Astra", "Orion", "Luna", "Lyra", "Elara", "Vega", "Aether", "Solara", "Altair", "Cyra", "Seren", "Aeris", "Vela"}

type onlineService struct {
	base   string
	client *http.Client
}

func newOnlineService() onlineService {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ForceAttemptHTTP2 = true
	transport.ResponseHeaderTimeout = 25 * time.Second
	return onlineService{base: "https://vidrock.to", client: &http.Client{Transport: transport, Timeout: 30 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse }}}
}

type onlinePlayback struct {
	ID       string            `json:"id"`
	Name     string            `json:"name"`
	Language string            `json:"language"`
	Source   string            `json:"source"`
	Headers  map[string]string `json:"headers"`
	Format   string            `json:"format"`
	Player   string            `json:"player"`
}

type onlineSources struct {
	Provider string           `json:"provider"`
	Items    []onlinePlayback `json:"items"`
}

type vidrockSource struct {
	URL      string `json:"url"`
	Language string `json:"language"`
	Type     string `json:"type"`
}

func decodeVidrockURL(encoded string) (string, error) {
	if len(encoded) > 16384 {
		return "", errors.New("invalid encoded URL")
	}
	data, err := base64.RawURLEncoding.DecodeString(strings.TrimRight(encoded, "="))
	if err != nil {
		return "", err
	}
	key, _ := hex.DecodeString(vidrockURLKey)
	block, _ := aes.NewCipher(key)
	gcm, _ := cipher.NewGCM(block)
	if len(data) < gcm.NonceSize()+gcm.Overhead() {
		return "", errors.New("invalid encoded URL")
	}
	plain, err := gcm.Open(nil, data[:gcm.NonceSize()], data[gcm.NonceSize():], nil)
	if err != nil {
		return "", err
	}
	u, err := url.Parse(string(plain))
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.Fragment != "" || strings.ContainsAny(string(plain), "\r\n") {
		return "", errors.New("invalid media URL")
	}
	host := strings.ToLower(u.Hostname())
	ip := net.ParseIP(host)
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") || !strings.Contains(host, ".") || (ip != nil && (ip.IsPrivate() || ip.IsLoopback() || ip.IsUnspecified() || ip.IsLinkLocalUnicast())) {
		return "", errors.New("invalid media host")
	}
	return u.String(), nil
}

func (s *onlineService) resolve(ctx context.Context, identity sourceIdentity) (onlineSources, error) {
	path := identity.Kind + "/" + strconv.Itoa(identity.TMDBID)
	if identity.Kind == "tv" {
		path += "/" + strconv.Itoa(*identity.Season) + "/" + strconv.Itoa(*identity.Episode)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.base+"/api/"+path, nil)
	if err != nil {
		return onlineSources{}, errors.New("无法创建播放请求")
	}
	req.Header.Set("Referer", s.base+"/"+path)
	req.Header.Set("User-Agent", onlineUserAgent)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Cache-Control", "no-cache")
	resp, err := s.client.Do(req)
	if err != nil {
		return onlineSources{}, errors.New("Vidrock 连接失败，请重试")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return onlineSources{}, fmt.Errorf("Vidrock 返回 HTTP %d，请稍后重试", resp.StatusCode)
	}
	var rows map[string]vidrockSource
	if err = json.NewDecoder(io.LimitReader(resp.Body, 2*1024*1024)).Decode(&rows); err != nil {
		return onlineSources{}, errors.New("Vidrock 响应无效，请稍后重试")
	}
	order := append([]string(nil), vidrockOrder...)
	known := make(map[string]bool, len(order))
	for _, name := range order {
		known[name] = true
	}
	var extra []string
	for name := range rows {
		if !known[name] && len(name) <= 80 {
			extra = append(extra, name)
		}
	}
	sort.Strings(extra)
	order = append(order, extra...)
	result := onlineSources{Provider: "Vidrock", Items: []onlinePlayback{}}
	invalid := false
	for _, name := range order {
		row := rows[name]
		if row.URL == "" || (row.Type != "hls" && row.Type != "mp4") {
			continue
		}
		media, err := decodeVidrockURL(row.URL)
		if err != nil {
			invalid = true
			continue
		}
		// Preserve the provider's order and language labels; selection belongs to the user.
		result.Items = append(result.Items, onlinePlayback{ID: name, Name: name, Language: row.Language, Source: media, Headers: map[string]string{"Referer": s.base + "/", "Origin": s.base, "User-Agent": onlineUserAgent, "Accept": "*/*"}, Format: row.Type, Player: "media3"})
		if len(result.Items) >= 32 {
			break
		}
	}
	if len(result.Items) == 0 {
		if invalid {
			return result, errors.New("Vidrock 取源规则已变化，请稍后更新")
		}
		return result, errors.New("Vidrock 暂无可用线路，请稍后重试或选择种子")
	}
	return result, nil
}

func (s *Server) resolveOnline(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		catalogError(w, 405, "POST required")
		return
	}
	var identity sourceIdentity
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&identity) != nil || identity.TMDBID <= 0 || (identity.Kind != "movie" && identity.Kind != "tv") {
		catalogError(w, 400, "无效的影片标识")
		return
	}
	if identity.Kind == "tv" && (identity.Season == nil || identity.Episode == nil || *identity.Season < 0 || *identity.Season > 10000 || *identity.Episode < 1 || *identity.Episode > 10000) {
		catalogError(w, 400, "请选择季和集")
		return
	}
	if identity.Kind == "movie" && (identity.Season != nil || identity.Episode != nil) {
		catalogError(w, 400, "电影不包含季集参数")
		return
	}
	if s.fixture {
		writeJSON(w, 200, onlineSources{Provider: "Vidrock", Items: []onlinePlayback{
			{ID: "Nova", Name: "Nova", Language: "English", Source: "/ui/assets/fixture.mp4", Format: "mp4", Player: "media3"},
			{ID: "Lyra", Name: "Lyra", Language: "Hindi", Source: "/ui/assets/fixture.mp4", Format: "mp4", Player: "media3"},
		}})
		return
	}
	result, err := s.online.resolve(r.Context(), identity)
	if err != nil {
		catalogError(w, 502, err.Error())
		return
	}
	writeJSON(w, 200, result)
}

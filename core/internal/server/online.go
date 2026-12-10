package server

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log"
	"net"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"
)

const onlineUserAgent = "Mozilla/5.0 (Android 11; SHIELD Android TV) AppleWebKit/537.36 Chrome/120 Safari/537.36"

// URL obfuscation in Vidrock's public player, not media/DRM encryption.
// Verified assets/index-luXK8qtp.js SHA256:
// 6c4b11e665e65ad130ca76ddf359d6f8405a608b9582763d77e30e5bad3d4171.
const vidrockURLKey = "7f3e9c2a8b5d1f4e6a9c3b7d2e5f8a1c4b6d9e2f5a8c1b4d7e9f2a5c8b1d4e7f"

type onlineProvider struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Line        string `json:"line,omitempty"`
	Group       string `json:"group,omitempty"`
	Recommended bool   `json:"recommended"`
}

var onlineProviders = []onlineProvider{
	{ID: "vidrock", Name: "Vidrock", Line: "Nova", Recommended: true},
	{ID: "hexa", Name: "Hexa"},
	{ID: "cinejoy", Name: "Cinejoy", Line: "Nebula"},
}

func isOnlineProvider(id string) bool {
	for _, provider := range onlineProviders {
		if provider.ID == id {
			return true
		}
	}
	return false
}

type onlineService struct {
	base      string
	sdkBase   string
	client    *http.Client
	manifests *onlineManifestStore
	regional  map[string]regionalOnlineProvider
	lookups   *onlineLookupCache
	network   *onlineNetworkJournal
}

func newOnlineService() onlineService {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ForceAttemptHTTP2 = true
	transport.ResponseHeaderTimeout = 25 * time.Second
	return onlineService{base: "https://vidrock.to", sdkBase: "https://sdk.vidsrc.party", manifests: newOnlineManifestStore(), regional: regionalProviderConfig(), lookups: newOnlineLookupCache(), network: &onlineNetworkJournal{}, client: &http.Client{Transport: transport, Timeout: 30 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse }}}
}

type onlineConnectionFailure struct {
	provider string
	timeout  bool
	cause    error
}

func (e *onlineConnectionFailure) Error() string {
	if e.timeout {
		return "请求超时：" + e.provider + "，请重试"
	}
	return "连接失败：" + e.provider + "，请重试"
}
func (e *onlineConnectionFailure) Unwrap() error { return e.cause }

func onlineConnectionError(provider string, err error) error {
	return &onlineConnectionFailure{provider: provider, timeout: onlineRequestTimedOut(err), cause: err}
}

func onlineRequestTimedOut(err error) bool {
	var networkError net.Error
	return errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &networkError) && networkError.Timeout())
}

func logOnlineResolve(provider string, started time.Time, err error, items int) {
	status, code := "ok", onlineErrorCode(err)
	if err != nil {
		status = "error"
	}
	if code == "cancelled" {
		return
	}
	log.Printf("online_resolve provider=%s status=%s code=%s item_count=%d elapsed_ms=%d", provider, status, code, items, time.Since(started).Milliseconds())
}

type onlinePlayback struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Language    string            `json:"language"`
	LangCode    string            `json:"lang_bcp47,omitempty"`
	Quality     string            `json:"quality,omitempty"`
	MaxHeight   int               `json:"maxHeight,omitempty"`
	HDR         bool              `json:"hdr,omitempty"`
	Source      string            `json:"source"`
	Headers     map[string]string `json:"headers"`
	Format      string            `json:"format"`
	Player      string            `json:"player"`
	CandidateID string            `json:"candidateId,omitempty"`
	Description string            `json:"description,omitempty"`
	LineID      string            `json:"lineId,omitempty"`
	LineName    string            `json:"lineName,omitempty"`
}

type onlineLineChoice struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

type onlineSources struct {
	Provider      string             `json:"provider"`
	ProviderID    string             `json:"providerId"`
	Items         []onlinePlayback   `json:"items"`
	DefaultLineID string             `json:"-"`
	CandidateID   string             `json:"candidateId,omitempty"`
	LineID        string             `json:"lineId,omitempty"`
	Lines         []onlineLineChoice `json:"lines,omitempty"`
	Candidates    []onlinePlayback   `json:"candidates,omitempty"`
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
	return validOnlineMediaURL(string(plain))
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
	data, hit, err := s.onlineMetadata(ctx, s.client, "Vidrock", "resolve", req, 2<<20)
	if err != nil {
		return onlineSources{}, err
	}
	var rows map[string]vidrockSource
	if err = json.Unmarshal(data, &rows); err != nil {
		return onlineSources{}, &onlinePayloadFailure{provider: "Vidrock", message: "响应无效，请稍后重试"}
	}
	result := onlineSources{Provider: "Vidrock", ProviderID: "vidrock", Items: []onlinePlayback{}}
	invalid := false
	// Product policy: Nova is the sole Vidrock line. Do not decode or probe others.
	row := rows["Nova"]
	if row.URL != "" && (row.Type == "hls" || row.Type == "mp4") {
		media, err := decodeVidrockURL(row.URL)
		if err != nil {
			invalid = true
		} else {
			result.Items = append(result.Items, onlinePlayback{ID: "Nova", Name: "Nova", Language: row.Language, LangCode: onlineLanguageCode(row.Language), Source: media, Headers: map[string]string{"Referer": s.base + "/", "Origin": s.base, "User-Agent": onlineUserAgent, "Accept": "*/*"}, Format: inferOnlineFormat(media, row.Type), Player: "media3"})
		}
	}
	if len(result.Items) == 0 {
		if invalid {
			return result, errors.New("Vidrock 取源规则已变化，请稍后更新")
		}
		return result, errors.New("Vidrock 暂无可用线路，请稍后重试或选择种子")
	}
	if !hit {
		s.lookups.put(ctx, req.URL.String(), data)
	}
	return result, nil
}

// All provider adapters share metadata inspection and the playback quality policy.
func (s *onlineService) resolveProvider(ctx context.Context, provider string, identity sourceIdentity, requestedLine ...string) (result onlineSources, err error) {
	started := time.Now()
	defer func() { s.recordLookupResult(ctx, provider, started, err) }()
	sourceStarted := time.Now()
	switch provider {
	case "vidrock":
		result, err = s.resolve(ctx, identity)
	case "hexa":
		result, err = s.resolveHexa(ctx, identity)
	case "cinejoy":
		result, err = s.resolveCinejoy(ctx, identity)
	default:
		return result, errors.New("不支持的播放网站")
	}
	logOnlineResolvePhase(provider, "source", sourceStarted, err)
	if err != nil {
		return result, err
	}
	lineID := ""
	if len(requestedLine) > 0 {
		lineID = requestedLine[0]
	}
	result, err = selectOnlinePlaybackLine(result, lineID)
	if err != nil {
		return result, err
	}
	if len(result.Items) == 1 && result.Items[0].Format == "mp4" {
		formatStarted := time.Now()
		formatStatus := s.inspectOnlineFormat(ctx, &result.Items[0])
		log.Printf("online_resolve_phase provider=%s phase=format_probe status=%s elapsed_ms=%d", provider, formatStatus, time.Since(formatStarted).Milliseconds())
	}
	for i := range result.Items {
		if result.Items[i].Format == "hls" {
			result.Items[i].Source = s.manifests.register(result.Items[i])
		}
	}
	return result, nil
}

func logOnlineResolvePhase(provider, phase string, started time.Time, err error) {
	status := "ok"
	if err != nil {
		status = "error"
		if onlineRequestTimedOut(err) {
			status = "timeout"
		}
	}
	log.Printf("online_resolve_phase provider=%s phase=%s status=%s elapsed_ms=%d", provider, phase, status, time.Since(started).Milliseconds())
}

// Infer common playlist/container types from the resolved URL without making a
// blocking metadata request. The upstream-declared type remains the fallback.
func inferOnlineFormat(raw, declared string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return declared
	}
	switch strings.ToLower(path.Ext(u.Path)) {
	case ".m3u8":
		return "hls"
	case ".mpd":
		return "dash"
	case ".mp4", ".m4v":
		return "mp4"
	default:
		return declared
	}
}

func selectOnlinePlaybackLine(result onlineSources, requested string) (onlineSources, error) {
	all := result.Items
	result.Items = nil
	for i := range all {
		all[i].LineID, all[i].LineName = all[i].ID, all[i].Name
		result.Lines = append(result.Lines, onlineLineChoice{ID: all[i].ID, Name: all[i].Name})
	}
	if requested == "" && len(all) > 0 {
		requested = result.DefaultLineID
		if requested == "" {
			requested = all[0].ID
		}
	}
	for _, item := range all {
		if item.ID == requested {
			result.Items = []onlinePlayback{item}
			result.LineID = requested
			return result, nil
		}
	}
	return result, errors.New("该线路暂不可用，请选择其他线路")
}

func (s *Server) resolveOnline(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		catalogError(w, 405, "POST required")
		return
	}
	var input struct {
		sourceIdentity
		Provider string `json:"provider"`
		VodID    string `json:"vodId"`
		LineID   string `json:"lineId"`
		LineName string `json:"lineName"`
		Refresh  bool   `json:"refresh"`
		BudgetMS int    `json:"budgetMs"`
	}
	identity := &input.sourceIdentity
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&input) != nil || identity.TMDBID <= 0 || (identity.Kind != "movie" && identity.Kind != "tv") {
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
	if len(input.LineName) > 80 || strings.ContainsAny(input.LineName, "\r\n") {
		catalogError(w, 400, "无效的线路名称")
		return
	}
	provider := input.Provider
	if provider == "" {
		provider = "vidrock"
	}
	_, regional := s.online.regional[provider]
	if !isOnlineProvider(provider) && !regional {
		catalogError(w, 400, "不支持的播放网站")
		return
	}
	limit := 30000
	if regional {
		limit = 45000
	}
	if input.BudgetMS != 0 && (input.BudgetMS < 100 || input.BudgetMS > limit) {
		catalogError(w, 400, "无效的取源等待时间")
		return
	}
	if input.BudgetMS > 0 {
		limit = input.BudgetMS
	}
	ctx := context.WithValue(s.online.beginLookup(r.Context()), onlineFreshKey, input.Refresh)
	ctx, cancel := context.WithTimeout(ctx, time.Duration(limit)*time.Millisecond)
	defer cancel()
	r = r.WithContext(ctx)
	if regional {
		s.resolveRegionalOnline(w, r, provider, *identity, input.VodID, input.LineID, input.LineName)
		return
	}
	if len(input.LineID) > 80 || strings.ContainsAny(input.LineID, "/\\\r\n") {
		catalogError(w, 400, "无效的播放线路")
		return
	}
	if s.fixture {
		name := "Vidrock"
		lines := []string{"Nova"}
		if provider == "hexa" {
			name = "Hexa"
			lines = []string{"alpha", "delta"}
		} else if provider == "cinejoy" {
			name = "Cinejoy"
			lines = []string{"Light", "Nebula", "Polaris"}
		}
		result := onlineSources{Provider: name, ProviderID: provider, Items: []onlinePlayback{}}
		for _, line := range lines {
			item := onlinePlayback{ID: line, Name: line, Language: "English", LangCode: "en", Quality: "最高 1080p", MaxHeight: 1080, Source: "/ui/assets/fixture.mp4", Format: "mp4", Player: "media3"}
			if provider == "cinejoy" {
				item.ID = cinejoyLineID(line)
				item.Language, item.LangCode, item.Quality, item.MaxHeight = "", "", "", 0
				if line == "Nebula" {
					result.DefaultLineID = item.ID
				}
			}
			result.Items = append(result.Items, item)
		}
		result, err := selectOnlinePlaybackLine(result, input.LineID)
		if err != nil {
			catalogError(w, 400, err.Error())
			return
		}
		if !onlineLineMatches(result, input.LineName) {
			catalogError(w, 502, "线路名称已变化，请重新选择线路")
			return
		}
		writeJSON(w, 200, result)
		return
	}
	started := time.Now()
	result, err := s.online.resolveProvider(r.Context(), provider, *identity, input.LineID)
	logOnlineResolve(provider, started, err, len(result.Items))
	if err != nil {
		writeOnlineError(w, err)
		return
	}
	if !onlineLineMatches(result, input.LineName) {
		catalogError(w, 502, "线路名称已变化，请重新选择线路")
		return
	}
	writeJSON(w, 200, result)
}

func onlineLineMatches(result onlineSources, expected string) bool {
	if expected == "" || len(result.Items) == 0 {
		return true
	}
	return strings.EqualFold(strings.TrimSpace(result.Items[0].LineName), strings.TrimSpace(expected))
}

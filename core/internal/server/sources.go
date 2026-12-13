package server

import (
	"context"
	"encoding/base32"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"
)

// Provider behavior follows web_5 (2).js: TMDB -> IMDb, YTS+Torrentio+API Bay for
// movies, EZTV with four concurrent page reads for television. All I/O stays
// in the core. Search only reads metadata and never starts a torrent session.
type sourceService struct {
	yts, torrentio, apibay, eztv string
	client                       *http.Client
	mu                           sync.Mutex
	cache                        map[string]sourceCacheEntry
}
type sourceCacheEntry struct {
	result sourceResult
	until  time.Time
	bytes  int
}
type providerStatus struct {
	Name      string `json:"name"`
	Status    string `json:"status"`
	Count     int    `json:"count"`
	Message   string `json:"message,omitempty"`
	Code      string `json:"code,omitempty"`
	Attempts  int    `json:"attempts,omitempty"`
	ElapsedMS int64  `json:"elapsedMs,omitempty"`
}
type sourceResult struct {
	IMDBID    string           `json:"imdbId"`
	Items     []magnetChoice   `json:"items"`
	Providers []providerStatus `json:"providers"`
	Partial   bool             `json:"partial"`
	Total     int              `json:"total"`
}

func newSourceService() sourceService {
	return sourceService{yts: "https://proxy.aston.rocks/api/v2/movie_details.json", torrentio: "https://torrentio.strem.fun", apibay: "https://apibay.org/q.php", eztv: "https://eztvx.to/api/get-torrents", client: &http.Client{Transport: newUpstreamTransport(), Timeout: 15 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse }}, cache: make(map[string]sourceCacheEntry)}
}
func (s *sourceService) get(ctx context.Context, target string, value interface{}) error {
	req, err := http.NewRequestWithContext(ctx, "GET", target, nil)
	if err != nil {
		return fmt.Errorf("无法创建资源请求")
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", "FlickTV/0.1")
	started := time.Now()
	budgetCtx, cancelBudget := upstreamRequestBudget(ctx, s.client)
	defer cancelBudget()
	resp, cancel, attempts, err := doGETWithRetry(budgetCtx, s.client, req)
	defer func() { cancel() }()
	if err != nil {
		if errors.Is(err, context.Canceled) {
			logSourceRequest(req.URL.Hostname(), attempts, 0, time.Since(started), "cancelled")
			return &sourceFetchError{Code: "cancelled", Message: "搜索已取消", Attempts: attempts}
		}
		if onlineRequestTimedOut(err) {
			logSourceRequest(req.URL.Hostname(), attempts, 0, time.Since(started), "timeout")
			return &sourceFetchError{Code: "timeout", Message: "搜索超时，请重试此来源", Attempts: attempts}
		}
		logSourceRequest(req.URL.Hostname(), attempts, 0, time.Since(started), "connection")
		return &sourceFetchError{Code: "connection", Message: "连接失败，请重试此来源", Attempts: attempts}
	}
	if resp.StatusCode != 200 {
		defer resp.Body.Close()
		logSourceRequest(req.URL.Hostname(), attempts, resp.StatusCode, time.Since(started), "http")
		return &sourceFetchError{Code: "http", Message: fmt.Sprintf("服务返回 HTTP %d", resp.StatusCode), Attempts: attempts}
	}
	data, resp, cancel, attempts, err := readResponseBodyWithRetry(budgetCtx, s.client, req, resp, cancel, attempts, 4*1024*1024)
	defer func() {
		if resp != nil && resp.Body != nil {
			_ = resp.Body.Close()
		}
	}()
	if err != nil {
		status := 0
		if resp != nil {
			status = resp.StatusCode
		}
		logSourceRequest(req.URL.Hostname(), attempts, status, time.Since(started), "body")
		if onlineRequestTimedOut(err) {
			return &sourceFetchError{Code: "timeout", Message: "搜索超时，请重试此来源", Attempts: attempts}
		}
		return &sourceFetchError{Code: "incomplete", Message: "响应中断，请重试此来源", Attempts: attempts}
	}
	if resp == nil {
		return &sourceFetchError{Code: "incomplete", Message: "响应中断，请重试此来源", Attempts: attempts}
	}
	if resp.StatusCode != 200 {
		logSourceRequest(req.URL.Hostname(), attempts, resp.StatusCode, time.Since(started), "http")
		return &sourceFetchError{Code: "http", Message: fmt.Sprintf("服务返回 HTTP %d", resp.StatusCode), Attempts: attempts}
	}
	if len(data) > 4*1024*1024 {
		logSourceRequest(req.URL.Hostname(), attempts, resp.StatusCode, time.Since(started), "oversized")
		return fmt.Errorf("响应不完整或过大")
	}
	if json.Unmarshal(data, value) != nil {
		logSourceRequest(req.URL.Hostname(), attempts, resp.StatusCode, time.Since(started), "invalid_json")
		return fmt.Errorf("无法解析资源数据")
	}
	if attempts > 1 {
		logSourceRequest(req.URL.Hostname(), attempts, resp.StatusCode, time.Since(started), "ok")
	}
	return nil
}

func upstreamRequestBudget(ctx context.Context, client *http.Client) (context.Context, context.CancelFunc) {
	if client != nil && client.Timeout > 0 {
		return context.WithTimeout(ctx, client.Timeout)
	}
	return context.WithCancel(ctx)
}

func logSourceRequest(host string, attempts, status int, elapsed time.Duration, code string) {
	log.Printf("source_http host=%s attempts=%d http_status=%d elapsed_ms=%d result=%s", host, attempts, status, elapsed.Milliseconds(), code)
}
func normalizeIMDB(value string) string {
	value = strings.TrimSpace(strings.TrimPrefix(strings.ToLower(value), "tt"))
	if len(value) < 5 || len(value) > 12 {
		return ""
	}
	for _, c := range value {
		if c < '0' || c > '9' {
			return ""
		}
	}
	return "tt" + value
}
func canonicalHash(hash string) string {
	hash = strings.TrimSpace(hash)
	if len(hash) == 40 {
		if b, e := hex.DecodeString(hash); e == nil {
			return hex.EncodeToString(b)
		}
	}
	if len(hash) == 32 {
		if b, e := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(strings.ToUpper(hash)); e == nil && len(b) == 20 {
			return hex.EncodeToString(b)
		}
	}
	return ""
}
func normalizeMagnet(raw, hash, title string) (string, string) {
	if raw != "" {
		m, e := url.Parse(raw)
		if e != nil || m.Scheme != "magnet" {
			return "", ""
		}
		q := m.Query()
		hash = canonicalHash(strings.TrimPrefix(q.Get("xt"), "urn:btih:"))
		if hash == "" {
			return "", ""
		}
		return raw, hash
	}
	hash = canonicalHash(hash)
	if hash == "" {
		return "", ""
	}
	q := url.Values{"xt": {"urn:btih:" + hash}, "dn": {title}, "tr": {"udp://tracker.opentrackr.org:1337/announce", "udp://open.stealth.si:80/announce", "udp://tracker.openbittorrent.com:6969/announce"}}
	return "magnet:?" + q.Encode(), hash
}

type sourceNumber int64

func (n *sourceNumber) UnmarshalJSON(b []byte) error {
	t := strings.Trim(string(b), "\"")
	if t == "null" || t == "" {
		*n = 0
		return nil
	}
	v, e := strconv.ParseInt(t, 10, 64)
	*n = sourceNumber(v)
	return e
}

var qualityPattern = regexp.MustCompile(`(?i)\b(4320|2160|1440|1080|720|576|540|480|360)p\b`)
var metaSeeders = regexp.MustCompile(`👤\s*(\d+)`)
var metaSize = regexp.MustCompile(`(?i)💾\s*([\d.]+)\s*([KMGT]?B)`)
var metaProvider = regexp.MustCompile(`⚙️?\s*([^\s\n]+)`)

func releaseQuality(text string) string {
	if m := qualityPattern.FindStringSubmatch(text); len(m) > 1 {
		return m[1] + "p"
	}
	if strings.Contains(strings.ToLower(text), "4k") {
		return "2160p"
	}
	return "其他"
}
func releaseCodec(text string) string {
	u := strings.ToUpper(text)
	if strings.Contains(u, "AV1") {
		return "AV1"
	}
	for _, v := range []string{"HEVC", "X265", "H265", "H.265"} {
		if strings.Contains(u, v) {
			return "HEVC"
		}
	}
	for _, v := range []string{"X264", "H264", "H.264"} {
		if strings.Contains(u, v) {
			return "H264"
		}
	}
	return ""
}
func releaseType(text string) string {
	u := strings.ToUpper(text)
	for _, v := range []struct{ match, label string }{{"WEB-DL", "WEB-DL"}, {"WEB.DL", "WEB-DL"}, {"WEBRIP", "WEBRip"}, {"REMUX", "REMUX"}, {"BLURAY", "BluRay"}, {"BLU-RAY", "BluRay"}, {"HDTV", "HDTV"}} {
		if strings.Contains(u, v.match) {
			return v.label
		}
	}
	return ""
}
func formatSourceBytes(n int64) string {
	if n <= 0 {
		return ""
	}
	if n >= 1<<30 {
		return fmt.Sprintf("%.1f GB", float64(n)/(1<<30))
	}
	return fmt.Sprintf("%.0f MB", float64(n)/(1<<20))
}
func qualityRank(q string) int {
	if m := qualityPattern.FindStringSubmatch(q); len(m) > 1 {
		v, _ := strconv.Atoi(m[1])
		return v
	}
	return 0
}
func mergeChoices(lists ...[]magnetChoice) []magnetChoice {
	out := []magnetChoice{}
	seen := map[string]int{}
	for _, list := range lists {
		for _, item := range list {
			magnet, hash := normalizeMagnet(item.Magnet, item.Hash, item.Title)
			if hash == "" {
				continue
			}
			item.Magnet, item.Hash = magnet, hash
			if item.Quality == "" {
				item.Quality = releaseQuality(item.Filename + " " + item.Title)
			}
			if item.Size == "" {
				item.Size = formatSourceBytes(item.SizeBytes)
			}
			if item.Codec == "" {
				item.Codec = releaseCodec(item.Title)
			}
			if item.Release == "" {
				item.Release = releaseType(item.Title)
			}
			if item.Provider != "" {
				item.Providers = []string{item.Provider}
			}
			if at, ok := seen[hash]; ok {
				old := &out[at]
				if item.Seeders > old.Seeders {
					old.Seeders = item.Seeders
				}
				found := false
				for _, p := range old.Providers {
					if p == item.Provider {
						found = true
					}
				}
				if !found && item.Provider != "" {
					old.Providers = append(old.Providers, item.Provider)
				}
				continue
			}
			seen[hash] = len(out)
			out = append(out, item)
		}
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i], out[j]
		if a.Season != b.Season {
			return a.Season > b.Season
		}
		if a.Episode != b.Episode {
			return a.Episode > b.Episode
		}
		if qualityRank(a.Quality) != qualityRank(b.Quality) {
			return qualityRank(a.Quality) > qualityRank(b.Quality)
		}
		if a.Seeders != b.Seeders {
			return a.Seeders > b.Seeders
		}
		return a.Uploaded > b.Uploaded
	})
	return out
}
func (s *sourceService) movieYTS(ctx context.Context, imdb string) ([]magnetChoice, error) {
	var payload struct {
		Status string `json:"status"`
		Data   struct {
			Movie struct {
				Title     string `json:"title"`
				LongTitle string `json:"title_long"`
				IMDB      string `json:"imdb_code"`
				Torrents  []struct {
					Hash     string       `json:"hash"`
					Magnet   string       `json:"magnet_url"`
					Quality  string       `json:"quality"`
					Type     string       `json:"type"`
					Codec    string       `json:"video_codec"`
					BitDepth string       `json:"bit_depth"`
					Audio    string       `json:"audio_channels"`
					Seeds    sourceNumber `json:"seeds"`
					Peers    sourceNumber `json:"peers"`
					Size     string       `json:"size"`
					Bytes    sourceNumber `json:"size_bytes"`
					Date     sourceNumber `json:"date_uploaded_unix"`
				} `json:"torrents"`
			} `json:"movie"`
		} `json:"data"`
	}
	if err := s.get(ctx, s.yts+"?imdb_id="+url.QueryEscape(imdb), &payload); err != nil {
		return nil, err
	}
	m := payload.Data.Movie
	if m.IMDB != "" && normalizeIMDB(m.IMDB) != imdb {
		return nil, fmt.Errorf("返回的 IMDb ID 不匹配")
	}
	items := []magnetChoice{}
	title := m.LongTitle
	if title == "" {
		title = m.Title
	}
	for _, t := range m.Torrents {
		name := strings.TrimSpace(title + " " + t.Quality + " " + t.Type + " " + t.Codec)
		magnet, hash := normalizeMagnet(t.Magnet, t.Hash, name)
		if hash == "" {
			continue
		}
		items = append(items, magnetChoice{Title: name, Filename: name, Magnet: magnet, Hash: hash, Quality: t.Quality, Provider: "YTS", Release: releaseType(t.Type), Codec: releaseCodec(t.Codec), BitDepth: t.BitDepth, Audio: t.Audio, Seeders: int(t.Seeds), Peers: int(t.Peers), Size: t.Size, SizeBytes: int64(t.Bytes), Uploaded: int64(t.Date)})
	}
	return items, nil
}
func (s *sourceService) movieTorrentio(ctx context.Context, imdb string) ([]magnetChoice, error) {
	var payload struct {
		Streams []struct {
			Name  string `json:"name"`
			Title string `json:"title"`
			Hash  string `json:"infoHash"`
			Hints struct {
				Filename string `json:"filename"`
			} `json:"behaviorHints"`
		} `json:"streams"`
	}
	target := strings.TrimRight(s.torrentio, "/") + "/providers=thepiratebay,yts,eztv,1337x,torrentgalaxy|sort=quality/stream/movie/" + imdb + ".json"
	if err := s.get(ctx, target, &payload); err != nil {
		return nil, err
	}
	items := []magnetChoice{}
	for _, stream := range payload.Streams {
		title := strings.TrimSpace(strings.Split(stream.Title, "\n")[0])
		if title == "" {
			title = stream.Name
		}
		magnet, hash := normalizeMagnet("", stream.Hash, title)
		if hash == "" || title == "" {
			continue
		}
		filename := stream.Hints.Filename
		if filename == "" {
			filename = title
		}
		item := magnetChoice{Title: title, Filename: filename, Hash: hash, Magnet: magnet, Provider: "Torrentio", Quality: releaseQuality(filename + " " + stream.Title)}
		if m := metaSeeders.FindStringSubmatch(stream.Title); len(m) > 1 {
			item.Seeders, _ = strconv.Atoi(m[1])
		}
		if m := metaProvider.FindStringSubmatch(stream.Title); len(m) > 1 {
			item.Provider = m[1]
		}
		if m := metaSize.FindStringSubmatch(stream.Title); len(m) > 2 {
			item.Size = m[1] + " " + m[2]
		}
		items = append(items, item)
	}
	return items, nil
}

func (s *sourceService) movieAPIBay(ctx context.Context, imdb string) ([]magnetChoice, error) {
	var payload []struct {
		Name     string       `json:"name"`
		Hash     string       `json:"info_hash"`
		Seeders  sourceNumber `json:"seeders"`
		Leechers sourceNumber `json:"leechers"`
		Size     sourceNumber `json:"size"`
		Added    sourceNumber `json:"added"`
		IMDB     string       `json:"imdb"`
	}
	if err := s.get(ctx, s.apibay+"?q="+url.QueryEscape(imdb), &payload); err != nil {
		return nil, err
	}
	items := make([]magnetChoice, 0, min(len(payload), 1000))
	for _, result := range payload {
		// APIBay searches by IMDb, but only accept rows that repeat the exact
		// requested identity. Do not let a broad or malformed response mix films.
		if normalizeIMDB(result.IMDB) != imdb {
			continue
		}
		title := strings.TrimSpace(html.UnescapeString(result.Name))
		if title == "" || len(title) > 1024 {
			continue
		}
		magnet, hash := normalizeMagnet("", result.Hash, title)
		if hash == "" {
			continue
		}
		filename := strings.ToValidUTF8(title, "")
		items = append(items, magnetChoice{
			Title: title, Filename: filename, Magnet: magnet, Hash: hash,
			Provider: "API Bay", Quality: releaseQuality(title), Release: releaseType(title), Codec: releaseCodec(title),
			Seeders: int(result.Seeders), Peers: int(result.Leechers), Size: formatSourceBytes(int64(result.Size)),
			SizeBytes: int64(result.Size), Uploaded: int64(result.Added),
		})
		if len(items) >= 1000 {
			break
		}
	}
	return items, nil
}

type eztvPage struct {
	IMDB     string       `json:"imdb_id"`
	Count    sourceNumber `json:"torrents_count"`
	Limit    sourceNumber `json:"limit"`
	Torrents []struct {
		IMDB     string        `json:"imdb_id"`
		Hash     string        `json:"hash"`
		Magnet   string        `json:"magnet_url"`
		Title    string        `json:"title"`
		Filename string        `json:"filename"`
		Seeds    sourceNumber  `json:"seeds"`
		Peers    sourceNumber  `json:"peers"`
		Season   sourceNumber  `json:"season"`
		Episode  *sourceNumber `json:"episode"`
		Bytes    sourceNumber  `json:"size_bytes"`
		Date     sourceNumber  `json:"date_released_unix"`
	} `json:"torrents"`
}

func (s *sourceService) eztvPage(ctx context.Context, imdb string, page int) (eztvPage, error) {
	var data eztvPage
	target := s.eztv + "?imdb_id=" + strings.TrimPrefix(imdb, "tt") + "&limit=100&page=" + strconv.Itoa(page)
	if err := s.get(ctx, target, &data); err != nil {
		return data, err
	}
	if data.Count > 0 && normalizeIMDB(data.IMDB) != imdb {
		return data, fmt.Errorf("返回的 IMDb ID 不匹配")
	}
	return data, nil
}
func normalizeEZTV(page eztvPage, imdb string) []magnetChoice {
	items := []magnetChoice{}
	for _, t := range page.Torrents {
		if t.IMDB != "" && normalizeIMDB(t.IMDB) != imdb {
			continue
		}
		title := t.Filename
		if title == "" {
			title = t.Title
		}
		magnet, hash := normalizeMagnet(t.Magnet, t.Hash, title)
		if hash == "" {
			continue
		}
		episode := 0
		if t.Episode != nil {
			episode = int(*t.Episode)
		}
		items = append(items, magnetChoice{Title: title, Filename: title, Hash: hash, Magnet: magnet, Provider: "EZTV", Quality: releaseQuality(title), Seeders: int(t.Seeds), Peers: int(t.Peers), Season: int(t.Season), Episode: episode, Pack: t.Season > 0 && t.Episode != nil && episode == 0, SizeBytes: int64(t.Bytes), Uploaded: int64(t.Date)})
	}
	return items
}
func (s *sourceService) television(ctx context.Context, imdb string) (sourceResult, error) {
	first, err := s.eztvPage(ctx, imdb, 1)
	if err != nil {
		return sourceResult{}, err
	}
	limit := int(first.Limit)
	if limit < 1 {
		limit = 100
	}
	pages := (int(first.Count) + limit - 1) / limit
	if pages < 1 {
		pages = 1
	}
	partial := pages > 50
	if pages > 50 {
		pages = 50
	}
	pageItems := make([][]magnetChoice, pages)
	pageItems[0] = normalizeEZTV(first, imdb)
	var mu sync.Mutex
	var wg sync.WaitGroup
	failed := 0
	next := 2
	for worker := 0; worker < min(4, pages-1); worker++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for {
				mu.Lock()
				page := next
				next++
				mu.Unlock()
				if page > pages {
					return
				}
				data, e := s.eztvPage(ctx, imdb, page)
				if e != nil {
					mu.Lock()
					failed++
					mu.Unlock()
					continue
				}
				pageItems[page-1] = normalizeEZTV(data, imdb)
			}
		}()
	}
	wg.Wait()
	items := mergeChoices(pageItems...)
	status := "ok"
	message := ""
	if partial || failed > 0 {
		status = "partial"
		message = "部分分页未加载，可重试补齐"
	}
	return sourceResult{IMDBID: imdb, Items: items, Total: int(first.Count), Partial: partial || failed > 0, Providers: []providerStatus{{Name: "EZTV", Status: status, Count: len(items), Message: message}}}, nil
}
func (s *sourceService) search(ctx context.Context, kind, imdb string) sourceResult {
	key := kind + ":" + imdb
	s.mu.Lock()
	cached, ok := s.cache[key]
	s.mu.Unlock()
	if ok && time.Now().Before(cached.until) {
		return cached.result
	}
	result := sourceResult{IMDBID: imdb, Items: []magnetChoice{}, Providers: []providerStatus{}}
	if kind == "tv" {
		r, e := s.television(ctx, imdb)
		if e != nil {
			result.Partial = true
			result.Providers = append(result.Providers, providerStatus{Name: "EZTV", Status: "error", Message: e.Error(), Attempts: sourceErrorAttempts(e)})
		} else {
			result = r
		}
	} else {
		var wg sync.WaitGroup
		lists := make([][]magnetChoice, 3)
		statuses := make([]providerStatus, 3)
		names := []string{"YTS", "Torrentio", "API Bay"}
		for i, name := range names {
			wg.Add(1)
			go func(i int, name string) {
				defer wg.Done()
				var e error
				switch i {
				case 0:
					lists[i], e = s.movieYTS(ctx, imdb)
				case 1:
					lists[i], e = s.movieTorrentio(ctx, imdb)
				default:
					lists[i], e = s.movieAPIBay(ctx, imdb)
				}
				statuses[i] = providerStatus{Name: name, Status: "ok", Count: len(lists[i])}
				if e != nil {
					statuses[i].Status = "error"
					statuses[i].Message = e.Error()
					statuses[i].Attempts = sourceErrorAttempts(e)
				}
			}(i, name)
		}
		wg.Wait()
		result.Items = mergeChoices(lists...)
		result.Total = len(result.Items)
		result.Providers = statuses
		for _, p := range statuses {
			if p.Status == "error" {
				result.Partial = true
			}
		}
	}
	// Empty failures are retried, and partial results are never cached as complete.
	if !result.Partial {
		s.cacheResult(key, result)
	}
	return result
}
func (s *Server) nativeSources(w http.ResponseWriter, r *http.Request, identity sourceIdentity) {
	started := time.Now()
	if s.fixture {
		items := []magnetChoice{{Title: "预览资源 1080p WEB-DL", Quality: "1080p", Provider: "预览", Codec: "HEVC", Size: "1.2 GB", Seeders: 8, Magnet: "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10", Season: 1, Episode: 1}}
		writeJSON(w, 200, map[string]interface{}{"identity": identity, "configured": true, "fixture": true, "items": items, "providers": []providerStatus{{Name: "预览", Status: "ok", Count: 1}}})
		return
	}
	token := s.tmdbCredential()
	if token == "" {
		catalogError(w, 503, "TMDB 连接尚未就绪")
		return
	}
	var ids struct {
		IMDB string `json:"imdb_id"`
	}
	status, err := s.catalog.get(r.Context(), token, "/"+identity.Kind+"/"+strconv.Itoa(identity.TMDBID)+"/external_ids", url.Values{}, &ids)
	if err != nil {
		log.Printf("torrent_search kind=%s status=error stage=tmdb_ids elapsed_ms=%d", identity.Kind, time.Since(started).Milliseconds())
		catalogError(w, status, err.Error())
		return
	}
	imdb := normalizeIMDB(ids.IMDB)
	if imdb == "" {
		log.Printf("torrent_search kind=%s status=unavailable stage=tmdb_ids elapsed_ms=%d", identity.Kind, time.Since(started).Milliseconds())
		catalogError(w, 404, "该影片暂无 IMDb ID，无法匹配种子")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	var result sourceResult
	if provider := r.URL.Query().Get("provider"); provider != "" {
		result = s.sources.movieProvider(ctx, provider, imdb)
	} else {
		result = s.sources.search(ctx, identity.Kind, imdb)
	}
	if identity.Kind == "tv" && len(result.Items) > 0 {
		result = s.validateSeriesSources(ctx, token, identity.TMDBID, result)
	}
	searchStatus := "ok"
	if result.Partial {
		searchStatus = "partial"
	}
	log.Printf("torrent_search kind=%s status=%s provider_count=%d item_count=%d partial=%t elapsed_ms=%d", identity.Kind, searchStatus, len(result.Providers), len(result.Items), result.Partial, time.Since(started).Milliseconds())
	writeJSON(w, 200, map[string]interface{}{"identity": identity, "imdbId": imdb, "configured": true, "fixture": false, "items": result.Items, "providers": result.Providers, "partial": result.Partial, "total": result.Total})
}

func sourceErrorAttempts(err error) int {
	var failure *sourceFetchError
	if errors.As(err, &failure) {
		return failure.Attempts
	}
	return 0
}

func compactSourceTitle(title string) string {
	var b strings.Builder
	for _, c := range strings.ToLower(title) {
		if unicode.IsLetter(c) || unicode.IsDigit(c) {
			b.WriteRune(c)
		}
	}
	return b.String()
}

// Some EZTV records have a correct-looking IMDb field but an unrelated release
// name. The reference script checks IDs only. Validate TMDB names/aliases before
// offering such records as episodes of the selected series.
func (s *Server) validateSeriesSources(ctx context.Context, token string, id int, result sourceResult) sourceResult {
	var title tmdbTitle
	path := "/tv/" + strconv.Itoa(id)
	if _, err := s.catalog.get(ctx, token, path, url.Values{"append_to_response": {"credits,external_ids"}}, &title); err != nil {
		return result
	}
	aliases := []string{}
	add := func(name string) {
		value := compactSourceTitle(name)
		if len([]rune(value)) >= 3 {
			aliases = append(aliases, value)
		}
	}
	add(title.Name)
	add(title.OriginalName)
	if len(aliases) == 0 {
		return result
	}
	matched := func(item magnetChoice) bool {
		name := compactSourceTitle(item.Filename + " " + item.Title)
		for _, alias := range aliases {
			if strings.Contains(name, alias) {
				return true
			}
		}
		return false
	}
	needsAliases := false
	for _, item := range result.Items {
		if !matched(item) {
			needsAliases = true
			break
		}
	}
	if needsAliases {
		var translations struct {
			Results []struct {
				Title string `json:"title"`
			} `json:"results"`
		}
		if _, err := s.catalog.get(ctx, token, path+"/alternative_titles", url.Values{}, &translations); err == nil {
			for _, t := range translations.Results {
				add(t.Title)
			}
		}
	}
	items := []magnetChoice{}
	for _, item := range result.Items {
		if matched(item) {
			items = append(items, item)
		}
	}
	if dropped := len(result.Items) - len(items); dropped > 0 {
		result.Items = items
		result.Partial = true
		result.Providers = append([]providerStatus{}, result.Providers...)
		for i := range result.Providers {
			if result.Providers[i].Name == "EZTV" {
				result.Providers[i].Status = "partial"
				result.Providers[i].Count = len(items)
				result.Providers[i].Message = fmt.Sprintf("已忽略 %d 个片名不匹配的索引记录", dropped)
			}
		}
	}
	return result
}

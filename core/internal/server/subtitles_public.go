package server

// Public subtitle adapter follows Downloads/subtitles.js: legacy OpenSubtitles
// search, then Stremio's UTF-8 download by ID. The upstream Rust v1 client stays
// intact, while the application does not require a personal subtitle API key.
import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"tv.flick.local/core/internal/subtitlemeta"
)

const maxSubtitleBytes = 8 << 20

type subtitleIdentity struct {
	Kind                 string  `json:"kind,omitempty"`
	TMDBID               int     `json:"tmdbId,omitempty"`
	IMDB                 string  `json:"imdbId,omitempty"`
	Title                string  `json:"title,omitempty"`
	DisplayTitle         string  `json:"displayTitle,omitempty"`
	PosterURL            string  `json:"posterUrl,omitempty"`
	BackdropThumbnailURL string  `json:"backdropThumbnailUrl,omitempty"`
	Year                 string  `json:"year,omitempty"`
	Score                float64 `json:"score,omitempty"`
	Season               int     `json:"season,omitempty"`
	Episode              int     `json:"episode,omitempty"`
	EpisodeName          string  `json:"episodeName,omitempty"`
}
type publicSubtitleService struct {
	search, download string
	client           *http.Client
	mu               sync.Mutex
	downloads        map[uint64]chan struct{}
	slots            chan struct{}
}

func newPublicSubtitleService() publicSubtitleService {
	return publicSubtitleService{search: "https://rest.opensubtitles.org/search", download: "https://subs5.strem.io/en/download/subencoding-stremio-utf8/src-api/file/", client: &http.Client{Timeout: 15 * time.Second}}
}

type publicSubtitle struct {
	FileID     sourceNumber `json:"IDSubtitleFile"`
	FileName   string       `json:"SubFileName"`
	Language   string       `json:"SubLanguageID"`
	Release    string       `json:"MovieReleaseName"`
	Downloads  sourceNumber `json:"SubDownloadsCnt"`
	Hearing    string       `json:"SubHearingImpaired"`
	Match      string       `json:"MatchedBy"`
	Season     sourceNumber `json:"SeriesSeason"`
	Episode    sourceNumber `json:"SeriesEpisode"`
	IMDB       sourceNumber `json:"IDMovieImdb"`
	ParentIMDB sourceNumber `json:"SeriesIMDBParent"`
	Name       string       `json:"MovieName"`
	Score      float64      `json:"Score"`
}

var episodeInSubtitleQuery = regexp.MustCompile(`(?i)(?:s(\d{1,2})e(\d{1,3})|\b(\d{1,2})x(\d{1,3})\b)`)
var subtitleLangCodes = map[string]string{"zh": "chi", "zh-cn": "chi", "zho": "chi", "chi": "chi", "zh-tw": "zht", "zht": "zht", "en": "eng", "eng": "eng", "ru": "rus", "uk": "ukr", "pt": "por", "pt-br": "pob", "es": "spa", "fr": "fre", "de": "ger", "ja": "jpn", "ko": "kor", "ar": "ara", "bg": "bul", "cs": "cze", "he": "heb", "be": "bel"}

func publicLanguages(value string) []string {
	result := []string{}
	seen := map[string]bool{}
	for _, part := range strings.Split(value, ",") {
		part = strings.ToLower(strings.TrimSpace(part))
		code := subtitleLangCodes[part]
		if code == "" && len(part) == 3 {
			code = part
		}
		if code != "" && !seen[code] {
			result = append(result, code)
			seen[code] = true
		}
		if len(result) == 4 {
			break
		}
	}
	if len(result) == 0 {
		return []string{"chi", "eng"}
	}
	return result
}
func subtitleLanguage(code string) string {
	for _, pair := range [][2]string{{"chi", "zh"}, {"zht", "zh-TW"}, {"eng", "en"}, {"jpn", "ja"}, {"kor", "ko"}, {"fre", "fr"}, {"ger", "de"}, {"spa", "es"}, {"rus", "ru"}} {
		if pair[0] == code {
			return pair[1]
		}
	}
	return code
}
func subtitleSearchPath(query string, identity subtitleIdentity, language string) string {
	parts := []string{}
	series := subtitleIsSeries(identity)
	if series && identity.Episode > 0 {
		parts = append(parts, "episode-"+strconv.Itoa(identity.Episode))
	}
	imdb := normalizeIMDB(identity.IMDB)
	if imdb != "" {
		parts = append(parts, "imdbid-"+strings.TrimPrefix(imdb, "tt"))
	} else {
		parts = append(parts, "query-"+url.PathEscape(query))
	}
	if series && (identity.Season > 0 || identity.Episode > 0) {
		parts = append(parts, "season-"+strconv.Itoa(identity.Season))
	}
	return "/" + strings.Join(append(parts, "sublanguageid-"+language), "/")
}

func subtitleIsSeries(identity subtitleIdentity) bool {
	return identity.Kind == "tv" || identity.Kind == "show" || identity.Kind == "series" || (identity.Kind == "" && (identity.Season > 0 || identity.Episode > 0))
}

func matchesSubtitleIdentity(row publicSubtitle, identity subtitleIdentity) bool {
	requested, _ := strconv.ParseInt(strings.TrimPrefix(normalizeIMDB(identity.IMDB), "tt"), 10, 64)
	if !subtitleIsSeries(identity) {
		return requested == 0 || row.IMDB == 0 || int64(row.IMDB) == requested
	}
	// IDMovieImdb identifies the episode, not the series used in our request.
	// The legacy search endpoint scopes missing-parent rows to that series;
	// reject a known conflicting parent, never a valid episode's own IMDb ID.
	if requested > 0 && row.ParentIMDB > 0 && int64(row.ParentIMDB) != requested {
		return false
	}
	season, episode := int(row.Season), int(row.Episode)
	if match := episodeInSubtitleQuery.FindStringSubmatch(row.FileName + " " + row.Release + " " + row.Name); match != nil {
		i := 1
		if match[1] == "" {
			i = 3
		}
		if season == 0 {
			season, _ = strconv.Atoi(match[i])
		}
		if episode == 0 {
			episode, _ = strconv.Atoi(match[i+1])
		}
	}
	if (identity.Season > 0 || identity.Episode > 0) && season > 0 && season != identity.Season {
		return false
	}
	return identity.Episode == 0 || episode == 0 || episode == identity.Episode
}
func (p *publicSubtitleService) get(ctx context.Context, target string) ([]byte, error) {
	return p.fetch(ctx, target, p.client)
}
func (p *publicSubtitleService) fetch(ctx context.Context, target string, client *http.Client) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, target, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "Flick-TV/0.1")
	req.Header.Set("Accept", "application/json, text/plain, */*")
	resp, err := client.Do(req)
	if err != nil {
		return nil, subtitleNetworkError(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, &subtitleFetchError{Code: "upstream_http", Status: resp.StatusCode, RetryAfter: subtitleRetryAfter(resp.Header.Get("Retry-After"))}
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxSubtitleBytes+1))
	if err != nil {
		return nil, subtitleNetworkError(err)
	}
	if len(data) > maxSubtitleBytes {
		return nil, fmt.Errorf("字幕文件过大")
	}
	return data, nil
}

type subtitleFetchError struct {
	Code               string
	Status, RetryAfter int
	Cause              error
}

func (e *subtitleFetchError) Error() string {
	switch e.Code {
	case "timeout":
		return "字幕下载超时，请重试"
	case "network":
		return "字幕服务连接中断，请重试"
	default:
		return fmt.Sprintf("字幕服务返回 HTTP %d，请稍后重试", e.Status)
	}
}
func (e *subtitleFetchError) Unwrap() error { return e.Cause }
func subtitleNetworkError(err error) error {
	code := "network"
	var ne net.Error
	if errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &ne) && ne.Timeout()) {
		code = "timeout"
	}
	return &subtitleFetchError{Code: code, Cause: err}
}
func subtitleRetryAfter(value string) int {
	if seconds, err := strconv.Atoi(value); err == nil && seconds > 0 {
		return seconds
	}
	if at, err := http.ParseTime(value); err == nil {
		return max(0, int(time.Until(at).Seconds()+1))
	}
	return 0
}
func (s *Server) publicSubtitleSearch(w http.ResponseWriter, r *http.Request, body map[string]interface{}) {
	searchStarted := time.Now()
	var payload struct {
		Query, Title, Languages string
		Context                 subtitleIdentity `json:"subtitleContext"`
	}
	data, _ := json.Marshal(body)
	_ = json.Unmarshal(data, &payload)
	query := strings.TrimSpace(payload.Query)
	if query == "" {
		query = strings.TrimSpace(payload.Title)
	}
	identity := payload.Context
	if subtitleIsSeries(identity) {
		identity.Kind = "tv"
	}
	if identity.Title != "" && payload.Query != "" && !strings.EqualFold(strings.TrimSpace(payload.Query), strings.TrimSpace(identity.Title)) {
		identity.IMDB = ""
	}
	if query == "" && normalizeIMDB(identity.IMDB) == "" {
		catalogError(w, 400, "请输入片名")
		return
	}
	if len(query) > 512 || identity.Season < 0 || identity.Season > 1000 || identity.Episode < 0 || identity.Episode > 10000 {
		catalogError(w, 400, "字幕搜索条件无效")
		return
	}
	if match := episodeInSubtitleQuery.FindStringSubmatch(query); match != nil {
		i := 1
		if match[1] == "" {
			i = 3
		}
		if identity.Episode == 0 {
			identity.Kind = "tv"
			identity.Season, _ = strconv.Atoi(match[i])
			identity.Episode, _ = strconv.Atoi(match[i+1])
		}
		query = strings.Trim(query[:strings.Index(strings.ToLower(query), strings.ToLower(match[0]))], " ._-·")
	}
	languages := publicLanguages(payload.Languages)
	type searchResult struct {
		rows   []publicSubtitle
		failed bool
	}
	results := make([]searchResult, len(languages))
	var wg sync.WaitGroup
	for i, language := range languages {
		wg.Add(1)
		go func(index int, language string) {
			defer wg.Done()
			data, err := s.publicSubs.get(r.Context(), s.publicSubs.search+subtitleSearchPath(query, identity, language))
			if err != nil || json.Unmarshal(data, &results[index].rows) != nil {
				results[index].failed = true
			}
		}(i, language)
	}
	wg.Wait()
	var all []publicSubtitle
	failures := 0
	for i, result := range results {
		if result.failed {
			failures++
			continue
		}
		for _, row := range result.rows {
			if int64(row.FileID) <= 0 || row.Language != languages[i] {
				continue
			}
			if !matchesSubtitleIdentity(row, identity) {
				continue
			}
			all = append(all, row)
		}
	}
	searchStatus := "ok"
	if failures == len(languages) {
		searchStatus = "error"
	} else if failures > 0 {
		searchStatus = "partial"
	}
	log.Printf("subtitle_search status=%s language_count=%d failed_languages=%d matched_rows=%d elapsed_ms=%d", searchStatus, len(languages), failures, len(all), time.Since(searchStarted).Milliseconds())
	if failures == len(languages) {
		catalogError(w, 502, "字幕服务暂时不可用，请稍后重试")
		return
	}
	priority := map[string]int{}
	for i, language := range languages {
		priority[language] = i
	}
	sort.SliceStable(all, func(i, j int) bool {
		if priority[all[i].Language] != priority[all[j].Language] {
			return priority[all[i].Language] < priority[all[j].Language]
		}
		if all[i].Score != all[j].Score {
			return all[i].Score > all[j].Score
		}
		return all[i].Downloads > all[j].Downloads
	})
	items := []map[string]interface{}{}
	seen := map[sourceNumber]bool{}
	for _, row := range all {
		if seen[row.FileID] {
			continue
		}
		seen[row.FileID] = true
		locale, _ := body["locale"].(string)
		meta := subtitlemeta.Describe(subtitlemeta.Input{ID: uint64(row.FileID), Language: row.Language, Codec: strings.TrimPrefix(filepath.Ext(row.FileName), "."), SDH: row.Hearing == "1"}, locale)
		items = append(items, map[string]interface{}{"fileId": row.FileID, "fileName": row.FileName, "language": subtitleLanguage(row.Language), "release": row.Release, "downloads": row.Downloads, "hashMatch": strings.Contains(row.Match, "moviehash"), "hearingImpaired": row.Hearing == "1", "provider": "opensubtitles-public", "track": meta})
		if len(items) >= 60 {
			break
		}
	}
	writeJSON(w, 200, map[string]interface{}{"items": items, "query": query, "matchMode": map[bool]string{true: "imdb", false: "title"}[normalizeIMDB(identity.IMDB) != ""], "partial": failures > 0})
}
func (s *Server) publicSubtitleDownload(w http.ResponseWriter, r *http.Request, body map[string]interface{}) {
	var payload struct {
		FileID   uint64 `json:"fileId"`
		Language string `json:"language"`
	}
	raw, _ := json.Marshal(body)
	if json.Unmarshal(raw, &payload) != nil || payload.FileID == 0 {
		catalogError(w, 400, "字幕文件编号无效")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	started, attempts, cached := time.Now(), 0, false
	var downloadErr error
	defer func() { logSubtitleDownload(started, attempts, cached, downloadErr) }()
	unlock, err := s.publicSubs.lockDownload(ctx, payload.FileID)
	if err != nil {
		downloadErr = subtitleNetworkError(err)
		subtitleDownloadError(w, downloadErr, attempts)
		return
	}
	defer unlock()
	cacheDir := filepath.Join(s.stateDir, "subtitles", "public-cache")
	cachePath := filepath.Join(cacheDir, strconv.FormatUint(payload.FileID, 10)+".json")
	if s.stateDir != "" {
		if info, err := os.Stat(cachePath); err == nil && info.Size() <= maxSubtitleBytes && time.Since(info.ModTime()) < 30*24*time.Hour {
			if raw, err := os.ReadFile(cachePath); err == nil {
				var value map[string]interface{}
				if json.Unmarshal(raw, &value) == nil {
					cached = true
					value["cached"] = true
					value["language"] = payload.Language
					value["downloadAttempts"] = 0
					writeJSON(w, 200, value)
					return
				}
			}
		}
	}
	data, attempts, err := s.publicSubs.fetchDownload(ctx, payload.FileID)
	if err == nil && bytes.HasPrefix(data, []byte{0x1f, 0x8b}) {
		var gz *gzip.Reader
		gz, err = gzip.NewReader(bytes.NewReader(data))
		if err == nil {
			data, err = io.ReadAll(io.LimitReader(gz, maxSubtitleBytes+1))
			gz.Close()
		}
	}
	if err != nil {
		downloadErr = err
		subtitleDownloadError(w, err, attempts)
		return
	}
	if len(data) > maxSubtitleBytes || !utf8.Valid(data) {
		downloadErr = fmt.Errorf("字幕文件编码无效，请选择其他版本")
		subtitleDownloadError(w, downloadErr, attempts)
		return
	}
	text := strings.TrimPrefix(string(data), "\ufeff")
	ext := "srt"
	if strings.Contains(strings.ToLower(text), "[events]") {
		ext = "ass"
	} else if strings.HasPrefix(text, "WEBVTT") {
		ext = "vtt"
	}
	if !strings.Contains(text, "-->") && ext != "ass" {
		downloadErr = fmt.Errorf("下载结果不是有效的文本字幕，请选择其他版本")
		subtitleDownloadError(w, downloadErr, attempts)
		return
	}
	value := map[string]interface{}{"text": text, "extension": ext, "language": payload.Language, "fileName": strconv.FormatUint(payload.FileID, 10) + "." + ext, "cached": false, "downloadAttempts": attempts}
	if s.stateDir != "" {
		if os.MkdirAll(cacheDir, 0700) == nil {
			raw, _ := json.Marshal(value)
			if os.WriteFile(cachePath+".tmp", raw, 0600) == nil {
				_ = os.Rename(cachePath+".tmp", cachePath)
			}
			trimSubtitleCache(cacheDir)
		}
	}
	writeJSON(w, 200, value)
}
func trimSubtitleCache(dir string) {
	entries, _ := os.ReadDir(dir)
	var files []os.FileInfo
	var total int64
	for _, entry := range entries {
		if !entry.IsDir() {
			if info, err := entry.Info(); err == nil {
				files = append(files, info)
				total += info.Size()
			}
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].ModTime().Before(files[j].ModTime()) })
	for _, info := range files {
		if total <= 32<<20 {
			break
		}
		if os.Remove(filepath.Join(dir, info.Name())) == nil {
			total -= info.Size()
		}
	}
}

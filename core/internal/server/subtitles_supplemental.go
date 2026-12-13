package server

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/encoding"
	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/traditionalchinese"
	"golang.org/x/text/transform"
	"tv.flick.local/core/internal/subtitlemeta"
)

const (
	supplementalSubtitleTimeout = 7 * time.Second
	supplementalSubtitleLimit   = 2 << 20
	supplementalSubtitleTTL     = 30 * time.Minute
	maxSupplementalSubtitleIDs  = 2048
	maxSupplementalArchiveFiles = 256
	maxSupplementalArchiveRead  = 32 << 20
	maxSupplementalDownload     = 32 << 20
)

type supplementalSubtitleFile struct {
	URL          string
	Host         string
	FileName     string
	Language     string
	EncodingHint string
	Release      string
	ExpiresAt    time.Time
}

type supplementalSubtitle struct {
	ID       uint64
	Provider string
	FileName string
	Language string
	Release  string
}

func (s *Server) supplementalSubtitleSearch(w http.ResponseWriter, r *http.Request, body map[string]interface{}, provider string) {
	var payload struct {
		Query, Title, Languages, Locale string
		Context                         subtitleIdentity `json:"subtitleContext"`
	}
	raw, _ := json.Marshal(body)
	if json.Unmarshal(raw, &payload) != nil || (provider != "xunlei" && provider != "shooter") {
		catalogError(w, http.StatusBadRequest, "字幕来源无效")
		return
	}
	targetLanguage := requestedChineseSubtitleLanguage(payload.Languages)
	if !supplementalSubtitleContextEligible(payload.Context, targetLanguage) {
		catalogError(w, http.StatusBadRequest, "该来源仅搜索非中文原片的中文字幕；电视剧需要有效的季集信息")
		return
	}
	query := strings.TrimSpace(payload.Query)
	if query == "" {
		query = strings.TrimSpace(payload.Title)
	}
	if query == "" {
		query = strings.TrimSpace(payload.Context.Title)
	}
	if query == "" || len(query) > 512 {
		catalogError(w, http.StatusBadRequest, "字幕搜索片名无效")
		return
	}
	// If the user did not edit the prefilled original title, domestic subtitle
	// catalogs often match the localized title more reliably.
	if payload.Context.DisplayTitle != "" &&
		strings.EqualFold(strings.TrimSpace(query), strings.TrimSpace(payload.Context.Title)) &&
		containsHan(payload.Context.DisplayTitle) {
		query = strings.TrimSpace(payload.Context.DisplayTitle)
	}
	if subtitleIsSeries(payload.Context) {
		query = supplementalEpisodeQuery(query, payload.Context.Season, payload.Context.Episode)
	}
	if query == "" || len(query) > 512 {
		catalogError(w, http.StatusBadRequest, "字幕搜索片名无效")
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), supplementalSubtitleTimeout)
	defer cancel()
	started := time.Now()
	var items []supplementalSubtitle
	var err error
	switch provider {
	case "xunlei":
		items, err = s.publicSubs.searchXunlei(ctx, query, targetLanguage)
	case "shooter":
		items, err = s.publicSubs.searchShooter(ctx, query, targetLanguage)
	}
	status := "ok"
	if err != nil {
		status = "error"
		log.Printf("subtitle_search provider=%s status=%s elapsed_ms=%d", provider, status, time.Since(started).Milliseconds())
		catalogError(w, http.StatusBadGateway, "该字幕来源暂时不可用")
		return
	}
	log.Printf("subtitle_search provider=%s status=%s matched_rows=%d elapsed_ms=%d", provider, status, len(items), time.Since(started).Milliseconds())
	responseItems := make([]map[string]interface{}, 0, len(items))
	for _, item := range items {
		row := map[string]interface{}{
			"fileId": item.ID, "fileName": item.FileName, "release": item.Release,
			"language": subtitleLanguage(item.Language), "languageLabel": subtitleLanguageLabel(item.Language),
			"provider": item.Provider, "downloadsKnown": false, "hashMatch": false,
			"hearingImpaired": false,
		}
		if item.Language == "chi" || item.Language == "zht" {
			row["track"] = subtitlemeta.Describe(subtitlemeta.Input{
				ID: item.ID, Language: item.Language,
				Codec: strings.TrimPrefix(filepath.Ext(item.FileName), "."),
			}, payload.Locale)
		}
		responseItems = append(responseItems, row)
	}
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"items": responseItems, "provider": provider, "matchMode": "title", "partial": false,
	})
}

func supplementalSubtitleContextEligible(identity subtitleIdentity, targetLanguage string) bool {
	if targetLanguage == "" || !isNonChineseOriginalLanguage(identity.OriginalLanguage) {
		return false
	}
	switch strings.ToLower(strings.TrimSpace(identity.Kind)) {
	case "movie":
		return true
	case "tv", "show", "series":
		// Season zero is valid for specials, but each request must identify
		// one concrete episode so these title-only catalogs do not search an
		// entire series and return unrelated subtitles.
		return identity.Season >= 0 && identity.Episode > 0
	default:
		return false
	}
}

var supplementalEpisodePattern = regexp.MustCompile(`(?i)(?:\bS(\d{1,2})\s*E(\d{1,3})\b|\b(\d{1,2})x(\d{1,3})\b)`)

func supplementalEpisodeQuery(query string, season, episode int) string {
	query = strings.TrimSpace(query)
	if query == "" || season < 0 || episode <= 0 {
		return query
	}
	if supplementalEpisodePattern.MatchString(query) {
		// Keep an explicitly entered episode marker intact. The search box is
		// user-editable, so do not silently rewrite a deliberate query.
		return query
	}
	return fmt.Sprintf("%s S%02dE%02d", query, season, episode)
}

func requestedChineseSubtitleLanguage(value string) string {
	for _, part := range strings.Split(value, ",") {
		code := strings.ToLower(strings.TrimSpace(part))
		switch code {
		case "chi", "zho", "zh", "zh-cn", "zh-hans", "zh-sg", "zh-hans-cn":
			return "chi"
		case "zht", "zh-tw", "zh-hant", "zh-hk", "zh-mo", "zh-hant-tw":
			return "zht"
		}
	}
	return ""
}

func isNonChineseOriginalLanguage(value string) bool {
	code := strings.ToLower(strings.TrimSpace(value))
	if code == "" {
		return false
	}
	base := strings.SplitN(strings.ReplaceAll(code, "_", "-"), "-", 2)[0]
	switch base {
	case "zh", "zho", "chi", "cmn", "yue", "wuu", "nan", "hak", "gan", "hsn",
		"cdo", "cjy", "cpx", "czh", "czo", "mnp", "lzh", "och", "ltc":
		return false
	default:
		return true
	}
}

func containsHan(value string) bool {
	for _, r := range value {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}

func subtitleLanguageLabel(code string) string {
	switch code {
	case "chi":
		return "简体中文"
	case "zht":
		return "繁体中文"
	default:
		return "中文字幕"
	}
}

func (p *publicSubtitleService) searchXunlei(ctx context.Context, query, targetLanguage string) ([]supplementalSubtitle, error) {
	endpoint, err := url.Parse(p.xunleiSearch)
	if err != nil {
		return nil, fmt.Errorf("invalid Xunlei endpoint")
	}
	values := endpoint.Query()
	values.Set("name", query)
	endpoint.RawQuery = values.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return nil, err
	}
	data, err := p.fetchRequestWithRetry(ctx, req, p.client, supplementalSubtitleLimit)
	if err != nil {
		return nil, err
	}
	var response struct {
		Code json.Number `json:"code"`
		Data []struct {
			URL        string   `json:"url"`
			Ext        string   `json:"ext"`
			Name       string   `json:"name"`
			SimpleName string   `json:"simple_name"`
			Languages  []string `json:"languages"`
		} `json:"data"`
	}
	decoder := json.NewDecoder(strings.NewReader(string(data)))
	decoder.UseNumber()
	if decoder.Decode(&response) != nil || response.Code.String() != "0" || response.Data == nil {
		return nil, fmt.Errorf("invalid Xunlei response")
	}
	items := make([]supplementalSubtitle, 0, len(response.Data))
	seen := make(map[string]bool)
	for _, row := range response.Data {
		code, known := detectChineseSubtitleLanguage(row.Languages, row.SimpleName, row.Name)
		if !known {
			code = "zh"
		}
		if code != "zh" && code != targetLanguage {
			continue
		}
		name := safeSupplementalSubtitleName(row.Name, query, row.Ext)
		if name == "" {
			continue
		}
		item, ok := p.rememberSupplementalSubtitle("xunlei", row.URL, name, code, targetLanguage)
		if !ok || seen[item.FileName+"\x00"+row.URL] {
			continue
		}
		seen[item.FileName+"\x00"+row.URL] = true
		items = append(items, item)
		if len(items) == 30 {
			break
		}
	}
	return items, nil
}

func (p *publicSubtitleService) searchShooter(ctx context.Context, query, targetLanguage string) ([]supplementalSubtitle, error) {
	endpoint, err := url.Parse(p.shooterSearch)
	if err != nil {
		return nil, fmt.Errorf("invalid Shooter endpoint")
	}
	form := url.Values{"format": {"json"}, "lang": {"Chn"}, "pathinfo": {query}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint.String(), strings.NewReader(form.Encode()))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	data, err := p.fetchRequest(ctx, req, p.client, supplementalSubtitleLimit)
	if err != nil {
		return nil, err
	}
	if len(data) == 1 && data[0] == 0xff {
		return nil, nil
	}
	var response []struct {
		Description string `json:"Desc"`
		Files       []struct {
			Ext  string `json:"Ext"`
			Link string `json:"Link"`
		} `json:"Files"`
	}
	if json.Unmarshal(data, &response) != nil {
		return nil, fmt.Errorf("invalid Shooter response")
	}
	items := make([]supplementalSubtitle, 0)
	seen := make(map[string]bool)
	for _, row := range response {
		for _, file := range row.Files {
			code, known := detectChineseSubtitleLanguage(nil, file.Ext, row.Description)
			if !known {
				// Shooter's Chn endpoint identifies the language as Chinese but
				// does not consistently distinguish simplified from traditional.
				code = "zh"
			}
			if code != "zh" && code != targetLanguage {
				continue
			}
			name := safeSupplementalSubtitleName(row.Description, query, file.Ext)
			if name == "" {
				continue
			}
			item, ok := p.rememberSupplementalSubtitle("shooter", file.Link, name, code, targetLanguage)
			if !ok || seen[file.Link] {
				continue
			}
			seen[file.Link] = true
			items = append(items, item)
			if len(items) == 30 {
				return items, nil
			}
		}
	}
	return items, nil
}

func detectChineseSubtitleLanguage(labels []string, nameHints ...string) (string, bool) {
	text := strings.ToLower(strings.Join(append(labels, nameHints...), " "))
	simplified := strings.Contains(text, "简体") || strings.Contains(text, "簡體") ||
		strings.Contains(text, "simplified") || strings.Contains(text, ".chs") ||
		strings.Contains(text, ".sc.") || strings.Contains(text, "_chs") ||
		strings.Contains(text, " gb2312") || strings.Contains(text, " gbk")
	traditional := strings.Contains(text, "繁体") || strings.Contains(text, "繁體") ||
		strings.Contains(text, "traditional") || strings.Contains(text, ".cht") ||
		strings.Contains(text, ".tc.") || strings.Contains(text, "_cht") ||
		strings.Contains(text, "big5")
	if simplified == traditional {
		return "", false
	}
	if simplified {
		return "chi", true
	}
	return "zht", true
}

func safeSupplementalSubtitleName(name, fallback, extension string) string {
	name = strings.TrimSpace(strings.ReplaceAll(name, "\\", "/"))
	if name == "" {
		name = fallback
	}
	name = path.Base(name)
	ext := strings.TrimPrefix(strings.ToLower(strings.TrimSpace(extension)), ".")
	if !validSupplementalSubtitleExtension(ext) {
		ext = strings.TrimPrefix(strings.ToLower(filepath.Ext(name)), ".")
	}
	if !validSupplementalSubtitleExtension(ext) {
		return ""
	}
	if !strings.EqualFold(filepath.Ext(name), "."+ext) {
		name += "." + ext
	}
	var clean strings.Builder
	for _, r := range name {
		if unicode.IsControl(r) {
			continue
		}
		clean.WriteRune(r)
		if clean.Len() > 512 {
			return ""
		}
	}
	return strings.TrimSpace(clean.String())
}

func validSupplementalSubtitleExtension(extension string) bool {
	switch strings.ToLower(extension) {
	case "srt", "ass", "ssa", "vtt", "zip":
		return true
	default:
		return false
	}
}

func normalizeSupplementalSubtitleData(data []byte, language string) ([]byte, string, error) {
	if len(data) == 0 || len(data) > maxSupplementalDownload {
		return nil, "", fmt.Errorf("字幕文件为空或过大")
	}
	if bytes.HasPrefix(data, []byte("PK\x03\x04")) || bytes.HasPrefix(data, []byte("PK\x05\x06")) {
		text, extension, err := extractSupplementalSubtitleArchive(data, language)
		return text, extension, err
	}
	if len(data) > maxSubtitleBytes {
		return nil, "", fmt.Errorf("字幕文件为空或过大")
	}
	text, err := decodeSupplementalSubtitleText(data, language)
	if err != nil {
		return nil, "", err
	}
	return text, supplementalSubtitleExtension(text), nil
}

func extractSupplementalSubtitleArchive(data []byte, language string) ([]byte, string, error) {
	archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return nil, "", fmt.Errorf("字幕压缩包无效")
	}
	if len(archive.File) > maxSupplementalArchiveFiles {
		return nil, "", fmt.Errorf("字幕压缩包内文件过多")
	}
	type candidate struct {
		file     *zip.File
		priority int
	}
	candidates := make([]candidate, 0, len(archive.File))
	for _, entry := range archive.File {
		if entry.FileInfo().IsDir() || entry.Mode()&0o170000 == 0o120000 {
			continue
		}
		extension := strings.TrimPrefix(strings.ToLower(filepath.Ext(entry.Name)), ".")
		priority := supplementalArchiveLanguagePriority(entry.Name, language)
		switch extension {
		case "srt":
		case "ass", "ssa":
			priority += 1
		case "vtt":
			priority += 2
		default:
			continue
		}
		if entry.UncompressedSize64 > maxSubtitleBytes || entry.UncompressedSize64 > maxSupplementalArchiveRead {
			continue
		}
		candidates = append(candidates, candidate{file: entry, priority: priority})
	}
	sort.SliceStable(candidates, func(i, j int) bool {
		return candidates[i].priority < candidates[j].priority
	})
	readBytes := int64(0)
	for _, candidate := range candidates {
		entry := candidate.file
		remaining := int64(maxSupplementalArchiveRead) - readBytes
		if remaining <= 0 || entry.UncompressedSize64 > uint64(remaining) {
			continue
		}
		file, openErr := entry.Open()
		if openErr != nil {
			continue
		}
		readLimit := int64(maxSubtitleBytes + 1)
		if remaining+1 < readLimit {
			readLimit = remaining + 1
		}
		content, readErr := io.ReadAll(io.LimitReader(file, readLimit))
		_ = file.Close()
		readBytes += int64(len(content))
		if readErr != nil || len(content) > maxSubtitleBytes || int64(len(content)) > remaining {
			continue
		}
		extension := strings.TrimPrefix(strings.ToLower(filepath.Ext(entry.Name)), ".")
		decoded, decodeErr := decodeSupplementalSubtitleText(content, language)
		if decodeErr == nil {
			return decoded, extension, nil
		}
	}
	return nil, "", fmt.Errorf("字幕压缩包中没有可读取的字幕文件")
}

func supplementalArchiveLanguagePriority(name, language string) int {
	lower := strings.ToLower(name)
	simplified := strings.Contains(lower, "简体") || strings.Contains(lower, "简中") ||
		strings.Contains(lower, ".chs") || strings.Contains(lower, "_chs") ||
		strings.Contains(lower, "gb2312") || strings.Contains(lower, "gbk") ||
		strings.Contains(lower, "gb18030") || strings.Contains(lower, "simplified")
	traditional := strings.Contains(lower, "繁体") || strings.Contains(lower, "繁中") ||
		strings.Contains(lower, ".cht") || strings.Contains(lower, "_cht") ||
		strings.Contains(lower, "big5") || strings.Contains(lower, "traditional")
	switch language {
	case "zht":
		if traditional {
			return 0
		}
		if simplified {
			return 4
		}
	case "chi":
		if simplified {
			return 0
		}
		if traditional {
			return 4
		}
	}
	return 2
}

func decodeSupplementalSubtitleText(data []byte, language string) ([]byte, error) {
	data = bytes.TrimPrefix(data, []byte{0xef, 0xbb, 0xbf})
	if validSubtitleText(data) {
		return data, nil
	}
	charsets := []encoding.Encoding{
		simplifiedchinese.GB18030,
		traditionalchinese.Big5,
	}
	if language == "zht" {
		charsets[0], charsets[1] = charsets[1], charsets[0]
	}
	for _, charset := range charsets {
		decoded, _, err := transform.Bytes(charset.NewDecoder(), data)
		if err == nil && validSubtitleText(decoded) {
			return decoded, nil
		}
	}
	return nil, fmt.Errorf("字幕文件编码无效或内容格式不受支持")
}

func supplementalSubtitleExtension(data []byte) string {
	text := strings.TrimSpace(strings.TrimPrefix(string(data), "\ufeff"))
	if strings.Contains(strings.ToLower(text), "[events]") {
		return "ass"
	}
	if strings.HasPrefix(strings.ToUpper(text), "WEBVTT") {
		return "vtt"
	}
	return "srt"
}

func validSubtitleText(data []byte) bool {
	if !utf8.Valid(data) {
		return false
	}
	text := strings.TrimSpace(strings.TrimPrefix(string(data), "\ufeff"))
	if text == "" {
		return false
	}
	lower := strings.ToLower(text)
	return strings.Contains(text, "-->") || strings.Contains(lower, "[events]")
}

/*
	The normalizer intentionally lives only on the two supplemental Chinese
	subtitle providers. The legacy OpenSubtitles download contract remains
	UTF-8 SRT and is validated by its existing path.
*/

func validateSupplementalSubtitleURL(provider, rawURL string) (*url.URL, string, error) {
	parsed, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || parsed.Scheme != "https" || parsed.User != nil || parsed.Fragment != "" {
		return nil, "", fmt.Errorf("invalid supplemental subtitle URL")
	}
	port := parsed.Port()
	if port != "" && port != "443" {
		return nil, "", fmt.Errorf("invalid supplemental subtitle URL")
	}
	host := strings.ToLower(parsed.Hostname())
	switch provider {
	case "xunlei":
		extension := strings.TrimPrefix(strings.ToLower(path.Ext(parsed.Path)), ".")
		if host != "subtitle.v.geilijiasu.com" || (extension != "" && !validSupplementalSubtitleExtension(extension)) {
			return nil, "", fmt.Errorf("invalid Xunlei subtitle URL")
		}
	case "shooter":
		if host != "www.shooter.cn" || parsed.Path != "/api/subapi.php" ||
			parsed.Query().Get("fetch") == "" || parsed.Query().Get("nonce") == "" {
			return nil, "", fmt.Errorf("invalid Shooter subtitle URL")
		}
	default:
		return nil, "", fmt.Errorf("unknown supplemental subtitle provider")
	}
	return parsed, host, nil
}

func supplementalSubtitleKey(provider string, id uint64) string {
	return provider + ":" + strconv.FormatUint(id, 10)
}

func (p *publicSubtitleService) rememberSupplementalSubtitle(provider, rawURL, name, language string, encodingHints ...string) (supplementalSubtitle, bool) {
	parsed, host, err := validateSupplementalSubtitleURL(provider, rawURL)
	if err != nil {
		return supplementalSubtitle{}, false
	}
	name = safeSupplementalSubtitleName(name, "", strings.TrimPrefix(strings.ToLower(filepath.Ext(name)), "."))
	if name == "" {
		return supplementalSubtitle{}, false
	}
	encodingHint := ""
	if len(encodingHints) > 0 {
		encodingHint = encodingHints[0]
	}
	hash := sha256.Sum256([]byte(provider + "\x00" + parsed.String() + "\x00" + encodingHint))
	// Keep the synthetic ID exactly representable by JavaScript Number, since
	// the request bridge decodes JSON numbers before dispatching to this API.
	id := binary.BigEndian.Uint64(hash[:8]) & (uint64(1)<<53 - 1)
	if id == 0 {
		id = 1
	}
	item := supplementalSubtitle{
		ID: id, Provider: provider, FileName: name, Language: language, Release: strings.TrimSuffix(name, filepath.Ext(name)),
	}
	key := supplementalSubtitleKey(provider, id)
	p.mu.Lock()
	if p.supplementalFiles == nil {
		p.supplementalFiles = make(map[string]supplementalSubtitleFile)
	}
	now := time.Now()
	for existingKey, existing := range p.supplementalFiles {
		if !existing.ExpiresAt.After(now) {
			delete(p.supplementalFiles, existingKey)
		}
	}
	for len(p.supplementalFiles) >= maxSupplementalSubtitleIDs {
		oldestKey := ""
		var oldest time.Time
		for existingKey, existing := range p.supplementalFiles {
			if oldestKey == "" || existing.ExpiresAt.Before(oldest) {
				oldestKey, oldest = existingKey, existing.ExpiresAt
			}
		}
		if oldestKey == "" {
			break
		}
		delete(p.supplementalFiles, oldestKey)
	}
	p.supplementalFiles[key] = supplementalSubtitleFile{
		URL: parsed.String(), Host: host, FileName: item.FileName, Language: language, EncodingHint: encodingHint,
		Release: item.Release, ExpiresAt: now.Add(supplementalSubtitleTTL),
	}
	p.mu.Unlock()
	return item, true
}

func (p *publicSubtitleService) supplementalSubtitle(provider string, id uint64) (supplementalSubtitleFile, bool) {
	key := supplementalSubtitleKey(provider, id)
	p.mu.Lock()
	defer p.mu.Unlock()
	file, ok := p.supplementalFiles[key]
	if !ok {
		return supplementalSubtitleFile{}, false
	}
	if !file.ExpiresAt.After(time.Now()) {
		delete(p.supplementalFiles, key)
		return supplementalSubtitleFile{}, false
	}
	return file, true
}

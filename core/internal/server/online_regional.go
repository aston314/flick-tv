package server

// MacCMS metadata adapters adapted from WEB5_ONLINE_API_SOURCES and
// parseWeb5OnlinePlaylists in the supplied web_5 (2).js. Four fixed API
// origins use the configured CF proxy; 佚名 remains direct.
import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var regionalOnlineProviders = []onlineProvider{{ID: "ffzy", Name: "非凡"}, {ID: "maoyan", Name: "佚名"}, {ID: "yzzy", Name: "优质"}, {ID: "lzi", Name: "量子"}, {ID: "rycj", Name: "如意"}}

const regionalOnlineProxy = "https://cf.aston.rocks/"

type regionalOnlineProvider struct {
	Name, URL string
	UseProxy  bool
}

func regionalProviderConfig() map[string]regionalOnlineProvider {
	return map[string]regionalOnlineProvider{
		"ffzy":   {Name: "非凡", URL: "https://cj.ffzyapi.com/api.php/provide/vod/", UseProxy: true},
		"maoyan": {Name: "佚名", URL: "https://api.maoyanapi.top/api.php/provide/vod/"},
		"yzzy":   {Name: "优质", URL: "https://api.yzzy-api.com/inc/api_mac10.php", UseProxy: true},
		"lzi":    {Name: "量子", URL: "https://cj.lziapi.com/api.php/provide/vod/", UseProxy: true},
		"rycj":   {Name: "如意", URL: "https://cj.rycjapi.com/api.php/provide/vod/", UseProxy: true},
	}
}

type regionalText string

func (s *regionalText) UnmarshalJSON(raw []byte) error {
	if string(raw) == "null" {
		return nil
	}
	var text string
	if json.Unmarshal(raw, &text) == nil {
		*s = regionalText(text)
		return nil
	}
	var n json.Number
	if json.Unmarshal(raw, &n) != nil {
		return errors.New("invalid metadata text")
	}
	*s = regionalText(n.String())
	return nil
}

type regionalVod struct {
	ID       sourceNumber `json:"vod_id"`
	Name     string       `json:"vod_name"`
	Type     string       `json:"type_name"`
	Year     regionalText `json:"vod_year"`
	Area     string       `json:"vod_area"`
	Language string       `json:"vod_lang"`
	Remarks  string       `json:"vod_remarks"`
	From     string       `json:"vod_play_from"`
	Play     string       `json:"vod_play_url"`
}

var regionalHTML = regexp.MustCompile(`<[^>]*>`)
var regionalSeason = regexp.MustCompile(`(?i)第\s*([零〇一二三四五六七八九十百两0-9]+)\s*[季期]|\bseason\s*(\d+)|\bS(\d+)\b|시즌\s*(\d+)`)
var regionalEpisode = regexp.MustCompile(`(?i)第\s*([零〇一二三四五六七八九十百两0-9]+)\s*集|\bEP?\s*0*(\d+)\b|^0*(\d+)$`)
var regionalSeries = regexp.MustCompile(`更新至|已完结|全\s*\d+\s*集`)
var regionalID = regexp.MustCompile(`^[1-9]\d{0,15}$`)
var regionalLineID = regexp.MustCompile(`^(0|[1-9]\d?)$`)

func (s *Server) onlinePreference(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		catalogError(w, 405, "PUT required")
		return
	}
	var body struct {
		Provider string `json:"provider"`
		Group    string `json:"group"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&body) != nil {
		catalogError(w, 400, "无效的视频源")
		return
	}
	_, regional := s.online.regional[body.Provider]
	if (body.Group != "" && body.Group != "online" && body.Group != "regional") || (body.Group == "regional" && !regional) || (body.Group != "regional" && body.Provider != "vidrock" && body.Provider != "hexa") {
		catalogError(w, 400, "无效的视频源")
		return
	}
	s.mu.Lock()
	previous := s.state
	if body.Group == "regional" {
		s.state.RegionalOnlineProvider = body.Provider
	} else {
		s.state.OnlineProvider = body.Provider
	}
	if err := s.saveStateLocked(); err != nil {
		s.state = previous
		s.mu.Unlock()
		catalogError(w, 500, "视频源未能保存，请重试")
		return
	}
	s.mu.Unlock()
	writeJSON(w, 200, map[string]string{"selectedProvider": body.Provider})
}

func regionalClean(text string) string {
	return strings.Join(strings.Fields(html.UnescapeString(regionalHTML.ReplaceAllString(text, ""))), " ")
}
func regionalNumber(text string) int {
	if n, e := strconv.Atoi(text); e == nil {
		return n
	}
	values := map[rune]int{'零': 0, '〇': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9}
	total, n := 0, 0
	for _, r := range text {
		switch r {
		case '十':
			if n == 0 {
				n = 1
			}
			total += n * 10
			n = 0
		case '百':
			if n == 0 {
				n = 1
			}
			total += n * 100
			n = 0
		default:
			v, ok := values[r]
			if !ok {
				return 0
			}
			n = v
		}
	}
	return total + n
}
func regionalIndex(re *regexp.Regexp, text string) int {
	m := re.FindStringSubmatch(text)
	if len(m) == 0 {
		return 0
	}
	for _, part := range m[1:] {
		if part != "" {
			return regionalNumber(part)
		}
	}
	return 0
}
func regionalTitleMatch(name string, t catalogTitle) bool {
	name = compactSourceTitle(regionalSeason.ReplaceAllString(regionalClean(name), ""))
	local := compactSourceTitle(regionalSeason.ReplaceAllString(regionalClean(t.Title), ""))
	original := compactSourceTitle(regionalSeason.ReplaceAllString(regionalClean(t.OriginalTitle), ""))
	return name != "" && (name == local || name == original || (local != "" && original != "" && name == local+original))
}
func regionalTypeMatch(v regionalVod, kind string) bool {
	if strings.Contains(v.Type, "解说") || strings.Contains(v.Type, "预告") {
		return false
	}
	series := regionalSeries.MatchString(v.Remarks) || strings.HasSuffix(v.Type, "剧") || strings.Contains(v.Type, "电视剧") || strings.Contains(v.Type, "综艺") || (strings.Contains(v.Type, "动漫") && !strings.Contains(v.Type, "电影"))
	return series == (kind == "tv")
}
func (s *onlineService) regionalGet(ctx context.Context, p regionalOnlineProvider, query url.Values) ([]regionalVod, error) {
	u, err := url.Parse(p.URL)
	if err != nil {
		return nil, errors.New("播放来源配置无效")
	}
	u.RawQuery = query.Encode()
	target := u.String()
	requestURL := target
	if p.UseProxy {
		requestURL = regionalOnlineProxy + target
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, requestURL, nil)
	if err != nil {
		return nil, errors.New("无法创建播放搜索")
	}
	req.Header.Set("User-Agent", onlineUserAgent)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("Referer", u.Scheme+"://"+u.Host+"/")
	client := *s.client
	client.Timeout = 15 * time.Second
	response, err := client.Do(req)
	if err != nil {
		return nil, onlineConnectionError(p.Name, err)
	}
	defer response.Body.Close()
	if response.StatusCode != 200 {
		return nil, fmt.Errorf("%s返回 HTTP %d", p.Name, response.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(response.Body, 4<<20+1))
	if err != nil || len(data) > 4<<20 {
		return nil, errors.New("播放列表响应中断或过大")
	}
	var result struct {
		List []regionalVod `json:"list"`
	}
	if json.Unmarshal(data, &result) != nil {
		return nil, errors.New("无法读取播放来源数据")
	}
	return result.List, nil
}
func regionalCandidates(rows []regionalVod, t catalogTitle, identity sourceIdentity) []regionalVod {
	result := []regionalVod{}
	seen := map[sourceNumber]bool{}
	for _, row := range rows {
		if row.ID <= 0 || seen[row.ID] || !regionalTitleMatch(row.Name, t) || !regionalTypeMatch(row, t.Kind) {
			continue
		}
		if identity.Season != nil {
			n := regionalIndex(regionalSeason, row.Name)
			if n > 0 && n != *identity.Season {
				continue
			}
		}
		seen[row.ID] = true
		result = append(result, row)
		if len(result) == 20 {
			break
		}
	}
	return result
}
func regionalChoices(rows []regionalVod, result onlineSources) onlineSources {
	for _, row := range rows {
		id := strconv.FormatInt(int64(row.ID), 10)
		parts := []string{}
		for _, part := range []string{string(row.Year), row.Type, row.Area, row.Remarks} {
			if part = regionalClean(part); part != "" {
				parts = append(parts, part)
			}
		}
		result.Items = append(result.Items, onlinePlayback{ID: "vod-" + id, Name: regionalClean(row.Name), CandidateID: id, Description: strings.Join(parts, " · ")})
	}
	return result
}
func regionalPlayback(v regionalVod, result onlineSources, identity sourceIdentity) onlineSources {
	names, groups := strings.Split(v.From, "$$$"), strings.Split(v.Play, "$$$")
	seen := map[string]bool{}
	for line, group := range groups {
		if line >= 12 {
			break
		}
		name := "线路 " + strconv.Itoa(line+1)
		if line < len(names) && regionalClean(names[line]) != "" {
			name = regionalClean(names[line])
		}
		for index, entry := range strings.Split(group, "#") {
			label, raw, ok := strings.Cut(entry, "$")
			if !ok {
				raw = entry
				label = "正片"
			}
			label = regionalClean(label)
			if strings.Contains(label, "预告") || strings.Contains(label, "花絮") {
				continue
			}
			if identity.Kind == "tv" && regionalIndex(regionalEpisode, label) != *identity.Episode {
				continue
			}
			media, err := validOnlineMediaURL(strings.TrimSpace(raw))
			if err != nil || seen[media] {
				continue
			}
			u, _ := url.Parse(media)
			format := "hls"
			path := strings.ToLower(u.Path)
			if strings.HasSuffix(path, ".mp4") {
				format = "mp4"
			} else if !strings.HasSuffix(path, ".m3u8") {
				continue
			}
			seen[media] = true
			result.Items = append(result.Items, onlinePlayback{ID: fmt.Sprintf("%d-%d", line, index), Name: label, LineID: strconv.Itoa(line), LineName: name, Language: regionalClean(v.Language), LangCode: regionalLanguage(v.Language), Source: media, Headers: map[string]string{"User-Agent": onlineUserAgent}, Format: format, Player: "media3"})
			// A selected episode/movie gets one direct playback entry per line.
			break
		}
	}
	return result
}
func regionalLanguage(raw string) string {
	for _, pair := range [][2]string{{"普通话", "zh"}, {"国语", "zh"}, {"汉语", "zh"}, {"粤语", "yue"}, {"韩语", "ko"}, {"日语", "ja"}, {"英语", "en"}} {
		if strings.Contains(raw, pair[0]) {
			return pair[1]
		}
	}
	return ""
}
func (s *onlineService) resolveRegional(ctx context.Context, provider string, t catalogTitle, identity sourceIdentity, vodID, lineID string) (onlineSources, error) {
	p, ok := s.regional[provider]
	if !ok {
		return onlineSources{}, errors.New("不支持的播放来源")
	}
	result := onlineSources{Provider: p.Name, ProviderID: provider, Items: []onlinePlayback{}}
	if vodID == "" {
		var matches []regionalVod
		for _, keyword := range uniqueStrings([]string{t.Title, t.OriginalTitle}) {
			rows, err := s.regionalGet(ctx, p, url.Values{"ac": {"search"}, "wd": {keyword}})
			if err != nil {
				return result, err
			}
			matches = regionalCandidates(rows, t, identity)
			if len(matches) > 0 {
				break
			}
		}
		if len(matches) == 0 {
			return result, errors.New("没有找到匹配的片名 / 季，可尝试其他来源")
		}
		result.Candidates = regionalChoices(matches, onlineSources{}).Items
		ambiguous := len(matches) > 1
		if identity.Kind == "tv" && identity.Season != nil && *identity.Season > 1 && regionalIndex(regionalSeason, matches[0].Name) == 0 {
			ambiguous = true
		}
		if ambiguous {
			return regionalChoices(matches, result), nil
		}
		vodID = strconv.FormatInt(int64(matches[0].ID), 10)
	}
	rows, err := s.regionalGet(ctx, p, url.Values{"ac": {"detail"}, "ids": {vodID}})
	if err != nil {
		return result, err
	}
	if len(rows) != 1 || strconv.FormatInt(int64(rows[0].ID), 10) != vodID || !regionalTitleMatch(rows[0].Name, t) || !regionalTypeMatch(rows[0], t.Kind) {
		return result, errors.New("返回的片名或类型不匹配，请选择其他来源")
	}
	if identity.Season != nil {
		n := regionalIndex(regionalSeason, rows[0].Name)
		if n > 0 && n != *identity.Season {
			return result, errors.New("返回的季不匹配，请选择其他版本")
		}
	}
	if identity.Kind == "movie" {
		a, _ := strconv.Atoi(t.Year)
		b, _ := strconv.Atoi(string(rows[0].Year))
		if a > 0 && b > 0 && (a-b > 1 || b-a > 1) {
			return result, errors.New("同名片源的年份不同，请选择其他版本")
		}
	}
	result = regionalPlayback(rows[0], result, identity)
	if len(result.Items) == 0 {
		return result, errors.New("该版本暂无所选集的直连播放链接，请尝试其他版本")
	}
	result.CandidateID = vodID
	all := result.Items
	for _, item := range all {
		result.Lines = append(result.Lines, onlineLineChoice{ID: item.LineID, Name: item.LineName})
	}
	if lineID == "" {
		lineID = all[0].LineID
	}
	result.Items = nil
	for _, item := range all {
		if item.LineID == lineID {
			result.Items = []onlinePlayback{item}
			break
		}
	}
	if len(result.Items) == 0 {
		return result, errors.New("该线路暂无所选集，请切换其他线路")
	}
	result.LineID = lineID

	// The domestic provider already identifies playlists by URL suffix. Do not
	// block playback selection on a quality probe; the shared manifest endpoint
	// still applies the 360p policy when the player loads the HLS playlist.
	for i := range result.Items {
		if result.Items[i].Format == "hls" {
			result.Items[i].Source = s.manifests.register(result.Items[i])
		}
	}
	return result, nil
}
func uniqueStrings(values []string) []string {
	seen := map[string]bool{}
	result := []string{}
	for _, s := range values {
		if s = strings.TrimSpace(s); s != "" && !seen[s] {
			seen[s] = true
			result = append(result, s)
		}
	}
	return result
}
func (s *Server) resolveRegionalOnline(w http.ResponseWriter, r *http.Request, provider string, identity sourceIdentity, vodID, lineID string) {
	if vodID != "" && !regionalID.MatchString(vodID) {
		catalogError(w, 400, "无效的片名版本")
		return
	}
	if lineID != "" && !regionalLineID.MatchString(lineID) {
		catalogError(w, 400, "无效的播放线路")
		return
	}
	if s.fixture {
		writeJSON(w, 200, onlineSources{Provider: s.online.regional[provider].Name, ProviderID: provider, CandidateID: "1", LineID: "0", Lines: []onlineLineChoice{{ID: "0", Name: "预览线路"}}, Items: []onlinePlayback{{ID: "fixture", Name: "正片", LineID: "0", LineName: "预览线路", Language: "中文字幕", Source: "/ui/assets/fixture.mp4", Format: "mp4", Player: "media3"}}})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	started := time.Now()
	token := s.tmdbCredential()
	if token == "" {
		catalogError(w, 503, "TMDB 连接尚未就绪")
		return
	}
	var raw tmdbTitle
	// Reuse the exact metadata cache entry filled by the already-open detail
	// page instead of issuing a second, redundant TMDB request for the same ID.
	metadataQuery := url.Values{"append_to_response": {"credits,external_ids"}}
	tmdbStarted := time.Now()
	status, err := s.catalog.get(ctx, token, "/"+identity.Kind+"/"+strconv.Itoa(identity.TMDBID), metadataQuery, &raw)
	logOnlineResolvePhase(provider, "tmdb", tmdbStarted, err)
	if err != nil {
		logOnlineResolve(provider, started, err, 0)
		catalogError(w, status, err.Error())
		return
	}
	result, err := s.online.resolveRegional(ctx, provider, normalizeTitle(raw, identity.Kind), identity, vodID, lineID)
	logOnlineResolve(provider, started, err, len(result.Items))
	if err != nil {
		catalogError(w, 502, err.Error())
		return
	}
	writeJSON(w, 200, result)
}

package server

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/text/language"
	"golang.org/x/text/language/display"
)

// Catalog data is metadata only. No TMDB request starts a media transfer.
// CI supplies this value with -X; the source repository contains no credential.
var BundledTMDBToken string

type catalogService struct {
	base                 string
	proxyBase            string
	backupProxyBase      string
	imageBase            string
	imageProxyBase       string
	imageBackupProxyBase string
	imageSlots           chan struct{}
	routes               tmdbRoutes
	client               *http.Client
	mu                   sync.Mutex
	cache                map[string]catalogCacheEntry
	bytes                int
}
type catalogCacheEntry struct {
	body  []byte
	until time.Time
}

func newCatalogService() catalogService {
	return catalogService{base: tmdbOfficialAPI, proxyBase: tmdbProxyAPI, backupProxyBase: tmdbBackupProxyAPI, imageBase: tmdbOfficialImages, imageProxyBase: tmdbProxyImages, imageBackupProxyBase: tmdbBackupProxyImages, imageSlots: make(chan struct{}, 4), client: &http.Client{Timeout: 12 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error { return http.ErrUseLastResponse }}, cache: make(map[string]catalogCacheEntry)}
}

// A build or private state supplies the credential; it is never returned to UI.
func (s *Server) tmdbCredentialLocked() string {
	if v := strings.TrimSpace(os.Getenv("FLICK_TMDB_TOKEN")); v != "" {
		return v
	}
	if token := strings.TrimSpace(s.state.TMDBToken); token != "" {
		return token
	}
	return strings.TrimSpace(BundledTMDBToken)
}
func (s *Server) tmdbCredential() string {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.tmdbCredentialLocked()
}

// Share a single identity-rich detail response between browsing, regional
// playback and torrent searches. Alternative names stay server-side.
const catalogDetailAppend = "credits,external_ids,alternative_titles"

func catalogCacheKey(token, path string, query url.Values) string {
	if !validTMDBLanguage(query.Get("language")) {
		query.Set("language", "zh")
	}
	digest := sha256.Sum256([]byte(token))
	return hex.EncodeToString(digest[:]) + path + "?" + query.Encode()
}
func (c *catalogService) cachedDetail(token, path string, value interface{}) bool {
	for _, lang := range []string{"zh", "zh-CN", "zh-TW", "en-US"} {
		key := catalogCacheKey(token, path, url.Values{"append_to_response": {catalogDetailAppend}, "language": {lang}})
		c.mu.Lock()
		entry, ok := c.cache[key]
		c.mu.Unlock()
		if ok && time.Now().Before(entry.until) && json.Unmarshal(entry.body, value) == nil {
			return true
		}
	}
	return false
}
func (c *catalogService) get(ctx context.Context, token, path string, query url.Values, value interface{}) (int, error) {
	query.Del("api_key")
	if query.Get("language") == "" {
		if locale := catalogLanguage(ctx); locale != "" {
			query.Set("language", locale)
		}
	}
	key := catalogCacheKey(token, path, query)
	c.mu.Lock()
	cached, ok := c.cache[key]
	c.mu.Unlock()
	if ok && time.Now().Before(cached.until) {
		return 200, json.Unmarshal(cached.body, value)
	}
	if len(token) == 32 && !strings.Contains(token, ".") {
		query.Set("api_key", token)
	}
	// Keep the cache key and TMDB identity independent of the network route.
	// Only the Go core handles the credential; redirects never forward it.
	data, code, err := c.fetchTMDB(ctx, "api", path+"?"+query.Encode(), token, query.Get("api_key") != "", value)
	if err != nil {
		return code, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if old, exists := c.cache[key]; exists {
		c.bytes -= len(old.body)
		delete(c.cache, key)
	}
	for k, entry := range c.cache {
		if time.Now().After(entry.until) {
			delete(c.cache, k)
			c.bytes -= len(entry.body)
		}
	}
	for len(c.cache) >= 128 || c.bytes+len(data) > 10*1024*1024 {
		for k, entry := range c.cache {
			delete(c.cache, k)
			c.bytes -= len(entry.body)
			break
		}
	}
	c.cache[key] = catalogCacheEntry{body: data, until: time.Now().Add(15 * time.Minute)}
	c.bytes += len(data)
	return 200, nil
}

type catalogPerson struct {
	ID          int    `json:"id,omitempty"`
	Name        string `json:"name"`
	Character   string `json:"character"`
	ProfilePath string `json:"profile_path"`
	ProfileURL  string `json:"profileUrl,omitempty"`
}
type catalogEpisode struct {
	ID       int    `json:"id"`
	Number   int    `json:"episode_number"`
	Name     string `json:"name"`
	Overview string `json:"overview"`
	Date     string `json:"air_date"`
	Still    string `json:"still_path"`
	StillURL string `json:"stillUrl,omitempty"`
	Runtime  int    `json:"runtime"`
}
type catalogSeason struct {
	ID           int    `json:"id"`
	Number       int    `json:"season_number"`
	Name         string `json:"name"`
	EpisodeCount int    `json:"episode_count"`
	Date         string `json:"air_date"`
	Poster       string `json:"poster_path"`
}
type tmdbTitle struct {
	ID                  int      `json:"id"`
	Title               string   `json:"title"`
	Name                string   `json:"name"`
	OriginalTitle       string   `json:"original_title"`
	OriginalName        string   `json:"original_name"`
	OriginalLanguage    string   `json:"original_language"`
	OriginCountries     []string `json:"origin_country"`
	ProductionCountries []struct {
		Code string `json:"iso_3166_1"`
	} `json:"production_countries"`
	Overview   string             `json:"overview"`
	Poster     string             `json:"poster_path"`
	Backdrop   string             `json:"backdrop_path"`
	Release    string             `json:"release_date"`
	AirDate    string             `json:"first_air_date"`
	Score      float64            `json:"vote_average"`
	Popularity float64            `json:"popularity"`
	Adult      bool               `json:"adult"`
	Runtime    int                `json:"runtime"`
	Status     string             `json:"status"`
	Tagline    string             `json:"tagline"`
	Networks   []catalogPlatform  `json:"networks"`
	IMDB       string             `json:"imdb_id"`
	Collection *catalogCollection `json:"belongs_to_collection"`
	Genres     []struct {
		ID   int    `json:"id"`
		Name string `json:"name"`
	} `json:"genres"`
	Seasons  []catalogSeason  `json:"seasons"`
	Episodes []catalogEpisode `json:"episodes"`
	Credits  struct {
		Cast []catalogPerson `json:"cast"`
	} `json:"credits"`
	ExternalIDs struct {
		IMDB string `json:"imdb_id"`
	} `json:"external_ids"`
}
type catalogTitle struct {
	TMDBID                int                `json:"tmdbId"`
	Kind                  string             `json:"kind"`
	Title                 string             `json:"title"`
	OriginalTitle         string             `json:"originalTitle"`
	Overview              string             `json:"overview"`
	Poster                string             `json:"posterUrl"`
	Backdrop              string             `json:"backdropUrl"`
	BackdropThumbnail     string             `json:"backdropThumbnailUrl"`
	BackdropPreview       string             `json:"backdropPreviewUrl,omitempty"`
	Date                  string             `json:"date"`
	Year                  string             `json:"year"`
	Score                 float64            `json:"score"`
	Runtime               int                `json:"runtime"`
	Status                string             `json:"status"`
	Tagline               string             `json:"tagline"`
	IMDB                  string             `json:"imdbId"`
	Genres                []string           `json:"genres"`
	OriginalLanguage      string             `json:"originalLanguage,omitempty"`
	OriginalLanguageName  string             `json:"originalLanguageName,omitempty"`
	TorrentSearchAllowed  bool               `json:"torrentSearchAllowed"`
	RegionalOnlineSources bool               `json:"regionalOnlineSources"`
	CountryCodes          []string           `json:"countryCodes,omitempty"`
	Countries             []string           `json:"countries,omitempty"`
	Seasons               []catalogSeason    `json:"seasons,omitempty"`
	Cast                  []catalogPerson    `json:"cast,omitempty"`
	Platforms             []catalogPlatform  `json:"platforms,omitempty"`
	Collection            *catalogCollection `json:"collection,omitempty"`
}

func tmdbImage(path, size string) string {
	if !strings.HasPrefix(path, "/") || strings.Contains(path, "..") || strings.ContainsAny(path, "?#:") {
		return ""
	}
	return "https://image.tmdb.org/t/p/" + size + path
}
func normalizeTitle(t tmdbTitle, kind string, locales ...string) catalogTitle {
	localized := display.SimplifiedChinese
	if len(locales) > 0 {
		switch locales[0] {
		case "en-US":
			localized = display.English
		case "zh-TW":
			localized = display.TraditionalChinese
		}
	}
	title, original, date := t.Title, t.OriginalTitle, t.Release
	if kind == "tv" {
		title, original, date = t.Name, t.OriginalName, t.AirDate
	}
	if title == "" {
		title = original
	}
	year := ""
	if len(date) >= 4 {
		year = date[:4]
	}
	genres := []string{}
	for _, g := range t.Genres {
		genres = append(genres, g.Name)
	}
	imdb := t.IMDB
	if imdb == "" {
		imdb = t.ExternalIDs.IMDB
	}
	cast := t.Credits.Cast
	if len(cast) > 12 {
		cast = cast[:12]
	}
	cast = append([]catalogPerson(nil), cast...)
	for i := range cast {
		cast[i].ProfileURL = tmdbImage(cast[i].ProfilePath, "w185")
	}
	var collection *catalogCollection
	if kind == "movie" && t.Collection != nil && t.Collection.ID > 0 {
		copy := *t.Collection
		collection = &copy
	}
	codes := t.OriginCountries
	if len(codes) == 0 {
		for _, country := range t.ProductionCountries {
			codes = append(codes, country.Code)
		}
	}
	countries, uniqueCodes := []string{}, []string{}
	seen := map[string]bool{}
	for _, code := range codes {
		code = strings.ToUpper(strings.TrimSpace(code))
		region, err := language.ParseRegion(code)
		if err != nil || code == "ZZ" || seen[code] {
			continue
		}
		seen[code] = true
		uniqueCodes = append(uniqueCodes, code)
		countries = append(countries, localized.Regions().Name(region))
	}
	langName := ""
	if tag, err := language.Parse(t.OriginalLanguage); err == nil && tag != language.Und {
		langName = localized.Tags().Name(tag)
	}
	regionalDefault := prefersRegionalOnline(uniqueCodes)
	var platforms []catalogPlatform
	if kind == "tv" {
		platforms = normalizePlatforms(t.Networks, "w154")
	}
	return catalogTitle{TMDBID: t.ID, Kind: kind, Title: title, OriginalTitle: original, Overview: t.Overview, Poster: tmdbImage(t.Poster, "w342"), Backdrop: tmdbImage(t.Backdrop, "w1280"), BackdropThumbnail: tmdbImage(t.Backdrop, "w780"), BackdropPreview: tmdbImage(t.Backdrop, "w200"), Date: date, Year: year, Score: t.Score, Runtime: t.Runtime, Status: t.Status, Tagline: t.Tagline, IMDB: imdb, Genres: genres, Seasons: t.Seasons, Cast: cast, Platforms: platforms, Collection: collection, OriginalLanguage: t.OriginalLanguage, OriginalLanguageName: langName, CountryCodes: uniqueCodes, Countries: countries, TorrentSearchAllowed: true, RegionalOnlineSources: regionalDefault}
}

// This is a default suggestion, never an availability gate. Use the existing
// CLDR Asia macro-region (142); mixed-region co-productions and unknown data
// use the general default rather than guessing which country is primary.
func prefersRegionalOnline(countries []string) bool {
	if len(countries) == 0 {
		return false
	}
	asia := language.MustParseRegion("142")
	for _, country := range countries {
		region, err := language.ParseRegion(strings.ToUpper(strings.TrimSpace(country)))
		if err != nil || !region.IsCountry() || !asia.Contains(region) {
			return false
		}
	}
	return true
}
func catalogError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, map[string]string{"error": message})
}
func catalogInt(raw string, min, max int) (int, bool) {
	v, e := strconv.Atoi(raw)
	return v, e == nil && v >= min && v <= max
}

func validCatalogCategory(kind, provider, category string) bool {
	if kind == "movie" {
		return provider == "" && (category == "trending" || category == "popular" || category == "top_rated" || category == "new")
	}
	if kind != "tv" {
		return false
	}
	switch provider {
	case "", "all":
		return category == "trending" || category == "popular" || category == "top_rated" || category == "new"
	case "netflix", "hbo", "prime", "apple", "disney":
		return category == "popular" || category == "new"
	case "paramount":
		return category == "original"
	case "tencent":
		return oneOf(category, "today", "week", "animation", "exclusive", "domestic_drama", "period", "modern_drama", "variety")
	case "iqiyi":
		return oneOf(category, "today", "week", "animation", "exclusive", "mystery", "romance", "youth", "variety")
	case "youku":
		return oneOf(category, "today", "week", "animation", "exclusive", "wuxia", "period", "comedy", "documentary")
	case "mango":
		return oneOf(category, "today", "week", "animation", "exclusive", "variety", "youth_romance", "reality", "family")
	case "bilibili":
		return oneOf(category, "today", "week", "animation", "bilibili_animation", "chinese_animation", "japanese_animation", "new_anime", "documentary", "technology")
	default:
		return false
	}
}

func oneOf(value string, choices ...string) bool {
	for _, choice := range choices {
		if value == choice {
			return true
		}
	}
	return false
}

func providerCatalog(provider, category string, now time.Time) (string, url.Values) {
	params := url.Values{"page": {"1"}, "include_adult": {"false"}}
	switch provider {
	case "netflix":
		params.Set("with_networks", "213")
	case "hbo":
		if category == "new" {
			params.Set("with_networks", "49|3186")
		} else {
			params.Set("with_networks", "49")
		}
	case "prime":
		params.Set("with_networks", "1024")
	case "apple":
		params.Set("with_watch_providers", "350")
		params.Set("watch_region", "UA")
	case "paramount":
		params.Set("with_networks", "4330")
	case "disney":
		params.Set("with_networks", "2739")
	case "tencent":
		params.Set("with_networks", "2007")
	case "iqiyi":
		params.Set("with_networks", "1330")
	case "youku":
		params.Set("with_networks", "1419")
	case "mango":
		params.Set("with_networks", "1631")
	case "bilibili":
		params.Set("with_networks", "1605")
	}
	today := now.Format("2006-01-02")
	switch category {
	case "today", "week":
		start, end := today, today
		if category == "week" {
			start, end = catalogWeekToDate(now)
		}
		params.Set("air_date.gte", start)
		params.Set("air_date.lte", end)
		params.Set("first_air_date.lte", today)
	case "animation":
		params.Set("with_genres", "16")
		params.Set("with_original_language", "zh")
		params.Set("vote_count.gte", "3")
	case "bilibili_animation":
		params.Del("with_networks")
		params.Set("with_genres", "16")
		params.Set("with_original_language", "zh|ja")
	case "chinese_animation":
		params.Del("with_networks")
		params.Set("with_genres", "16")
		params.Set("with_original_language", "zh")
		params.Set("first_air_date.lte", today)
		params.Set("sort_by", "first_air_date.desc")
	case "japanese_animation":
		params.Del("with_networks")
		params.Set("with_genres", "16")
		params.Set("with_original_language", "ja")
	case "new_anime":
		params.Del("with_networks")
		params.Set("with_genres", "16")
		params.Set("first_air_date.lte", today)
		params.Set("sort_by", "first_air_date.desc")
		params.Set("vote_count.gte", "10")
	case "exclusive":
		params.Set("with_original_language", "zh")
		params.Set("vote_count.gte", "10")
		if provider == "youku" {
			params.Set("first_air_date.lte", today)
			params.Set("sort_by", "first_air_date.desc")
			params.Set("vote_count.gte", "5")
		}
	case "domestic_drama":
		params.Set("with_genres", "18")
		params.Set("with_original_language", "zh")
	case "modern_drama":
		params.Set("with_genres", "18,35")
		params.Set("with_original_language", "zh")
		params.Set("vote_count.gte", "20")
		params.Set("sort_by", "vote_average.desc")
	case "period":
		params.Set("with_keywords", "6152")
		params.Set("with_original_language", "zh")
		if provider == "youku" {
			params.Set("with_keywords", "6152,158718")
		}
	case "wuxia":
		params.Set("with_genres", "10759")
		params.Set("with_original_language", "zh")
	case "variety":
		params.Set("with_genres", "10764")
		params.Set("with_original_language", "zh")
		if provider == "iqiyi" {
			params.Del("with_networks")
			params.Set("first_air_date.lte", today)
			params.Set("sort_by", "first_air_date.desc")
		}
	case "mystery":
		params.Del("with_networks")
		params.Set("with_genres", "9648,80")
		params.Set("with_original_language", "zh")
	case "romance":
		params.Del("with_networks")
		params.Set("with_genres", "10749")
		params.Set("with_original_language", "zh")
	case "youth":
		params.Del("with_networks")
		params.Set("with_keywords", "9840")
		params.Set("with_original_language", "zh")
	case "youth_romance":
		params.Del("with_networks")
		params.Set("with_genres", "18,10749")
		params.Set("with_original_language", "zh")
		params.Set("first_air_date.lte", today)
		params.Set("sort_by", "first_air_date.desc")
	case "reality":
		params.Del("with_networks")
		params.Set("with_genres", "10764")
		params.Set("with_keywords", "4542")
		params.Set("with_original_language", "zh")
	case "family":
		params.Del("with_networks")
		params.Set("with_genres", "10762,10764")
		params.Set("sort_by", "vote_average.desc")
		params.Set("vote_count.gte", "5")
	case "comedy":
		params.Set("with_genres", "35")
		params.Set("with_original_language", "zh")
	case "documentary":
		params.Del("with_networks")
		params.Set("with_genres", "99")
		params.Set("with_original_language", "zh")
		if provider == "youku" {
			params.Set("vote_count.gte", "10")
		} else {
			params.Set("with_original_language", "zh|en")
			params.Set("sort_by", "vote_average.desc")
			params.Set("vote_count.gte", "10")
		}
	case "technology":
		params.Del("with_networks")
		params.Set("with_genres", "99")
		params.Set("with_keywords", "12554")
	}
	if category == "new" {
		params.Set("sort_by", "first_air_date.desc")
		params.Set("first_air_date.lte", today)
		if provider != "netflix" {
			params.Set("vote_count.gte", "5")
		}
	} else if params.Get("sort_by") == "" {
		params.Set("sort_by", "popularity.desc")
	}
	return "/discover/tv", params
}

func (s *Server) serveCatalog(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/api/catalog/online-progress" {
		s.onlineProgress(w, r)
		return
	}
	if r.URL.Path == "/api/catalog/source-progress" {
		s.sourceProgress(w, r)
		return
	}
	if r.URL.Path == "/api/catalog/sources" {
		s.catalogSources(w, r)
		return
	}
	if r.Method != "GET" {
		catalogError(w, 405, "GET required")
		return
	}
	r = r.WithContext(withCatalogLanguage(r.Context(), r.Header.Get("X-Flick-Language")))
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/catalog/"), "/")
	kind := parts[0]
	if kind == "platform" {
		s.catalogPlatformTitles(w, r, parts)
		return
	}
	if kind == "collection" {
		if len(parts) != 2 {
			catalogError(w, 404, "未知合集请求")
			return
		}
		s.catalogCollection(w, r, parts[1])
		return
	}
	if kind == "person" {
		s.catalogPerson(w, r, parts)
		return
	}
	if kind != "movie" && kind != "tv" {
		catalogError(w, 400, "请选择电影或剧集")
		return
	}
	if kind == "movie" && len(parts) == 3 && parts[2] == "platforms" {
		s.catalogMoviePlatforms(w, r, parts[1])
		return
	}
	if len(parts) == 3 && parts[2] == "recommendations" {
		s.catalogRecommendations(w, r, kind, parts[1])
		return
	}
	if kind == "movie" && len(parts) == 3 && parts[2] == "progress" {
		s.catalogMovieProgress(w, r, parts[1])
		return
	}
	if kind == "tv" && len(parts) == 3 && parts[2] == "progress" {
		s.catalogEpisodeProgress(w, r, parts[1])
		return
	}
	if len(parts) != 1 && len(parts) != 2 && !(len(parts) == 4 && kind == "tv" && parts[2] == "season") {
		catalogError(w, 404, "未知媒体库请求")
		return
	}
	id, season := 0, -1
	if len(parts) > 1 {
		var ok bool
		id, ok = catalogInt(parts[1], 1, 2147483647)
		if !ok {
			catalogError(w, 400, "无效的 TMDB ID")
			return
		}
	}
	if len(parts) == 4 {
		var ok bool
		season, ok = catalogInt(parts[3], 0, 10000)
		if !ok {
			catalogError(w, 400, "无效的季数")
			return
		}
	}
	page := 1
	if raw := r.URL.Query().Get("page"); raw != "" {
		var ok bool
		page, ok = catalogInt(raw, 1, 500)
		if !ok {
			catalogError(w, 400, "页码应为 1–500")
			return
		}
	}
	query := strings.TrimSpace(r.URL.Query().Get("query"))
	if len(query) > 400 {
		catalogError(w, 400, "搜索文字过长")
		return
	}
	if section := r.URL.Query().Get("section"); section != "" {
		if kind != "tv" {
			catalogError(w, 400, "无效的电视剧分类请求")
			return
		}
		if query == "" {
			s.catalogTVHomeSection(w, r, section, page)
			return
		}
	}
	category := r.URL.Query().Get("category")
	if category == "" {
		category = "popular"
	}
	provider := r.URL.Query().Get("provider")
	if !validCatalogCategory(kind, provider, category) {
		catalogError(w, 400, "未知的影片分类")
		return
	}
	calendar, zone := time.Now(), ""
	if kind == "tv" && id == 0 && query == "" {
		var err error
		calendar, zone, err = catalogRequestCalendar(r, calendar)
		if err != nil {
			catalogError(w, 400, err.Error())
			return
		}
	}
	if s.fixture {
		s.fixtureCatalog(w, kind, id, season, page, query)
		return
	}
	token := s.tmdbCredential()
	if token == "" {
		catalogError(w, 503, "TMDB 连接尚未就绪")
		return
	}
	params := url.Values{}
	path := "/" + kind
	if id > 0 {
		path += "/" + strconv.Itoa(id)
		if season >= 0 {
			path += "/season/" + strconv.Itoa(season)
		} else {
			params.Set("append_to_response", catalogDetailAppend)
		}
		var title tmdbTitle
		status, err := s.catalog.get(r.Context(), token, path, params, &title)
		if err != nil {
			catalogError(w, status, err.Error())
			return
		}
		if season >= 0 {
			for i := range title.Episodes {
				title.Episodes[i].StillURL = tmdbImage(title.Episodes[i].Still, "w300")
			}
			writeJSON(w, 200, map[string]interface{}{"tmdbId": id, "kind": kind, "season": season, "episodes": title.Episodes, "fixture": false})
			return
		}
		normalized := normalizeTitle(title, kind, catalogLanguage(r.Context()))
		s.updateWatchedMetadata(normalized)
		writeJSON(w, 200, normalized)
		return
	}
	params.Set("page", strconv.Itoa(page))
	params.Set("include_adult", "false")
	if query != "" {
		path = "/search/" + kind
		params.Set("query", query)
	} else if kind == "tv" && provider != "" && provider != "all" {
		path, params = providerCatalog(provider, category, calendar)
		if zone != "" && params.Get("air_date.gte") != "" {
			params.Set("timezone", zone)
		}
		params.Set("page", strconv.Itoa(page))
	} else if category == "trending" {
		period := "day"
		if kind == "tv" {
			period = "week"
		}
		path = "/trending/" + kind + "/" + period
	} else {
		path += "/" + category
		if category == "new" {
			if kind == "movie" {
				path = "/movie/now_playing"
			} else {
				path = "/tv/on_the_air"
			}
		}
	}
	var list struct {
		Page       int         `json:"page"`
		TotalPages int         `json:"total_pages"`
		Total      int         `json:"total_results"`
		Results    []tmdbTitle `json:"results"`
	}
	status, err := s.catalog.get(r.Context(), token, path, params, &list)
	if err != nil {
		catalogError(w, status, err.Error())
		return
	}
	items := []catalogTitle{}
	for _, t := range list.Results {
		items = append(items, normalizeTitle(t, kind, catalogLanguage(r.Context())))
	}
	writeJSON(w, 200, map[string]interface{}{"items": items, "page": list.Page, "totalPages": min(list.TotalPages, 500), "total": list.Total, "hasMore": page < min(list.TotalPages, 500), "fixture": false})

}

type sourceIdentity struct {
	Kind    string `json:"kind"`
	TMDBID  int    `json:"tmdbId"`
	Season  *int   `json:"season,omitempty"`
	Episode *int   `json:"episode,omitempty"`
}
type magnetChoice struct {
	Title                 string        `json:"title"`
	Magnet                string        `json:"magnet"`
	Quality               string        `json:"quality"`
	Size                  string        `json:"size"`
	Seeders               int           `json:"seeders"`
	Counts                *sourceCounts `json:"counts,omitempty"`
	Hash                  string        `json:"hash,omitempty"`
	Filename              string        `json:"filename,omitempty"`
	Provider              string        `json:"provider,omitempty"`
	Providers             []string      `json:"providers,omitempty"`
	Release               string        `json:"release,omitempty"`
	SourceCapture         string        `json:"sourceCapture,omitempty"`
	sourceCaptureConflict bool
	Codec                 string `json:"codec,omitempty"`
	BitDepth              string `json:"bitDepth,omitempty"`
	Audio                 string `json:"audio,omitempty"`
	Peers                 int    `json:"peers"`
	SizeBytes             int64  `json:"sizeBytes,omitempty"`
	Uploaded              int64  `json:"uploaded,omitempty"`
	Season                int    `json:"season,omitempty"`
	Episode               int    `json:"episode,omitempty"`
	Pack                  bool   `json:"pack,omitempty"`
	SeriesPack            bool   `json:"seriesPack,omitempty"`
}

func (s *Server) catalogSources(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		catalogError(w, 405, "POST required")
		return
	}
	var identity sourceIdentity
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&identity); err != nil || identity.TMDBID <= 0 || (identity.Kind != "movie" && identity.Kind != "tv") {
		catalogError(w, 400, "无效的影片标识")
		return
	}
	if identity.Kind == "tv" {
		if (identity.Season == nil) != (identity.Episode == nil) || (identity.Season != nil && (*identity.Season < 0 || *identity.Season > 10000 || *identity.Episode < 1 || *identity.Episode > 10000)) {
			catalogError(w, 400, "请选择季和集")
			return
		}
	} else if identity.Season != nil || identity.Episode != nil {
		catalogError(w, 400, "电影请求不应包含季集")
		return
	}
	endpoint := strings.TrimSpace(os.Getenv("FLICK_MAGNET_SEARCH_URL"))
	provider := r.URL.Query().Get("provider")
	if provider != "" && !supportsTorrentProvider(identity.Kind, provider, endpoint != "") {
		catalogError(w, 400, "无效的种子来源")
		return
	}
	if endpoint == "" {
		s.nativeSources(w, r, identity)
		return
	}
	target, err := url.Parse(endpoint)
	if err != nil || target.Host == "" || (target.Scheme != "http" && target.Scheme != "https") {
		catalogError(w, 503, "磁力搜索服务配置无效")
		return
	}
	query := target.Query()
	query.Set("kind", identity.Kind)
	query.Set("tmdbId", strconv.Itoa(identity.TMDBID))
	if identity.Kind == "tv" && identity.Season != nil {
		query.Set("season", strconv.Itoa(*identity.Season))
		query.Set("episode", strconv.Itoa(*identity.Episode))
	}
	target.RawQuery = query.Encode()
	req, err := http.NewRequestWithContext(r.Context(), "GET", target.String(), nil)
	if err != nil {
		catalogError(w, 502, "无法创建资源搜索请求")
		return
	}
	resp, err := s.catalog.client.Do(req)
	if err != nil {
		catalogError(w, 502, "资源搜索暂时无法连接，请重试")
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		catalogError(w, 502, "资源搜索暂时不可用，请重试")
		return
	}
	var payload struct {
		Items []magnetChoice `json:"items"`
	}
	if err = json.NewDecoder(io.LimitReader(resp.Body, 1024*1024)).Decode(&payload); err != nil {
		catalogError(w, 502, "无法读取资源搜索结果")
		return
	}
	items := []magnetChoice{}
	for _, item := range payload.Items {
		m, e := url.Parse(item.Magnet)
		if e == nil && m.Scheme == "magnet" && strings.HasPrefix(m.Query().Get("xt"), "urn:btih:") {
			items = append(items, item)
		}
		if len(items) >= 50 {
			break
		}
	}
	var detail sourceTitleMetadata
	token := s.tmdbCredential()
	confirmed := token != "" && s.catalog.cachedDetail(token, "/"+identity.Kind+"/"+strconv.Itoa(identity.TMDBID), &detail) && detail.ID == identity.TMDBID
	items = captureHints(items, identity.Kind, detail, confirmed)
	writeJSON(w, 200, map[string]interface{}{"identity": identity, "configured": true, "items": items, "searchedAt": time.Now().UnixMilli(), "cached": false, "providers": []providerStatus{{Name: "种子搜索", Status: "ok", Count: len(items)}}})
}

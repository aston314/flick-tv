package server

import (
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"time"
)

type tvHomeProvider struct {
	id      string
	network string
}

var tvHomeProviders = []tvHomeProvider{
	{id: "netflix", network: "213"},
	{id: "apple", network: "2552"},
	{id: "hbo", network: "49"},
	{id: "prime", network: "1024"},
	{id: "paramount", network: "4330"},
	{id: "disney", network: "2739"},
	{id: "hulu", network: "453|1772"},
	{id: "cbs", network: "16"},
	{id: "tencent", network: "2007"},
	{id: "iqiyi", network: "1330"},
	{id: "youku", network: "1419"},
	{id: "mango", network: "1631"},
	{id: "bilibili", network: "1605"},
}

func tvHomeSectionQuery(section string, now time.Time) (string, url.Values, bool) {
	date := now.UTC().Format("2006-01-02")
	params := url.Values{"include_adult": {"false"}, "page": {"1"}}
	path := "/discover/tv"
	popular := func() { params.Set("sort_by", "popularity.desc") }
	recent := func() {
		params.Set("sort_by", "first_air_date.desc")
		params.Set("first_air_date.lte", date)
	}
	today := func() {
		params.Set("sort_by", "popularity.desc")
		params.Set("air_date.gte", date)
		params.Set("air_date.lte", date)
	}
	switch section {
	case "trending_week":
		return "/trending/tv/week", params, true
	case "zh_today":
		params.Set("with_original_language", "zh")
		params.Set("without_genres", "16")
		today()
	case "zh_recent":
		params.Set("with_original_language", "zh")
		params.Set("without_genres", "16")
		recent()
	case "en_today":
		params.Set("with_original_language", "en")
		params.Set("without_genres", "16,10767,10764,10763")
		today()
	case "en_recent":
		params.Set("with_original_language", "en")
		params.Set("without_genres", "16,10767,10764,10763")
		recent()
	case "ko_today":
		params.Set("with_original_language", "ko")
		params.Set("without_genres", "16")
		today()
	case "ko_recent":
		params.Set("with_original_language", "ko")
		params.Set("without_genres", "16")
		recent()
	case "ja_today":
		params.Set("with_original_language", "ja")
		params.Set("without_genres", "16")
		today()
	case "ja_recent":
		params.Set("with_original_language", "ja")
		params.Set("without_genres", "16")
		recent()
	case "zh_anime_today":
		params.Set("with_genres", "16")
		params.Set("with_original_language", "zh")
		today()
	case "zh_anime":
		params.Set("with_genres", "16")
		params.Set("with_original_language", "zh")
		recent()
	case "ja_anime_today":
		params.Set("with_genres", "16")
		params.Set("with_original_language", "ja")
		today()
	case "ja_anime":
		params.Set("with_genres", "16")
		params.Set("with_original_language", "ja")
		recent()
	case "en_anime_today":
		params.Set("with_genres", "16")
		params.Set("with_original_language", "en")
		today()
	case "en_anime":
		params.Set("with_genres", "16")
		params.Set("with_original_language", "en")
		recent()
	default:
		for _, provider := range tvHomeProviders {
			if section == provider.id+"_today" {
				params.Set("with_networks", provider.network)
				today()
				return path, params, true
			}
			if section == provider.id+"_recent" {
				params.Set("with_networks", provider.network)
				recent()
				return path, params, true
			}
		}
		return "", nil, false
	}
	if params.Get("sort_by") == "" {
		popular()
	}
	return path, params, true
}

func (s *Server) catalogTVHomeSection(w http.ResponseWriter, r *http.Request, section string, page int) {
	path, params, ok := tvHomeSectionQuery(section, time.Now())
	if !ok {
		catalogError(w, http.StatusBadRequest, "未知的电视剧首页分类")
		return
	}
	params.Set("page", strconv.Itoa(page))
	if s.fixture {
		s.fixtureTVHomeSection(w, section, page)
		return
	}
	token := s.tmdbCredential()
	if token == "" {
		catalogError(w, http.StatusServiceUnavailable, "TMDB 连接尚未就绪")
		return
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
	items := make([]catalogTitle, 0, len(list.Results))
	for _, title := range list.Results {
		items = append(items, normalizeTitle(title, "tv"))
	}
	pageLimit := min(list.TotalPages, 500)
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"items": items, "page": list.Page, "totalPages": pageLimit,
		"total": list.Total, "hasMore": page < pageLimit, "fixture": false,
	})
}

func (s *Server) fixtureTVHomeSection(w http.ResponseWriter, section string, page int) {
	rows := map[string][]catalogTitle{
		"trending_week": {
			{TMDBID: 1396, Kind: "tv", Title: "绝命毒师", OriginalTitle: "Breaking Bad", Year: "2008", Score: 8.9},
			{TMDBID: 1399, Kind: "tv", Title: "权力的游戏", OriginalTitle: "Game of Thrones", Year: "2011", Score: 8.5},
			{TMDBID: 66732, Kind: "tv", Title: "怪奇物语", OriginalTitle: "Stranger Things", Year: "2016", Score: 8.6},
			{TMDBID: 93405, Kind: "tv", Title: "鱿鱼游戏", OriginalTitle: "오징어 게임", Year: "2021", Score: 8.0},
		},
		"zh_today": {
			{TMDBID: 126484, Kind: "tv", Title: "三体", OriginalTitle: "三体", Year: "2023", Score: 7.8},
			{TMDBID: 204370, Kind: "tv", Title: "繁花", OriginalTitle: "繁花", Year: "2023", Score: 8.1},
		},
		"zh_recent": {
			{TMDBID: 126484, Kind: "tv", Title: "三体", OriginalTitle: "三体", Year: "2023", Score: 7.8},
			{TMDBID: 117376, Kind: "tv", Title: "狂飙", OriginalTitle: "狂飙", Year: "2023", Score: 8.5},
			{TMDBID: 204370, Kind: "tv", Title: "繁花", OriginalTitle: "繁花", Year: "2023", Score: 8.1},
			{TMDBID: 204541, Kind: "tv", Title: "漫长的季节", OriginalTitle: "漫长的季节", Year: "2023", Score: 9.0},
		},
		"ko_today": {
			{TMDBID: 93405, Kind: "tv", Title: "鱿鱼游戏", OriginalTitle: "오징어 게임", Year: "2021", Score: 8.0},
			{TMDBID: 85552, Kind: "tv", Title: "黑暗荣耀", OriginalTitle: "더 글로리", Year: "2022", Score: 8.4},
		},
		"ja_anime": {
			{TMDBID: 13916, Kind: "tv", Title: "进击的巨人", OriginalTitle: "進撃の巨人", Year: "2013", Score: 8.7},
			{TMDBID: 85937, Kind: "tv", Title: "鬼灭之刃", OriginalTitle: "鬼滅の刃", Year: "2019", Score: 8.7},
		},
		"zh_anime": {
			{TMDBID: 95269, Kind: "tv", Title: "灵笼", OriginalTitle: "灵笼", Year: "2019", Score: 8.5},
			{TMDBID: 104877, Kind: "tv", Title: "天官赐福", OriginalTitle: "天官赐福", Year: "2020", Score: 8.2},
		},
	}
	items := rows[section]
	if len(items) == 0 {
		items = rows["trending_week"]
	}
	start := min((page-1)*4, len(items))
	end := min(start+4, len(items))
	pages := (len(items) + 3) / 4
	writeJSON(w, http.StatusOK, map[string]interface{}{
		"items": items[start:end], "page": page, "totalPages": pages,
		"total": len(items), "hasMore": page < pages, "fixture": true,
		"fixtureSection": fmt.Sprintf("tv-home-%s", section),
	})
}

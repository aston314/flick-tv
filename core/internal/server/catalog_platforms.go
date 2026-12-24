package server

import (
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Networks identify broadcasters; watch providers identify regional availability.
// Their numeric IDs belong to separate TMDB namespaces and must not be mixed.
type catalogPlatform struct {
	ID              int    `json:"id"`
	Name            string `json:"name"`
	LogoPath        string `json:"logo_path,omitempty"`
	LogoURL         string `json:"logoUrl,omitempty"`
	LogoFallbackURL string `json:"logoFallbackUrl,omitempty"`
}

func normalizePlatforms(rows []catalogPlatform, size string) []catalogPlatform {
	items := []catalogPlatform{}
	seen := map[int]bool{}
	for _, row := range rows {
		row.Name = strings.TrimSpace(row.Name)
		if row.ID <= 0 || row.Name == "" || seen[row.ID] {
			continue
		}
		seen[row.ID] = true
		row.LogoURL = tmdbImage(row.LogoPath, size)
		row.LogoPath = ""
		row.LogoFallbackURL = ""
		items = append(items, row)
	}
	return items
}

func (s *Server) catalogMoviePlatforms(w http.ResponseWriter, r *http.Request, rawID string) {
	id, ok := catalogInt(rawID, 1, 2147483647)
	if !ok {
		catalogError(w, 400, "无效的 TMDB ID")
		return
	}
	// Use one explicit market; never merge availability across countries.
	const region = "US"
	if s.fixture {
		items := []catalogPlatform{}
		if id == 157336 {
			items = []catalogPlatform{{ID: 8, Name: "Netflix"}, {ID: 9, Name: "Prime Video"}, {ID: 350, Name: "Apple TV"}}
		}
		writeJSON(w, 200, map[string]interface{}{"items": items, "region": region, "attribution": "JustWatch", "fixture": true})
		return
	}
	token := s.tmdbCredential()
	if token == "" {
		catalogError(w, 503, "TMDB 连接尚未就绪")
		return
	}
	type provider struct {
		ID       int    `json:"provider_id"`
		Name     string `json:"provider_name"`
		LogoPath string `json:"logo_path"`
		Priority int    `json:"display_priority"`
	}
	var response struct {
		Results map[string]struct {
			Flatrate []provider `json:"flatrate"`
			Rent     []provider `json:"rent"`
			Buy      []provider `json:"buy"`
		} `json:"results"`
	}
	status, err := s.catalog.get(r.Context(), token, "/movie/"+strconv.Itoa(id)+"/watch/providers", url.Values{}, &response)
	if err != nil {
		catalogError(w, status, err.Error())
		return
	}
	market := response.Results[region]
	rows := append(append(append([]provider{}, market.Flatrate...), market.Rent...), market.Buy...)
	sort.SliceStable(rows, func(i, j int) bool { return rows[i].Priority < rows[j].Priority })
	platforms := make([]catalogPlatform, 0, len(rows))
	for _, row := range rows {
		platforms = append(platforms, catalogPlatform{ID: row.ID, Name: row.Name, LogoPath: row.LogoPath})
	}
	writeJSON(w, 200, map[string]interface{}{"items": normalizeMoviePlatforms(platforms), "region": region, "attribution": "JustWatch", "fixture": false})
}

func platformCatalogQuery(kind string, id int, category string, day time.Time, zone string) (url.Values, bool) {
	date := day.Format("2006-01-02")
	params := url.Values{"include_adult": {"false"}, "sort_by": {"popularity.desc"}}
	release := "primary_release_date"
	if kind == "tv" {
		release = "first_air_date"
		params.Set("with_networks", strconv.Itoa(id))
	} else {
		params.Set("with_watch_providers", strconv.Itoa(id))
		params.Set("watch_region", "US")
		params.Set("with_watch_monetization_types", "flatrate|rent|buy")
	}
	switch category {
	case "popular":
	case "latest":
		params.Set("sort_by", release+".desc")
		params.Set(release+".lte", date)
	case "documentary":
		params.Set("with_genres", "99")
	case "animation":
		params.Set("with_genres", "16")
	case "today", "week":
		if kind != "tv" {
			return nil, false
		}
		start := date
		if category == "week" {
			start, _ = catalogWeekToDate(day)
		}
		params.Set("air_date.gte", start)
		params.Set("air_date.lte", date)
		params.Set("first_air_date.lte", date)
		if zone != "" {
			params.Set("timezone", zone)
		}
	case "month":
		if kind != "tv" {
			return nil, false
		}
		params.Set("first_air_date.gte", day.Format("2006-01")+"-01")
		params.Set("first_air_date.lte", date)
		params.Set("sort_by", "first_air_date.desc")
	case "ongoing":
		if kind != "tv" {
			return nil, false
		}
		params.Set("with_status", "0")
		params.Set("first_air_date.lte", date)
	default:
		return nil, false
	}
	return params, true
}

func (s *Server) catalogPlatformTitles(w http.ResponseWriter, r *http.Request, parts []string) {
	if len(parts) != 3 || (parts[1] != "movie" && parts[1] != "tv") {
		catalogError(w, 400, "无效的平台请求")
		return
	}
	id, ok := catalogInt(parts[2], 1, 2147483647)
	if !ok {
		catalogError(w, 400, "无效的平台 ID")
		return
	}
	page := 1
	if raw := r.URL.Query().Get("page"); raw != "" {
		page, ok = catalogInt(raw, 1, 500)
		if !ok {
			catalogError(w, 400, "页码应为 1–500")
			return
		}
	}
	day, zone, err := catalogRequestCalendar(r, time.Now())
	if err != nil {
		catalogError(w, 400, err.Error())
		return
	}
	category := r.URL.Query().Get("category")
	if category == "" {
		category = "popular"
	}
	kind := parts[1]
	params, ok := platformCatalogQuery(kind, id, category, day, zone)
	if !ok {
		catalogError(w, 400, "未知的平台分类")
		return
	}
	params.Set("page", strconv.Itoa(page))
	if s.fixture {
		s.fixtureCatalog(w, kind, 0, -1, page, "")
		return
	}
	token := s.tmdbCredential()
	if token == "" {
		catalogError(w, 503, "TMDB 连接尚未就绪")
		return
	}
	var response struct {
		TotalPages int         `json:"total_pages"`
		Total      int         `json:"total_results"`
		Results    []tmdbTitle `json:"results"`
	}
	status, err := s.catalog.get(r.Context(), token, "/discover/"+kind, params, &response)
	if err != nil {
		catalogError(w, status, err.Error())
		return
	}
	items := []catalogTitle{}
	seen := map[int]bool{}
	for _, title := range response.Results {
		if title.ID <= 0 || title.Adult || seen[title.ID] {
			continue
		}
		seen[title.ID] = true
		items = append(items, normalizeTitle(title, kind))
	}
	writeJSON(w, 200, map[string]interface{}{"items": items, "page": page, "total": response.Total, "hasMore": page < min(response.TotalPages, 500), "fixture": false})
}

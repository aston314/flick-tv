package server

import (
	"net/http"
	"net/url"
	"strconv"
)

func (s *Server) catalogRecommendations(w http.ResponseWriter, r *http.Request, kind, rawID string) {
	id, ok := catalogInt(rawID, 1, 2147483647)
	if !ok {
		catalogError(w, 400, "无效的 TMDB ID")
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
	if s.fixture {
		items := []catalogTitle{}
		if page == 1 {
			if kind == "movie" && id != 27205 {
				items = append(items, catalogTitle{TMDBID: 27205, Kind: "movie", Title: "盗梦空间", OriginalTitle: "Inception", Year: "2010", Score: 8.4, Poster: tmdbImage("/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg", "w342")})
			} else if kind == "tv" && id != 1396 {
				items = append(items, catalogTitle{TMDBID: 1396, Kind: "tv", Title: "绝命毒师", OriginalTitle: "Breaking Bad", Year: "2008", Score: 8.9, Poster: tmdbImage("/3xnWaLQjelJDDF7LT1WBo6f4BRe.jpg", "w342")})
			}
		}
		writeJSON(w, 200, map[string]interface{}{"items": items, "page": page, "hasMore": false, "fixture": true})
		return
	}
	token := s.tmdbCredential()
	if token == "" {
		catalogError(w, 503, "TMDB 连接尚未就绪")
		return
	}
	var response struct {
		Page       int         `json:"page"`
		TotalPages int         `json:"total_pages"`
		Results    []tmdbTitle `json:"results"`
	}
	params := url.Values{"page": {strconv.Itoa(page)}}
	status, err := s.catalog.get(r.Context(), token, "/"+kind+"/"+strconv.Itoa(id)+"/recommendations", params, &response)
	if err != nil {
		catalogError(w, status, err.Error())
		return
	}
	items := make([]catalogTitle, 0, len(response.Results))
	seen := make(map[int]bool)
	for _, item := range response.Results {
		if item.ID <= 0 || item.ID == id || item.Adult || seen[item.ID] {
			continue
		}
		seen[item.ID] = true
		items = append(items, normalizeTitle(item, kind, catalogLanguage(r.Context())))
	}
	writeJSON(w, 200, map[string]interface{}{"items": items, "page": page, "hasMore": page < min(response.TotalPages, 500), "fixture": false})
}

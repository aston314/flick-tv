package server

import (
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"time"
)

type catalogCollection struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

func (s *Server) catalogCollection(w http.ResponseWriter, r *http.Request, rawID string) {
	id, valid := catalogInt(rawID, 1, 2147483647)
	if !valid {
		catalogError(w, 400, "无效的合集 ID")
		return
	}
	var response struct {
		ID    int         `json:"id"`
		Name  string      `json:"name"`
		Parts []tmdbTitle `json:"parts"`
	}
	if s.fixture {
		if id == 2344 {
			response.ID, response.Name = id, "黑客帝国（系列）"
			response.Parts = []tmdbTitle{{ID: 603, Title: "黑客帝国", Release: "1999-03-31"}, {ID: 604, Title: "黑客帝国2：重装上阵", Release: "2003-05-15"}, {ID: 605, Title: "黑客帝国3：矩阵革命", Release: "2003-11-05"}, {ID: 624860, Title: "黑客帝国4：矩阵重启", Release: "2021-12-16"}}
		} else {
			catalogError(w, 404, "未找到合集")
			return
		}
	} else {
		token := s.tmdbCredential()
		if token == "" {
			catalogError(w, 503, "TMDB 连接尚未就绪")
			return
		}
		status, err := s.catalog.get(r.Context(), token, "/collection/"+strconv.Itoa(id), url.Values{}, &response)
		if err != nil {
			catalogError(w, status, err.Error())
			return
		}
		if response.ID != id {
			catalogError(w, 502, "合集信息不匹配，请重试")
			return
		}
	}
	items := make([]catalogTitle, 0, len(response.Parts))
	seen := map[int]bool{}
	for _, part := range response.Parts {
		if part.ID <= 0 || part.Adult || seen[part.ID] {
			continue
		}
		seen[part.ID] = true
		items = append(items, normalizeTitle(part, "movie", catalogLanguage(r.Context())))
	}
	// Missing/invalid dates sort after dated films; retain the upstream order
	// for equal dates. Future films remain discoverable as metadata.
	sort.SliceStable(items, func(i, j int) bool {
		a, ae := time.Parse("2006-01-02", items[i].Date)
		b, be := time.Parse("2006-01-02", items[j].Date)
		if ae != nil {
			return false
		}
		if be != nil {
			return true
		}
		return a.Before(b)
	})
	writeJSON(w, 200, map[string]interface{}{"id": id, "name": response.Name, "items": items, "fixture": s.fixture})
}

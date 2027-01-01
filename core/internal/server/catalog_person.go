package server

import (
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"
)

type tmdbPersonCredit struct {
	tmdbTitle
	MediaType string `json:"media_type"`
	Character string `json:"character"`
}

type tmdbPerson struct {
	ID         int    `json:"id"`
	Name       string `json:"name"`
	Biography  string `json:"biography"`
	Birthday   string `json:"birthday"`
	Deathday   string `json:"deathday"`
	Birthplace string `json:"place_of_birth"`
	Department string `json:"known_for_department"`
	Profile    string `json:"profile_path"`
	Adult      bool   `json:"adult"`
	Credits    struct {
		Cast []tmdbPersonCredit `json:"cast"`
	} `json:"combined_credits"`
}

type personWork struct {
	catalogTitle
	Character string `json:"character,omitempty"`
	dateOrder string
}

// TMDB combined credits are not paginated. Deduplicate and page the cached
// response here so a TV does not create hundreds of poster elements at once.
func personWorks(person tmdbPerson, kind string, locales ...string) []personWork {
	works := make([]personWork, 0)
	seen := make(map[int]int)
	for _, credit := range person.Credits.Cast {
		if credit.MediaType != kind || credit.ID <= 0 || credit.Adult {
			continue
		}
		if index, ok := seen[credit.ID]; ok {
			if works[index].Character == "" {
				works[index].Character = credit.Character
			}
			continue
		}
		seen[credit.ID] = len(works)
		title := normalizeTitle(credit.tmdbTitle, kind, locales...)
		dateOrder := title.Date
		if _, err := time.Parse("2006-01-02", dateOrder); err != nil {
			dateOrder = ""
		}
		works = append(works, personWork{catalogTitle: title, Character: credit.Character, dateOrder: dateOrder})
	}
	// Sort the full filmography before paging. Unknown dates follow dated works;
	// a stable ID tie-breaker keeps equal-date works on the same page.
	sort.Slice(works, func(i, j int) bool {
		if works[i].dateOrder != works[j].dateOrder {
			return works[i].dateOrder > works[j].dateOrder
		}
		return works[i].TMDBID < works[j].TMDBID
	})
	return works
}

func (s *Server) catalogPerson(w http.ResponseWriter, r *http.Request, parts []string) {
	if len(parts) != 2 && !(len(parts) == 3 && parts[2] == "credits") {
		catalogError(w, 404, "未知人物请求")
		return
	}
	id, valid := catalogInt(parts[1], 1, 2147483647)
	if !valid {
		catalogError(w, 400, "无效的人物 ID")
		return
	}
	credits := len(parts) == 3
	kind, page := r.URL.Query().Get("kind"), 1
	if kind == "" {
		kind = "movie"
	}
	if kind != "movie" && kind != "tv" {
		catalogError(w, 400, "请选择电影或电视剧作品")
		return
	}
	if raw := r.URL.Query().Get("page"); raw != "" {
		page, valid = catalogInt(raw, 1, 500)
		if !valid {
			catalogError(w, 400, "页码应为 1–500")
			return
		}
	}
	var person tmdbPerson
	if s.fixture {
		var ok bool
		person, ok = fixturePerson(id)
		if !ok {
			catalogError(w, 404, "预览库中没有这位演员")
			return
		}
	} else {
		token := s.tmdbCredential()
		if token == "" {
			catalogError(w, 503, "TMDB 连接尚未就绪")
			return
		}
		params := url.Values{"append_to_response": {"combined_credits"}}
		status, err := s.catalog.get(r.Context(), token, "/person/"+strconv.Itoa(id), params, &person)
		if err != nil {
			if status == http.StatusNotFound {
				catalogError(w, status, "没有找到这位演员")
			} else {
				catalogError(w, status, err.Error())
			}
			return
		}
	}
	if person.ID != id || person.Adult {
		catalogError(w, 404, "没有找到这位演员")
		return
	}
	if credits {
		works := personWorks(person, kind, catalogLanguage(r.Context()))
		const pageSize = 24
		start := min((page-1)*pageSize, len(works))
		end := min(start+pageSize, len(works))
		writeJSON(w, 200, map[string]interface{}{"personId": id, "kind": kind, "page": page, "total": len(works), "hasMore": end < len(works), "items": works[start:end]})
		return
	}
	writeJSON(w, 200, map[string]interface{}{
		"id": id, "name": person.Name, "biography": strings.TrimSpace(person.Biography),
		"birthday": person.Birthday, "deathday": person.Deathday, "placeOfBirth": person.Birthplace,
		"department": person.Department, "profileUrl": tmdbImage(person.Profile, "h632"),
		"movieCount": len(personWorks(person, "movie")), "tvCount": len(personWorks(person, "tv")),
	})
}

func fixturePerson(id int) (tmdbPerson, bool) {
	if id != 10297 && id != 17419 {
		return tmdbPerson{}, false
	}
	p := tmdbPerson{ID: id, Name: "马修·麦康纳", Biography: "此人物简介为离线预览数据，用于验证演员介绍、作品分类和返回路径。", Birthday: "1969-11-04", Birthplace: "美国，得克萨斯州", Department: "Acting", Profile: "/lCySuYjhXix3FzQdS4oceDDrXKI.jpg"}
	if id == 17419 {
		p.Name, p.Birthday, p.Profile = "布莱恩·克兰斯顿", "1956-03-07", "/kNyTXGkiSP8W4Gs60hF7UoxZnWN.jpg"
	}
	p.Credits.Cast = []tmdbPersonCredit{
		{tmdbTitle: tmdbTitle{ID: 157336, Title: "星际穿越", OriginalTitle: "Interstellar", Release: "2014-11-05", Poster: "/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg", Score: 8.4, Popularity: 100}, MediaType: "movie", Character: "Cooper"},
	}
	if id == 17419 {
		p.Credits.Cast = []tmdbPersonCredit{{tmdbTitle: tmdbTitle{ID: 1396, Name: "绝命毒师", OriginalName: "Breaking Bad", AirDate: "2008-01-20", Poster: "/3xnWaLQjelJDDF7LT1WBo6f4BRe.jpg", Score: 8.9}, MediaType: "tv", Character: "Walter White"}}
	}
	return p, true
}

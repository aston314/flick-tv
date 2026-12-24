package server

import (
	"net/http"
	"strconv"
	"strings"
)

// These records only exercise the catalog UI in explicit fixture mode. They
// never imply that a movie is available from a torrent swarm.
func (s *Server) fixtureCatalog(w http.ResponseWriter, kind string, id, season, page int, query string) {
	movies := []catalogTitle{
		{TMDBID: 157336, Kind: "movie", Title: "星际穿越", OriginalTitle: "Interstellar", Year: "2014", Date: "2014-11-05", Score: 8.4, Runtime: 169, Overview: "一组探险者穿越虫洞，为人类寻找新的家园。", Poster: tmdbImage("/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg", "w342"), Genres: []string{"科幻", "冒险", "剧情"}},
		{TMDBID: 27205, Kind: "movie", Title: "盗梦空间", OriginalTitle: "Inception", Year: "2010", Score: 8.4, Runtime: 148, Overview: "一个进入他人梦境的团队，接到了一次植入念头的任务。", Poster: tmdbImage("/oYuLEt3zVCKq57qu2F8dT7NIa6f.jpg", "w342"), Genres: []string{"科幻", "动作"}},
		{TMDBID: 438631, Kind: "movie", Title: "沙丘", OriginalTitle: "Dune", Year: "2021", Score: 7.8, Runtime: 155, Overview: "年轻的保罗来到沙漠星球，面对家族的命运与未知的未来。", Poster: tmdbImage("/d5NXSklXo0qyIYkgV94XAgMIckC.jpg", "w342"), Genres: []string{"科幻", "冒险"}},
		{TMDBID: 11, Kind: "movie", Title: "星球大战", OriginalTitle: "Star Wars", Year: "1977", Score: 8.2, Runtime: 121, Overview: "在遥远的银河系，一段冒险由此开始。", Poster: tmdbImage("/6FfCtAuVAW8XJjZ7eWeLibRLWTw.jpg", "w342"), Genres: []string{"冒险", "科幻"}},
		{TMDBID: 129, Kind: "movie", Title: "千与千寻", OriginalTitle: "千と千尋の神隠し", Year: "2001", Score: 8.5, Runtime: 125, Overview: "千寻在陌生的世界里寻找勇气，踏上解救父母的旅程。", Genres: []string{"动画", "奇幻"}},
		{TMDBID: 603, Kind: "movie", Title: "黑客帝国", OriginalTitle: "The Matrix", Year: "1999", Score: 8.2, Runtime: 136, Genres: []string{"科幻", "动作"}, Collection: &catalogCollection{ID: 2344, Name: "黑客帝国（系列）"}},
		{TMDBID: 550, Kind: "movie", Title: "搏击俱乐部", OriginalTitle: "Fight Club", Year: "1999", Score: 8.4, Runtime: 139, Genres: []string{"剧情"}},
		{TMDBID: 680, Kind: "movie", Title: "低俗小说", OriginalTitle: "Pulp Fiction", Year: "1994", Score: 8.5, Runtime: 154, Genres: []string{"犯罪", "剧情"}},
	}
	shows := []catalogTitle{
		{TMDBID: 1396, Kind: "tv", Title: "绝命毒师", OriginalTitle: "Breaking Bad", Year: "2008", Score: 8.9, Overview: "一位化学教师做出一个改变命运的选择。", Poster: tmdbImage("/3xnWaLQjelJDDF7LT1WBo6f4BRe.jpg", "w342"), Genres: []string{"剧情", "犯罪"}},
		{TMDBID: 1399, Kind: "tv", Title: "权力的游戏", OriginalTitle: "Game of Thrones", Year: "2011", Score: 8.5, Overview: "多个家族争夺维斯特洛的王位。", Genres: []string{"剧情", "奇幻"}},
		{TMDBID: 66732, Kind: "tv", Title: "怪奇物语", OriginalTitle: "Stranger Things", Year: "2016", Score: 8.6, Overview: "小镇上的少年们发现了超乎想象的秘密。", Genres: []string{"科幻", "悬疑"}},
		{TMDBID: 19885, Kind: "tv", Title: "神探夏洛克", OriginalTitle: "Sherlock", Year: "2010", Score: 8.5, Genres: []string{"犯罪", "悬疑"}},
		{TMDBID: 94997, Kind: "tv", Title: "龙之家族", OriginalTitle: "House of the Dragon", Year: "2022", Score: 8.3, Genres: []string{"奇幻"}},
	}
	if kind == "tv" && id == 93405 {
		shows = append(shows, catalogTitle{TMDBID: 93405, Kind: "tv", Title: "鱿鱼游戏", OriginalTitle: "오징어 게임", Year: "2021", Overview: "用于验证非英语剧集直接选集在线播放。"})
	}
	all := movies
	if kind == "tv" {
		all = shows
	}
	if id > 0 {
		for _, title := range all {
			if title.TMDBID == id {
				title.OriginalLanguage = "en"
				title.OriginalLanguageName = "英语"
				title.CountryCodes = []string{"US"}
				title.Countries = []string{"美国"}
				if id == 129 {
					title.OriginalLanguage = "ja"
					title.OriginalLanguageName = "日语"
					title.CountryCodes = []string{"JP"}
					title.Countries = []string{"日本"}
				}
				if id == 93405 {
					title.OriginalLanguage = "ko"
					title.OriginalLanguageName = "韩语"
					title.CountryCodes = []string{"KR"}
					title.Countries = []string{"韩国"}
				}
				if season >= 0 {
					episodes := []catalogEpisode{}
					for i := 1; i <= 7; i++ {
						episodes = append(episodes, catalogEpisode{ID: 100000 + i, Number: i, Name: "第 " + strconv.Itoa(i) + " 集", Overview: "预览集信息，用于验证选集和资源查找参数。", Date: "2008-01-20", Runtime: 48})
					}
					writeJSON(w, 200, map[string]interface{}{"tmdbId": id, "kind": kind, "season": season, "episodes": episodes, "fixture": true})
					return
				}
				title.TorrentSearchAllowed = true
				title.RegionalOnlineSources = prefersRegionalOnline(title.CountryCodes)
				if id == 157336 {
					title.Backdrop = "https://image.tmdb.org/t/p/w1280/8sNiAPPYU14PUepFNeSNGUTiHW.jpg"
					title.BackdropThumbnail = "https://image.tmdb.org/t/p/w780/8sNiAPPYU14PUepFNeSNGUTiHW.jpg"
					title.Cast = []catalogPerson{
						{ID: 10297, Name: "马修·麦康纳", Character: "Cooper", ProfilePath: "/lCySuYjhXix3FzQdS4oceDDrXKI.jpg", ProfileURL: "https://image.tmdb.org/t/p/w185/lCySuYjhXix3FzQdS4oceDDrXKI.jpg"},
						{Name: "安妮·海瑟薇", Character: "Brand", ProfilePath: "/s6tflSD20MGz04ZR2R1lZvhmC4Y.jpg", ProfileURL: "https://image.tmdb.org/t/p/w185/s6tflSD20MGz04ZR2R1lZvhmC4Y.jpg"},
						{Name: "迈克尔·凯恩", Character: "Professor Brand", ProfilePath: "/bVZRMlpjTAO2pJK6v90buFgVbSW.jpg", ProfileURL: "https://image.tmdb.org/t/p/w185/bVZRMlpjTAO2pJK6v90buFgVbSW.jpg"},
						{Name: "杰西卡·查斯坦", Character: "Murph", ProfilePath: "/lodMzLKSdrPcBry6TdoDsMN3Vge.jpg", ProfileURL: "https://image.tmdb.org/t/p/w185/lodMzLKSdrPcBry6TdoDsMN3Vge.jpg"},
						{Name: "演员头像缺失示例", Character: "预览角色"},
					}
				}
				if id == 1396 {
					title.Backdrop = "https://image.tmdb.org/t/p/w1280/tsRy63Mu5cu8etL1X7ZLyf7UP1M.jpg"
					title.BackdropThumbnail = "https://image.tmdb.org/t/p/w780/tsRy63Mu5cu8etL1X7ZLyf7UP1M.jpg"
					title.Cast = []catalogPerson{
						{ID: 17419, Name: "布莱恩·克兰斯顿", Character: "Walter White", ProfilePath: "/kNyTXGkiSP8W4Gs60hF7UoxZnWN.jpg", ProfileURL: "https://image.tmdb.org/t/p/w185/kNyTXGkiSP8W4Gs60hF7UoxZnWN.jpg"},
						{Name: "亚伦·保尔", Character: "Jesse Pinkman", ProfilePath: "/8Ac9uuoYwZoYVAIJfRLzzLsGGJn.jpg", ProfileURL: "https://image.tmdb.org/t/p/w185/8Ac9uuoYwZoYVAIJfRLzzLsGGJn.jpg"},
						{Name: "安娜·冈", Character: "Skyler White", ProfilePath: "/adppyeu1a4REN3khtgmXusrapFi.jpg", ProfileURL: "https://image.tmdb.org/t/p/w185/adppyeu1a4REN3khtgmXusrapFi.jpg"},
						{Name: "RJ·米特", Character: "Walter White Jr.", ProfilePath: "/sNPA92ZrssYhlaB1UA2pWcLD9db.jpg", ProfileURL: "https://image.tmdb.org/t/p/w185/sNPA92ZrssYhlaB1UA2pWcLD9db.jpg"},
						{Name: "演员头像缺失示例", Character: "预览角色"},
					}
				}
				if kind == "tv" {
					title.Platforms = []catalogPlatform{{ID: 174, Name: "AMC"}, {ID: 213, Name: "Netflix"}}
					title.Seasons = []catalogSeason{{ID: 1, Number: 1, Name: "第 1 季", EpisodeCount: 7}, {ID: 2, Number: 2, Name: "第 2 季", EpisodeCount: 13}}
				}
				s.updateWatchedMetadata(title)
				writeJSON(w, 200, title)
				return
			}
		}
		catalogError(w, 404, "预览库中没有这部影片")
		return
	}
	if query == "error" {
		catalogError(w, 502, "预览媒体库请求失败，请重试")
		return
	}
	items := []catalogTitle{}
	for _, title := range all {
		if query == "" || strings.Contains(strings.ToLower(title.Title+" "+title.OriginalTitle), strings.ToLower(query)) {
			items = append(items, title)
		}
	}
	total := len(items)
	start := min((page-1)*4, total)
	end := min(start+4, total)
	pages := (total + 3) / 4
	writeJSON(w, 200, map[string]interface{}{"items": items[start:end], "page": page, "totalPages": pages, "total": total, "hasMore": page < pages, "fixture": true})
}

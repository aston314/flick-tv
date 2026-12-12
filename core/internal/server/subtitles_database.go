package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/text/language"
	"tv.flick.local/core/internal/subtitlemeta"
)

// Missing provider identifies existing downloads and remembered choices.
func subtitleProvider(provider string) string {
	switch provider {
	case "", "opensubtitles-public":
		return "opensubtitles-public"
	case "subtitledb":
		return provider
	case "xunlei", "shooter":
		return provider
	default:
		return ""
	}
}

func subtitleDBLanguage(code string) string {
	switch code {
	case "chi":
		return "zh"
	case "zht":
		return "zt"
	case "pob":
		return "pb"
	}
	tag, err := language.Parse(code)
	if err != nil {
		return ""
	}
	base, _ := tag.Base()
	if base.String() == "und" {
		return ""
	}
	return base.String()
}

func (p *publicSubtitleService) searchSubtitleDB(ctx context.Context, identity subtitleIdentity, code string) ([]publicSubtitle, error) {
	dbLanguage := subtitleDBLanguage(code)
	if dbLanguage == "" {
		return nil, nil
	}
	path := "/v1/by-imdb/" + normalizeIMDB(identity.IMDB)
	if subtitleIsSeries(identity) {
		if identity.Season > 0 || identity.Episode > 0 {
			path += "/season/" + strconv.Itoa(identity.Season)
		}
		if identity.Episode > 0 {
			path += "/episode/" + strconv.Itoa(identity.Episode)
		}
	}
	data, err := p.get(ctx, p.database+path+"?"+url.Values{"lang": {dbLanguage}, "limit": {"30"}}.Encode())
	if err != nil {
		var failure *subtitleFetchError
		if errors.As(err, &failure) && failure.Status == http.StatusNotFound {
			return nil, nil
		}
		return nil, err
	}
	var response struct {
		Title struct {
			IMDB string `json:"imdb"`
		} `json:"title"`
		Subtitles struct {
			Items *[]struct {
				ID       sourceNumber `json:"id"`
				Language string       `json:"language"`
				Format   string       `json:"format"`
				Release  string       `json:"release_name"`
				Hearing  bool         `json:"hearing_impaired"`
			} `json:"items"`
		} `json:"subtitles"`
	}
	if json.Unmarshal(data, &response) != nil || response.Subtitles.Items == nil ||
		normalizeIMDB(response.Title.IMDB) != normalizeIMDB(identity.IMDB) {
		return nil, fmt.Errorf("字幕来源返回了无效的影片结果")
	}
	rows := []publicSubtitle{}
	for _, item := range *response.Subtitles.Items {
		format := strings.ToLower(item.Format)
		if item.ID <= 0 || item.Language != dbLanguage || (format != "srt" && format != "vtt" && format != "ass" && format != "ssa") {
			continue
		}
		name := strings.TrimSpace(item.Release)
		if name == "" {
			name = identity.Title
		}
		if len(name) > 1024 {
			name = strconv.FormatInt(int64(item.ID), 10)
		}
		fileName := name
		if !strings.EqualFold(filepath.Ext(fileName), "."+format) {
			fileName += "." + format
		}
		row := publicSubtitle{Provider: "subtitledb", FileID: item.ID, Language: code, FileName: fileName, Release: name}
		if item.Hearing {
			row.Hearing = "1"
		}
		rows = append(rows, row)
		if len(rows) == 30 {
			break
		}
	}
	return rows, nil
}

// This independent request never waits for the legacy provider or the local
// torrent fingerprint. The UI keeps successful rows from either source.
func (s *Server) subtitleDBSearch(w http.ResponseWriter, r *http.Request, body map[string]interface{}) {
	var payload struct {
		Provider, Query, Languages, Locale string
		Context                            subtitleIdentity `json:"subtitleContext"`
	}
	raw, _ := json.Marshal(body)
	if json.Unmarshal(raw, &payload) != nil || payload.Provider != "subtitledb" {
		catalogError(w, 400, "字幕来源无效")
		return
	}
	identity := payload.Context
	if normalizeIMDB(identity.IMDB) == "" || identity.Season < 0 || identity.Season > 1000 || identity.Episode < 0 || identity.Episode > 10000 ||
		(identity.Title != "" && payload.Query != "" && !strings.EqualFold(strings.TrimSpace(payload.Query), strings.TrimSpace(identity.Title))) {
		catalogError(w, 400, "该字幕来源需要当前影片的 IMDb 编号")
		return
	}
	started := time.Now()
	languages := publicLanguages(payload.Languages)
	type result struct {
		rows []publicSubtitle
		err  error
	}
	results := make([]result, len(languages))
	var wg sync.WaitGroup
	for i, code := range languages {
		wg.Add(1)
		go func(i int, code string) {
			defer wg.Done()
			results[i].rows, results[i].err = s.publicSubs.searchSubtitleDB(r.Context(), identity, code)
		}(i, code)
	}
	wg.Wait()
	items := []map[string]interface{}{}
	seen := map[sourceNumber]bool{}
	failures := 0
	for _, result := range results {
		if result.err != nil {
			failures++
			continue
		}
		for _, row := range result.rows {
			if seen[row.FileID] || len(items) >= 60 {
				continue
			}
			seen[row.FileID] = true
			meta := subtitlemeta.Describe(subtitlemeta.Input{ID: uint64(row.FileID), Language: row.Language, Codec: strings.TrimPrefix(filepath.Ext(row.FileName), "."), SDH: row.Hearing == "1"}, payload.Locale)
			items = append(items, map[string]interface{}{
				"fileId": row.FileID, "fileName": row.FileName, "release": row.Release,
				"language": subtitleLanguage(row.Language), "provider": "subtitledb",
				"downloadsKnown": false, "hashMatch": false,
				"hearingImpaired": row.Hearing == "1", "track": meta,
			})
		}
	}
	log.Printf("subtitle_search provider=subtitledb language_count=%d failed_languages=%d matched_rows=%d elapsed_ms=%d", len(languages), failures, len(items), time.Since(started).Milliseconds())
	if failures == len(languages) {
		catalogError(w, 502, "SubtitleDB 暂时不可用，请稍后重试")
		return
	}
	writeJSON(w, 200, map[string]interface{}{"items": items, "provider": "subtitledb", "matchMode": "imdb", "partial": failures > 0})
}

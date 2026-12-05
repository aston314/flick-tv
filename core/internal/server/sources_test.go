package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	product "tv.flick.local"
)

const testHashA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
const testHashB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

func TestNativeMovieSourcesResolveIMDBMergeHashesAndSortQuality(t *testing.T) {
	calls := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/tmdb/movie/157336/external_ids":
			if r.URL.Query().Get("language") != "zh" {
				t.Error("wrong metadata language")
			}
			writeJSON(w, 200, map[string]string{"imdb_id": "tt0816692"})
		case r.URL.Path == "/yts":
			if r.URL.Query().Get("imdb_id") != "tt0816692" {
				t.Error("YTS must use IMDb")
			}
			writeJSON(w, 200, map[string]interface{}{"data": map[string]interface{}{"movie": map[string]interface{}{"title": "Interstellar", "imdb_code": "tt0816692", "torrents": []interface{}{map[string]interface{}{"hash": testHashA, "quality": "1080p", "type": "bluray", "video_codec": "x264", "seeds": 10}}}}})
		case strings.Contains(r.URL.Path, "/stream/movie/tt0816692.json"):
			writeJSON(w, 200, map[string]interface{}{"streams": []interface{}{map[string]interface{}{"infoHash": testHashA, "title": "Interstellar.1080p\n👤 20 💾 2.0 GB ⚙️ YTS"}, map[string]interface{}{"infoHash": testHashB, "title": "Interstellar.2160p.HEVC\n👤 4 💾 6.0 GB ⚙️ 1337x"}}})
		case r.URL.Path == "/apibay":
			writeJSON(w, 200, []map[string]string{})
		default:
			t.Error("wrong provider route", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.state.TMDBToken = "private"
	s.catalog.base = upstream.URL + "/tmdb"
	s.sources.yts = upstream.URL + "/yts"
	s.sources.torrentio = upstream.URL
	s.sources.apibay = upstream.URL + "/apibay"
	for i := 0; i < 2; i++ {
		w := send(t, s, "POST", "/api/catalog/sources", `{"kind":"movie","tmdbId":157336}`)
		var result sourceResult
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &result) != nil {
			t.Fatal(w.Code, w.Body.String())
		}
		if len(result.Items) != 2 || len(result.Providers) != 3 || result.Items[0].Quality != "2160p" || result.Items[1].Seeders != 20 || result.IMDBID != "tt0816692" || result.Partial {
			t.Fatalf("wrong merged sources: %s", w.Body.String())
		}
		calls++
	}
	if calls != 2 || len(s.sources.cache) != 1 {
		t.Fatal("source cache missing")
	}
}
func TestNativeMovieKeepsYTSIfTorrentioFailsAndRejectsMismatchedMovie(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/yts" {
			writeJSON(w, 200, map[string]interface{}{"data": map[string]interface{}{"movie": map[string]interface{}{"title": "Film", "imdb_code": r.URL.Query().Get("imdb_id"), "torrents": []interface{}{map[string]string{"hash": testHashA, "quality": "720p"}}}}})
		} else if r.URL.Path == "/apibay" {
			writeJSON(w, 200, []map[string]string{})
		} else {
			w.WriteHeader(502)
		}
	}))
	defer upstream.Close()
	s := newSourceService()
	s.yts = upstream.URL + "/yts"
	s.torrentio = upstream.URL
	s.apibay = upstream.URL + "/apibay"
	result := s.search(context.Background(), "movie", "tt0816692")
	if len(result.Items) != 1 || !result.Partial || len(s.cache) != 0 || result.Providers[1].Status != "error" {
		t.Fatalf("lost usable provider: %+v", result)
	}
	data := eztvPage{IMDB: "0903747", Count: 1}
	if len(normalizeEZTV(data, "tt0000001")) != 0 {
		t.Fatal("mismatched records accepted")
	}
}
func TestEZTVLoadsAllPagesAndKeepsEpisodePackIdentity(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("imdb_id") != "0903747" {
			t.Error("EZTV needs numeric IMDb ID")
		}
		switch r.URL.Query().Get("page") {
		case "1":
			writeJSON(w, 200, map[string]interface{}{"imdb_id": "0903747", "torrents_count": 201, "limit": 100, "torrents": []interface{}{map[string]interface{}{"imdb_id": "0903747", "hash": testHashA, "filename": "Series.S01.PACK.1080p.x265", "season": "1", "episode": "0", "seeds": 6, "size_bytes": "2000000000"}}})
		case "2":
			writeJSON(w, 200, map[string]interface{}{"imdb_id": "0903747", "torrents_count": 201, "limit": 100, "torrents": []interface{}{map[string]interface{}{"imdb_id": "0903747", "hash": testHashB, "filename": "Series.S01E02.720p.x264", "season": "1", "episode": "2", "seeds": 12}}})
		case "3":
			writeJSON(w, 200, map[string]interface{}{"imdb_id": "0000001", "torrents_count": 201, "limit": 100, "torrents": []interface{}{}})
		default:
			t.Error("wrong page")
			w.WriteHeader(400)
		}
	}))
	defer upstream.Close()
	s := newSourceService()
	s.eztv = upstream.URL
	result, err := s.television(context.Background(), "tt0903747")
	if err != nil || len(result.Items) != 2 || !result.Partial {
		t.Fatal(err, result)
	}
	if result.Items[0].Episode != 2 || !result.Items[1].Pack || result.Items[1].Size == "" || result.Items[1].Codec != "HEVC" {
		t.Fatal("episode/pack metadata lost", result.Items)
	}
}
func TestMagnetValidationAndCodecParsing(t *testing.T) {
	if _, h := normalizeMagnet("magnet:?xt=urn:btih:wrong", "", ""); h != "" {
		t.Fatal("invalid magnet accepted")
	}
	magnet, h := normalizeMagnet("", testHashA, "Release name")
	if h != testHashA || !strings.Contains(magnet, "tr=") {
		t.Fatal("missing hash/trackers")
	}
	if releaseCodec("AV1 10bit") != "AV1" || releaseCodec("x265") != "HEVC" {
		t.Fatal("codec mismatch")
	}
}

func TestSeriesSourceValidationRejectsIncorrectIndexNamesWithoutMutatingCache(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/alternative_titles") {
			writeJSON(w, 200, map[string]interface{}{"results": []interface{}{map[string]string{"title": "Breaking Bad"}}})
			return
		}
		writeJSON(w, 200, map[string]interface{}{"id": 1396, "name": "绝命毒师", "original_name": "Breaking Bad"})
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.catalog.base = upstream.URL
	original := sourceResult{Items: []magnetChoice{{Title: "Breaking.Bad.S01E02.1080p", Provider: "EZTV"}, {Title: "Breaking.Brad.S09E03.720p", Provider: "EZTV"}}, Providers: []providerStatus{{Name: "EZTV", Count: 2, Status: "ok"}}}
	result := s.validateSeriesSources(context.Background(), "private", 1396, original)
	if len(result.Items) != 1 || !result.Partial || result.Providers[0].Count != 1 || !strings.Contains(result.Providers[0].Message, "1 个片名不匹配") {
		t.Fatal(result)
	}
	if original.Providers[0].Count != 2 || len(original.Items) != 2 {
		t.Fatal("cached provider result was mutated")
	}
}

package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	product "tv.flick.local"
)

func TestCatalogDetailsExposeOriginalLanguageAndCountriesAfterLocalizedGenres(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/tv/42" {
			w.Write([]byte(`{"id":42,"name":"剧集","original_language":"en","origin_country":["US","GB","US"],"production_countries":[{"iso_3166_1":"CA"}],"genres":[{"name":"剧情"}]}`))
			return
		}
		w.Write([]byte(`{"id":43,"title":"电影","original_language":"ja","production_countries":[{"iso_3166_1":"JP"},{"iso_3166_1":"JP"}]}`))
	}))
	defer upstream.Close()
	s := New(product.Load(), "origins", false, "")
	s.catalog.base = upstream.URL
	s.state.TMDBToken = "test-token"
	for _, path := range []string{"/api/catalog/tv/42", "/api/catalog/movie/43"} {
		w := send(t, s, "GET", path, "")
		var got catalogTitle
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil {
			t.Fatal(w.Body.String())
		}
		if got.Kind == "tv" {
			if !got.TorrentSearchAllowed || got.RegionalOnlineSources {
				t.Fatal("English TV source capabilities are incorrect")
			}
			if got.OriginalLanguage != "en" || got.OriginalLanguageName != "英语" || len(got.Countries) != 2 || got.Countries[0] != "美国" || got.Countries[1] != "英国" {
				t.Fatalf("%+v", got)
			}
		} else if got.OriginalLanguageName != "日语" || len(got.Countries) != 1 || got.Countries[0] != "日本" || !got.TorrentSearchAllowed || !got.RegionalOnlineSources {
			t.Fatalf("Japanese movie must retain torrent availability and use the regional online sources: %+v", got)
		}
	}
	empty := normalizeTitle(tmdbTitle{}, "movie")
	if empty.OriginalLanguageName != "" || len(empty.Countries) != 0 {
		t.Fatalf("missing metadata invented: %+v", empty)
	}
}

func TestEnglishTorrentEntryPolicyPrioritizesLanguageOverCountries(t *testing.T) {
	for _, tt := range []struct {
		language  string
		countries []string
		want      bool
	}{
		{"en", []string{"JP"}, true}, {"EN-US", nil, true}, {"eng", nil, true},
		{"zh", []string{"US"}, false}, {"ko", []string{"US", "KR"}, false}, {"ja", []string{"JP"}, false}, {"fr", []string{"CA"}, false},
		{"", []string{"GB"}, true}, {"und", []string{"AU"}, true}, {"UND", []string{"CA"}, true}, {"", []string{"JP"}, false}, {"", nil, false},
	} {
		if got := englishTorrentCatalog(tt.language, tt.countries); got != tt.want {
			t.Fatalf("%q %v: %v", tt.language, tt.countries, got)
		}
	}
}

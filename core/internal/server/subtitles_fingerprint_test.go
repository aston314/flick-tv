package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	product "tv.flick.local"
)

func TestTorrentFingerprintLocallyPrioritizesPreviousSubtitleWithoutChangingProviderQuery(t *testing.T) {
	const fingerprint = "0123456789abcdef"
	transfer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/subtitles/fingerprint" {
			t.Fatalf("unexpected local sidecar endpoint: %s", r.URL.Path)
		}
		var request map[string]interface{}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Fatal(err)
		}
		if request["torrentId"] != strings.Repeat("ab", 20) || request["index"] != float64(2) {
			t.Fatalf("sidecar did not receive selected torrent file: %+v", request)
		}
		fmt.Fprintf(w, `{"hash":%q,"size":123456789,"matchMode":"local-file"}`, fingerprint)
	}))
	defer transfer.Close()

	var providerPath string
	includeRemembered := true
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		providerPath = r.URL.Path
		if strings.Contains(providerPath, "moviehash-") || strings.Contains(providerPath, "moviebytesize-") {
			t.Fatalf("the legacy provider must receive its existing title query only: %s", providerPath)
		}
		if includeRemembered {
			fmt.Fprint(w, `[
				{"IDSubtitleFile":"43","SubFileName":"Film.second.srt","SubLanguageID":"chi","MovieReleaseName":"Film second","SubDownloadsCnt":"20"},
				{"IDSubtitleFile":"42","SubFileName":"Film.first.srt","SubLanguageID":"chi","MovieReleaseName":"Film first","SubDownloadsCnt":"10"}
			]`)
		} else {
			fmt.Fprint(w, `[{"IDSubtitleFile":"43","SubFileName":"Film.second.srt","SubLanguageID":"chi","MovieReleaseName":"Film second","SubDownloadsCnt":"20"}]`)
		}
	}))
	defer upstream.Close()

	s := New(product.Load(), "test", false, transfer.URL)
	s.publicSubs.search = upstream.URL
	s.rememberSubtitleFileChoice(fingerprint, SubtitleFileChoice{
		FileID: 42, FileName: "Film.first.srt", Language: "zh", Release: "Film first", Downloads: 10,
	})
	response := send(t, s, http.MethodPost, "/api/subtitles/search", `{"query":"Film","title":"Film","languages":"zh","torrentId":"`+strings.Repeat("ab", 20)+`","index":2}`)
	if response.Code != http.StatusOK {
		t.Fatalf("search status=%d body=%s", response.Code, response.Body.String())
	}
	var result struct {
		Items []struct {
			FileID                uint64 `json:"fileId"`
			PreviousTorrentChoice bool   `json:"previousTorrentChoice"`
		} `json:"items"`
		Fingerprint string `json:"torrentFingerprint"`
		MatchMode   string `json:"matchMode"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if providerPath != "/query-Film/sublanguageid-chi" {
		t.Fatalf("provider search method changed: %s", providerPath)
	}
	if result.Fingerprint != fingerprint || result.MatchMode != "title" || len(result.Items) != 2 {
		t.Fatalf("unexpected response: %s", response.Body.String())
	}
	if result.Items[0].FileID != 42 || !result.Items[0].PreviousTorrentChoice || result.Items[1].FileID != 43 {
		t.Fatalf("previous choice was not prioritized locally: %s", response.Body.String())
	}

	includeRemembered = false
	response = send(t, s, http.MethodPost, "/api/subtitles/search", `{"query":"Film","title":"Film","languages":"zh","torrentId":"`+strings.Repeat("ab", 20)+`","index":2}`)
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &result) != nil {
		t.Fatalf("search without previous provider result failed: %d %s", response.Code, response.Body.String())
	}
	if len(result.Items) != 2 || result.Items[0].FileID != 42 || !result.Items[0].PreviousTorrentChoice {
		t.Fatalf("locally remembered subtitle was not included when absent upstream: %s", response.Body.String())
	}
}

func TestTorrentFingerprintFiltersCurrentProviderResultsLocally(t *testing.T) {
	const fingerprint = "0123456789abcdef"
	transfer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, `{"hash":%q,"size":123456789,"matchMode":"local-file"}`, fingerprint)
	}))
	defer transfer.Close()
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/query-Film/sublanguageid-chi" {
			t.Fatalf("existing title search path changed: %s", r.URL.Path)
		}
		fmt.Fprint(w, `[
			{"IDSubtitleFile":"41","SubFileName":"Film.exact.srt","SubLanguageID":"chi","MovieHash":"0123456789abcdef","MovieByteSize":"123456789"},
			{"IDSubtitleFile":"42","SubFileName":"Film.other.srt","SubLanguageID":"chi","MovieHash":"fedcba9876543210","MovieByteSize":"123456789"},
			{"IDSubtitleFile":"43","SubFileName":"Film.nohash.srt","SubLanguageID":"chi","MovieHash":"0\u0000\u0000\u0000\u0000\u0000\u0000\u0000"}
		]`)
	}))
	defer upstream.Close()

	s := New(product.Load(), "test", false, transfer.URL)
	s.publicSubs.search = upstream.URL
	response := send(t, s, http.MethodPost, "/api/subtitles/search", `{"query":"Film","languages":"zh","torrentId":"`+strings.Repeat("ab", 20)+`","index":0}`)
	if response.Code != http.StatusOK {
		t.Fatalf("search status=%d body=%s", response.Code, response.Body.String())
	}
	var result struct {
		Items []struct {
			FileID    uint64 `json:"fileId"`
			HashMatch bool   `json:"hashMatch"`
		} `json:"items"`
		MatchMode string `json:"matchMode"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result.MatchMode != "fingerprint" || len(result.Items) != 1 || result.Items[0].FileID != 41 || !result.Items[0].HashMatch {
		t.Fatalf("expected locally filtered exact file match, got %s", response.Body.String())
	}
}

func TestSubtitleFileChoicePersistsAcrossRestart(t *testing.T) {
	const fingerprint = "fedcba9876543210"
	dir := t.TempDir()
	first := New(product.Load(), "test", false, "")
	if err := first.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	first.rememberSubtitleFileChoice(fingerprint, SubtitleFileChoice{
		FileID: 99, FileName: "Show.S01E02.zh.srt", Language: "zh", Release: "Show S01E02",
	})

	restarted := New(product.Load(), "test-restart", false, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if !restarted.isPreviousSubtitleChoice(fingerprint, publicSubtitle{FileID: 99, Language: "chi"}) {
		t.Fatal("subtitle selection was not remembered for the same file and language")
	}
	if restarted.isPreviousSubtitleChoice(fingerprint, publicSubtitle{FileID: 99, Language: "eng"}) {
		t.Fatal("subtitle selection leaked across languages")
	}
}

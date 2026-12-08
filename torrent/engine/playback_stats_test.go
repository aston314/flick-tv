// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"testing"

	"server/torr"
)

func TestPlaybackStatsReadOnlyCurrentFile(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	e := &engine{
		library: map[string]*entry{"hash": {Files: []mediaFile{{Index: 0, Length: 123456}}, Selected: []int{0}}},
		active:  "hash",
		session: &session{ctx: ctx, tor: &torr.Torrent{DownloadSpeed: 6800000}},
	}
	w := httptest.NewRecorder()
	e.ServeHTTP(w, httptest.NewRequest("GET", "/v1/torrents/hash/stats?index=0", nil))
	var got struct {
		ID   string  `json:"torrentId"`
		Rate float64 `json:"downloadBytesPerSecond"`
		Size int64   `json:"fileSizeBytes"`
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || got.ID != "hash" || got.Rate != 6800000 || got.Size != 123456 {
		t.Fatalf("unexpected stats: %d %s", w.Code, w.Body.String())
	}
	for _, path := range []string{"/v1/torrents/missing/stats?index=0", "/v1/torrents/hash/stats?index=1"} {
		w := httptest.NewRecorder()
		e.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 404 || e.active != "hash" {
			t.Fatalf("stats activated an unrelated source: %d", w.Code)
		}
	}
	cancel()
	w = httptest.NewRecorder()
	e.ServeHTTP(w, httptest.NewRequest("GET", "/v1/torrents/hash/stats?index=0", nil))
	if w.Code != 404 {
		t.Fatal("closed session still reports live statistics")
	}
}

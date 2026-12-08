// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"math"
	"net/http"
	"strconv"
	"strings"
)

// This read-only snapshot never activates a session or enumerates cache pieces.
func (e *engine) playbackStats(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "GET required", http.StatusMethodNotAllowed)
		return
	}
	hash := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/v1/torrents/"), "/stats")
	index, err := strconv.Atoi(r.URL.Query().Get("index"))
	if err != nil || index < 0 {
		http.Error(w, "invalid file index", http.StatusBadRequest)
		return
	}
	e.mu.Lock()
	v, s := e.library[hash], e.session
	if v == nil || s == nil || e.active != hash || s.ctx.Err() != nil || index >= len(v.Files) || !containsIndex(v.Selected, index) {
		e.mu.Unlock()
		http.NotFound(w, r)
		return
	}
	rate := s.tor.PlaybackDownloadRate()
	if math.IsNaN(rate) || math.IsInf(rate, 0) || rate < 0 {
		rate = 0
	}
	size := v.Files[index].Length
	e.mu.Unlock()
	jsonResponse(w, http.StatusOK, map[string]any{
		"torrentId": hash, "fileIndex": index,
		"downloadBytesPerSecond": rate, "fileSizeBytes": size,
	})
}

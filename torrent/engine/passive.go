// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"net/http"
	"strconv"

	"server/torr/storage/torrstor"
)

// These endpoints inspect an existing session only. In particular they must
// never activate a torrent, open a media reader, or wait for missing pieces.
func (e *engine) passive(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "GET required", http.StatusMethodNotAllowed)
		return
	}
	q := r.URL.Query()
	index, err := strconv.Atoi(q.Get("id")) // app/metainfo index, zero based
	if err != nil || index < 0 {
		http.Error(w, "invalid file id", 400)
		return
	}
	e.mu.Lock()
	s, v := e.session, e.library[q.Get("hash")]
	if s == nil || e.active != q.Get("hash") || v == nil || index >= len(v.Files) || !containsIndex(v.Selected, index) {
		e.mu.Unlock()
		http.NotFound(w, r)
		return
	}
	generation := s.generation
	var offset, length int64
	for _, f := range s.tor.Files() {
		if f.Path() == v.Files[index].Path {
			offset, length = f.Offset(), f.Length()
			break
		}
	}
	cache := s.tor.GetCache()
	e.mu.Unlock()
	if length <= 0 || cache == nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("X-Cache-Session", generation)
	if r.URL.Path == "/cache/ranges" {
		jsonResponse(w, 200, struct {
			Session string               `json:"session"`
			Size    int64                `json:"file_size"`
			Ranges  []torrstor.ByteRange `json:"ranges"`
		}{generation, length, cache.CompletedFileRanges(offset, length)})
		return
	}
	if q.Get("session") != generation {
		http.Error(w, "cache session changed; refresh ranges", http.StatusConflict)
		return
	}
	at, atErr := strconv.ParseInt(q.Get("offset"), 10, 64)
	n, lenErr := strconv.ParseInt(q.Get("len"), 10, 64)
	if atErr != nil || lenErr != nil || at < 0 || n <= 0 || n > 4<<20 || at > length || n > length-at {
		http.Error(w, "invalid cache range (maximum 4 MiB)", 400)
		return
	}
	buf := make([]byte, int(n))
	if cache.ReadCachedFileAt(offset, length, at, buf) != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Length", strconv.Itoa(len(buf)))
	_, _ = w.Write(buf)
}

package server

import (
	"bytes"
	"crypto/sha256"
	"fmt"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"time"
)

func (s *Server) posterPath(id string) string {
	return filepath.Join(s.stateDir, "posters", fmt.Sprintf("%x.jpg", sha256.Sum256([]byte(id))))
}

func (s *Server) posters(w http.ResponseWriter, r *http.Request) {
	id := r.URL.Query().Get("id")
	if id == "" || len(id) > 256 {
		http.Error(w, "invalid video id", 400)
		return
	}
	if s.stateDir == "" {
		http.Error(w, "poster cache unavailable", 503)
		return
	}
	path := s.posterPath(id)
	if r.Method == http.MethodGet || r.Method == http.MethodHead {
		file, err := os.Open(path)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer file.Close()
		info, err := file.Stat()
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "image/jpeg")
		http.ServeContent(w, r, "poster.jpg", info.ModTime(), file)
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "GET or POST required", 405)
		return
	}
	data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 512*1024))
	if err != nil {
		http.Error(w, "poster exceeds 512 KiB", 413)
		return
	}
	config, kind, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || kind != "jpeg" || config.Width < 1 || config.Width > 800 || config.Height < 1 || config.Height > 800 {
		http.Error(w, "invalid poster image", 400)
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		http.Error(w, "could not create poster cache", 500)
		return
	}
	if err := os.WriteFile(path+".tmp", data, 0600); err != nil {
		http.Error(w, "could not save poster", 500)
		return
	}
	if err := os.Rename(path+".tmp", path); err != nil {
		http.Error(w, "could not save poster", 500)
		return
	}
	s.prunePostersLocked()
	writeJSON(w, 200, map[string]interface{}{"posterUrl": "/api/posters?id=" + url.QueryEscape(id), "version": time.Now().UnixNano()})
}

// Match upstream's bounded disk cache. Maintenance runs on writes, never on
// every focus change, progress tick or video frame.
func (s *Server) prunePostersLocked() {
	entries, _ := os.ReadDir(filepath.Join(s.stateDir, "posters"))
	type entry struct {
		name     string
		size     int64
		modified time.Time
	}
	files := []entry{}
	var total int64
	for _, item := range entries {
		if filepath.Ext(item.Name()) != ".jpg" {
			continue
		}
		info, err := item.Info()
		if err != nil {
			continue
		}
		total += info.Size()
		files = append(files, entry{item.Name(), info.Size(), info.ModTime()})
	}
	sort.Slice(files, func(i, j int) bool { return files[i].modified.Before(files[j].modified) })
	for i, file := range files {
		if total <= 256*1024*1024 && len(files)-i <= 2048 {
			break
		}
		if os.Remove(filepath.Join(s.stateDir, "posters", file.name)) == nil {
			total -= file.size
		}
	}
}

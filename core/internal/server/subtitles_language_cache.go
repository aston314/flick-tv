package server

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"tv.flick.local/core/internal/subtitlemeta"
)

// Version 2 invalidates decisions made by the former hand-written script table.
const languageCacheVersion = 2
const languageDocumentLimit = 64 << 10
const languageCacheLimit = 4 << 20

type languageDocument struct {
	Version int                                      `json:"version"`
	File    string                                   `json:"file"`
	Tracks  map[string]subtitlemeta.LanguageEvidence `json:"tracks"`
}

func languageCachePath(dir, key string) string {
	return filepath.Join(dir, "subtitle-languages", fmt.Sprintf("%x.json", sha256.Sum256([]byte(key))))
}

func loadLanguageHints(dir, key string) map[string]subtitlemeta.LanguageEvidence {
	if dir == "" {
		return nil
	}
	path := languageCachePath(dir, key)
	info, err := os.Stat(path)
	if err != nil || info.Size() > languageDocumentLimit || time.Since(info.ModTime()) > 30*24*time.Hour {
		return nil
	}
	f, err := os.Open(path)
	if err != nil {
		return nil
	}
	defer f.Close()
	var doc languageDocument
	if json.NewDecoder(io.LimitReader(f, languageDocumentLimit)).Decode(&doc) != nil || doc.Version != languageCacheVersion || doc.File != key || len(doc.Tracks) > 64 {
		return nil
	}
	touchTranslation(path)
	return doc.Tracks
}

// Called under passive.mu. No background worker, translation request, or media
// reader is created. A debounce bounds flash writes; release flushes the tail.
func (p *passiveSubtitleService) saveLanguages(dir string, force bool) {
	if dir == "" || p.extractor == nil || p.key == "" || (!force && time.Since(p.languageSavedAt) < 3*time.Second) {
		return
	}
	hints := p.extractor.LanguageHints()
	if len(hints) == 0 {
		return
	}
	data, err := json.Marshal(languageDocument{Version: languageCacheVersion, File: p.key, Tracks: hints})
	if err != nil || len(data) > languageDocumentLimit || bytes.Equal(data, p.languageSaved) {
		return
	}
	if atomicCueDocument(languageCachePath(dir, p.key), data) == nil {
		p.languageSaved = data
		p.languageSavedAt = time.Now()
		pruneLanguageHints(dir)
	}
}

func pruneLanguageHints(dir string) {
	base := filepath.Join(dir, "subtitle-languages")
	entries, _ := os.ReadDir(base)
	type entry struct {
		path string
		info os.FileInfo
	}
	var files []entry
	var total int64
	for _, f := range entries {
		if f.IsDir() {
			continue
		}
		path := filepath.Join(base, f.Name())
		info, err := f.Info()
		if err != nil {
			continue
		}
		if strings.HasSuffix(f.Name(), ".tmp") || time.Since(info.ModTime()) > 30*24*time.Hour || info.Size() > languageDocumentLimit {
			_ = os.Remove(path)
			continue
		}
		if strings.HasSuffix(f.Name(), ".json") {
			files = append(files, entry{path, info})
			total += info.Size()
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].info.ModTime().Before(files[j].info.ModTime()) })
	for len(files) > 256 || total > languageCacheLimit {
		if os.Remove(files[0].path) == nil {
			total -= files[0].info.Size()
		}
		files = files[1:]
	}
}

func (p *passiveSubtitleService) clearLanguages(dir string) {
	p.saveLanguages(dir, true)
	p.extractor = nil
	p.key, p.session = "", ""
	p.languageHints, p.languageSaved = nil, nil
	p.languageSavedAt = time.Time{}
}

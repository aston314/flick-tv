package server

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"tv.flick.local/core/internal/passivesubs"
	"tv.flick.local/core/internal/subtitlemeta"
)

const (
	cueCachePolicy     = "hy-daily-spoken-cues-v2"
	cueCacheLimit      = 50 << 20 // includes the legacy batch cache
	cueDocumentLimit   = 2 << 20
	cueDocumentEntries = 6000
	cueCacheFiles      = 1024
	cueCacheTTL        = 30 * 24 * time.Hour
)

type subtitleCacheSource struct {
	Hash   string            `json:"hash"`
	FileID int               `json:"fileId"`
	Track  passivesubs.Track `json:"track"`
}

type savedTranslationCue struct {
	Start      float64 `json:"start"`
	End        float64 `json:"end"`
	Text       string  `json:"text"`
	ASS        string  `json:"ass,omitempty"`
	Translated string  `json:"translated"`
	Fallback   bool    `json:"fallback,omitempty"`
}

type cueDocument struct {
	Policy  string                         `json:"policy"`
	Source  subtitleCacheSource            `json:"source"`
	Target  string                         `json:"target"`
	Entries map[string]savedTranslationCue `json:"entries"`
}

// The journal retains no documents/maps between operations. Its mutex protects
// atomic read/merge/write, not network translation or a player's lifetime.
type cueJournal struct {
	mu        sync.Mutex
	lastPrune time.Time
}

func (t *translationService) translateCachedUpdates(ctx context.Context, stateDir string, q translationRequest, emit func(translationCue) error) (translationResponse, error) {
	source := *q.Cache
	doc := t.journal.load(stateDir, source, q.Target)
	result := translationResponse{Cues: make([]translationCue, len(q.Cues)), Cached: true}
	missing := []translationCue{}
	indices := []int{}
	for i, c := range q.Cues {
		if saved, ok := doc.Entries[savedCueKey(c)]; ok {
			result.Cues[i] = translationCue{ID: c.ID, Text: saved.Translated}
			if emit != nil {
				if err := emit(result.Cues[i]); err != nil {
					return result, err
				}
			}
		} else {
			missing = append(missing, c)
			indices = append(indices, i)
			result.Cached = false
		}
	}
	if len(missing) == 0 {
		result.Persistent = stateDir != ""
		return result, nil
	}
	if err := t.identity(stateDir); err != nil {
		return result, err
	}
	originals := map[string]translationCue{}
	for _, c := range missing {
		originals[c.ID] = c
	}
	delivered := func(c translationCue) error {
		if emit != nil {
			if err := emit(c); err != nil {
				return err
			}
		}
		// Each closed cue is independently valid, including a prefix before EOF.
		if t.journal.save(stateDir, source, q.Target, []translationCue{originals[c.ID]}, []translationCue{c}, q.Position) {
			result.Persistent = true
		}
		return nil
	}
	translated, err := t.scheduled(ctx, q, missing, delivered)
	if err != nil {
		return result, err
	}
	if !sameTranslationIDs(missing, translated) {
		logSubtitleMappingFailure(missing, translationInput(missing), hyResponseMeta{FailureReason: "cached_translation_ids_mismatch"}, "", 0, "cached_translation_ids_mismatch")
		return result, &translationError{502, "mapping", 0}
	}
	for i, c := range translated {
		result.Cues[indices[i]] = c
	}
	return result, nil
}

func validCacheSource(s *subtitleCacheSource, metadataOnly bool) bool {
	s.Hash = strings.ToLower(s.Hash)
	if len(s.Hash) != 40 || strings.Trim(s.Hash, "0123456789abcdef") != "" || s.FileID < 0 {
		return false
	}
	if metadataOnly && s.Track.ID == 0 {
		return true
	}
	t := &s.Track
	if t.ID == 0 || len(t.Language) > 100 || len(t.Title) > 2048 || len(t.Private) > 256<<10 {
		return false
	}
	switch t.Codec {
	case "S_TEXT/UTF8", "S_TEXT/ASS", "S_TEXT/SSA":
	default:
		return false
	}
	t.Language = subtitlemeta.Normalize("", t.Language, t.Title, "zh-Hans").BCP47
	return true
}

func validSavedCue(c savedTranslationCue) bool {
	return !math.IsNaN(c.Start) && !math.IsInf(c.Start, 0) && !math.IsNaN(c.End) && !math.IsInf(c.End, 0) && c.Start >= 0 && c.End > c.Start && c.End <= 1e9 &&
		strings.TrimSpace(c.Text) != "" && len(c.Text) <= 16<<10 && len(c.ASS) <= 64<<10 && strings.TrimSpace(c.Translated) != "" && len(c.Translated) <= 64<<10
}

func savedCueKey(c translationCue) string {
	// Keep original floating-point times; derive a stable identity without the
	// caller's cue ID, random playback session, grouping or subtitle delay.
	raw := strconv.FormatFloat(c.Start, 'g', -1, 64) + ":" + strconv.FormatFloat(c.End, 'g', -1, 64) + ":" + strings.TrimSpace(c.Text) + "\x00" + c.ASS
	return fmt.Sprintf("%x", sha256.Sum256([]byte(raw)))
}

func cueCachePath(stateDir string, source subtitleCacheSource, target string) string {
	return filepath.Join(stateDir, "subtitles", "cue-cache", fmt.Sprintf("%s_%d_%d_%s.json", source.Hash, source.FileID, source.Track.ID, target))
}

func readCueDocument(path string, source subtitleCacheSource, target string) cueDocument {
	empty := cueDocument{Policy: cueCachePolicy, Source: source, Target: target, Entries: map[string]savedTranslationCue{}}
	f, err := os.Open(path)
	if err != nil {
		return empty
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Size() > cueDocumentLimit || time.Since(info.ModTime()) > cueCacheTTL {
		return empty
	}
	var doc cueDocument
	if json.NewDecoder(io.LimitReader(f, cueDocumentLimit+1)).Decode(&doc) != nil || doc.Policy != cueCachePolicy || doc.Target != target || doc.Source.Hash != source.Hash || doc.Source.FileID != source.FileID || doc.Source.Track.ID != source.Track.ID || len(doc.Entries) > cueDocumentEntries {
		return empty
	}
	if !validCacheSource(&doc.Source, false) {
		return empty
	}
	if source.Track.Codec != "" && source.Track.Codec != doc.Source.Track.Codec {
		return empty
	}
	if source.Track.Language != "" && source.Track.Language != doc.Source.Track.Language {
		return empty
	}
	for key, c := range doc.Entries {
		if !validSavedCue(c) || key != savedCueKey(translationCue{Text: c.Text, Start: c.Start, End: c.End, ASS: c.ASS}) {
			delete(doc.Entries, key)
		}
	}
	if doc.Entries == nil {
		doc.Entries = map[string]savedTranslationCue{}
	}
	return doc
}

// Called before core readiness, when no cache write can be active in this
// process. A crash leaves only temporary files; the previous JSON stays valid.
func removeTranslationTemps(stateDir string) {
	for _, name := range []string{"cue-cache", "translation-cache"} {
		dir := filepath.Join(stateDir, "subtitles", name)
		entries, _ := os.ReadDir(dir)
		for _, entry := range entries {
			if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".tmp") {
				_ = os.Remove(filepath.Join(dir, entry.Name()))
			}
		}
	}
}

func touchTranslation(path string) {
	if info, err := os.Stat(path); err == nil && time.Since(info.ModTime()) >= time.Minute {
		now := time.Now()
		_ = os.Chtimes(path, now, now)
	}
}

func (j *cueJournal) load(stateDir string, source subtitleCacheSource, target string) cueDocument {
	j.mu.Lock()
	defer j.mu.Unlock()
	if stateDir == "" {
		return cueDocument{Source: source, Entries: map[string]savedTranslationCue{}}
	}
	j.pruneLocked(stateDir, false)
	path := cueCachePath(stateDir, source, target)
	doc := readCueDocument(path, source, target)
	if len(doc.Entries) > 0 {
		touchTranslation(path)
	}
	return doc
}

func atomicCueDocument(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".cue-*.tmp")
	if err != nil {
		return err
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if err = f.Chmod(0600); err == nil {
		_, err = f.Write(data)
	}
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (j *cueJournal) save(stateDir string, source subtitleCacheSource, target string, raw, translated []translationCue, position float64) bool {
	if stateDir == "" || len(raw) != len(translated) {
		return false
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	path := cueCachePath(stateDir, source, target)
	doc := readCueDocument(path, source, target)
	if doc.Source.Track.Private == "" {
		doc.Source = source
	}
	changed := false
	for i, c := range raw {
		if c.ID != translated[i].ID {
			continue
		}
		saved := savedTranslationCue{Start: c.Start, End: c.End, Text: c.Text, ASS: c.ASS, Translated: translated[i].Text, Fallback: c.Fallback}
		if validSavedCue(saved) {
			if previous, exists := doc.Entries[savedCueKey(c)]; exists && !previous.Fallback && c.Fallback {
				continue
			}
			doc.Entries[savedCueKey(c)] = saved
			changed = true
		}
	}
	if !changed {
		return false
	}
	// Keep useful nearby entries if a malformed/very verbose source exhausts
	// the per-document budget. Nothing is ever marked permanently translated.
	keys := make([]string, 0, len(doc.Entries))
	for key := range doc.Entries {
		keys = append(keys, key)
	}
	sort.Slice(keys, func(i, j int) bool {
		return math.Abs(doc.Entries[keys[i]].Start-position) < math.Abs(doc.Entries[keys[j]].Start-position)
	})
	kept := map[string]savedTranslationCue{}
	header := doc
	header.Entries = nil
	encodedHeader, _ := json.Marshal(header)
	size := len(encodedHeader) + 1024
	for _, key := range keys {
		c := doc.Entries[key]
		encoded, _ := json.Marshal(c)
		cost := len(encoded) + len(key) + 8
		if len(kept) >= cueDocumentEntries || size+cost > cueDocumentLimit-1024 {
			continue
		}
		kept[key] = c
		size += cost
	}
	doc.Entries = kept
	if len(kept) == 0 {
		return false
	}
	data, err := json.Marshal(doc)
	if err != nil || len(data) > cueDocumentLimit {
		return false
	}
	if atomicCueDocument(path, data) != nil {
		return false
	}
	j.pruneLocked(stateDir, true)
	return true
}

func (j *cueJournal) pruneLocked(stateDir string, force bool) {
	if stateDir == "" || (!force && time.Since(j.lastPrune) < time.Minute) {
		return
	}
	j.lastPrune = time.Now()
	type item struct {
		path string
		size int64
		at   time.Time
	}
	files := []item{}
	var total int64
	for _, name := range []string{"cue-cache", "translation-cache"} {
		dir := filepath.Join(stateDir, "subtitles", name)
		entries, _ := os.ReadDir(dir)
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			info, err := entry.Info()
			if err != nil {
				continue
			}
			path := filepath.Join(dir, entry.Name())
			if strings.HasSuffix(entry.Name(), ".tmp") {
				if time.Since(info.ModTime()) > time.Hour {
					_ = os.Remove(path)
				}
				continue
			}
			if !strings.HasSuffix(entry.Name(), ".json") {
				continue
			}
			limit := int64(cueDocumentLimit)
			if name == "translation-cache" {
				limit = 256 << 10
			}
			if info.Size() > limit || time.Since(info.ModTime()) > cueCacheTTL {
				_ = os.Remove(path)
				continue
			}
			files = append(files, item{path, info.Size(), info.ModTime()})
			total += info.Size()
		}
	}
	sort.Slice(files, func(i, j int) bool { return files[i].at.Before(files[j].at) })
	count := len(files)
	for _, f := range files {
		if total <= cueCacheLimit && count <= cueCacheFiles {
			break
		}
		if os.Remove(f.path) == nil {
			total -= f.size
			count--
		}
	}
}

// Read just the leading metadata fields. Entries can be large, and listing
// available tracks must not load every target's cue dictionary into RAM.
func cueDocumentHeader(path string) (cueDocument, error) {
	f, err := os.Open(path)
	if err != nil {
		return cueDocument{}, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.Size() > cueDocumentLimit || time.Since(info.ModTime()) > cueCacheTTL {
		return cueDocument{}, errors.New("expired cache")
	}
	d := json.NewDecoder(io.LimitReader(f, cueDocumentLimit))
	if token, err := d.Token(); err != nil || token != json.Delim('{') {
		return cueDocument{}, errors.New("invalid header")
	}
	var doc cueDocument
	for d.More() {
		key, err := d.Token()
		if err != nil {
			return doc, err
		}
		switch key {
		case "policy":
			err = d.Decode(&doc.Policy)
		case "source":
			err = d.Decode(&doc.Source)
		case "target":
			err = d.Decode(&doc.Target)
		case "entries":
			if doc.Policy == cueCachePolicy && validCacheSource(&doc.Source, false) {
				return doc, nil
			}
			return doc, errors.New("invalid cache identity")
		default:
			return doc, errors.New("unknown cache schema")
		}
		if err != nil {
			return doc, err
		}
	}
	return doc, errors.New("incomplete cache")
}

func (s *Server) restoreTranslationCache(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", 405)
		return
	}
	var q struct {
		Source   subtitleCacheSource `json:"source"`
		Target   string              `json:"targetLanguage"`
		Position float64             `json:"position"`
		Locale   string              `json:"locale"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 256<<10)).Decode(&q) != nil || !validCacheSource(&q.Source, true) || math.IsNaN(q.Position) || math.IsInf(q.Position, 0) {
		http.Error(w, "invalid cache identity", 400)
		return
	}
	target, ok := translationLanguage(q.Target, false)
	if !ok {
		http.Error(w, "invalid target language", 400)
		return
	}
	s.mu.RLock()
	dir := s.stateDir
	s.mu.RUnlock()
	j := &s.translation.journal
	tracks := []passivesubs.Track{}
	cues := []savedTranslationCue{}
	var lastTrack uint64
	var lastUsed time.Time
	if dir != "" && q.Source.Track.ID == 0 {
		j.mu.Lock()
		j.pruneLocked(dir, false)
		entries, _ := os.ReadDir(filepath.Join(dir, "subtitles", "cue-cache"))
		prefix := fmt.Sprintf("%s_%d_", q.Source.Hash, q.Source.FileID)
		for _, entry := range entries {
			if !strings.HasPrefix(entry.Name(), prefix) || !strings.HasSuffix(entry.Name(), "_"+target+".json") {
				continue
			}
			doc, err := cueDocumentHeader(filepath.Join(dir, "subtitles", "cue-cache", entry.Name()))
			if err != nil || doc.Source.Hash != q.Source.Hash || doc.Source.FileID != q.Source.FileID || doc.Target != target {
				continue
			}
			t := doc.Source.Track
			t.Private = ""
			t.Supported = true
			tracks = append(tracks, t)
			if info, err := entry.Info(); err == nil && info.ModTime().After(lastUsed) {
				lastUsed = info.ModTime()
				lastTrack = t.ID
			}
			if len(tracks) >= 64 {
				break
			}
		}
		j.mu.Unlock()
	} else if q.Source.Track.ID != 0 {
		doc := j.load(dir, q.Source, target)
		if len(doc.Entries) > 0 {
			tracks = append(tracks, doc.Source.Track)
			for _, c := range doc.Entries {
				if c.End >= q.Position-30 && c.Start <= q.Position+120 {
					cues = append(cues, c)
				}
			}
			sort.Slice(cues, func(i, j int) bool { return cues[i].Start < cues[j].Start })
			if len(cues) > 3000 {
				cues = cues[:3000]
			}
		}
	}
	inputs := []subtitlemeta.Input{}
	byID := map[uint64]passivesubs.Track{}
	for _, t := range tracks {
		inputs = append(inputs, subtitlemeta.Input{ID: t.ID, Language: t.Language, Title: t.Title, Codec: t.Codec, Default: t.IsDefault, Forced: t.IsForced, SDH: t.IsSDH})
		byID[t.ID] = t
	}
	localized := []passivesubs.Track{}
	for _, meta := range subtitlemeta.List(inputs, q.Locale) {
		t := byID[meta.TrackID]
		t.Metadata = meta
		localized = append(localized, t)
	}
	writeJSON(w, 200, map[string]any{"tracks": localized, "cues": cues, "policy": cueCachePolicy, "lastTrackId": lastTrack})
}

package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"tv.flick.local/core/internal/passivesubs"
	"tv.flick.local/core/internal/subtitlemeta"
)

type passiveSubtitleService struct {
	mu              sync.Mutex
	key, session    string
	extractor       *passivesubs.Extractor
	last            time.Time
	lastUrgent      time.Time
	scanSequence    uint64
	client          *http.Client
	owner           string
	retired         map[string]time.Time
	languageHints   map[string]subtitlemeta.LanguageEvidence
	languageSaved   []byte
	languageSavedAt time.Time
}

func (p *passiveSubtitleService) retire(owner string) {
	if owner == "" {
		return
	}
	if p.retired == nil {
		p.retired = map[string]time.Time{}
	}
	for key, at := range p.retired {
		if time.Since(at) > 5*time.Minute {
			delete(p.retired, key)
		}
	}
	if len(p.retired) >= 64 {
		var oldest string
		var at time.Time
		for key, t := range p.retired {
			if oldest == "" || t.Before(at) {
				oldest = key
				at = t
			}
		}
		delete(p.retired, oldest)
	}
	p.retired[owner] = time.Now()
}

// Request-driven polling keeps no permanent worker or copied video data after
// playback stops. This service only knows the two cache-only HTTP endpoints.
func (s *Server) passiveSubtitles(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodDelete {
		p := &s.passive
		p.mu.Lock()
		defer p.mu.Unlock()
		owner := r.URL.Query().Get("owner")
		if len(owner) > 128 {
			http.Error(w, "invalid playback owner", 400)
			return
		}
		p.retire(owner)
		if (owner != "" && owner == p.owner) || (owner == "" && p.owner == "" && r.URL.Query().Get("documentId") == p.key+":"+p.session) {
			p.clearLanguages(s.stateDir)
			p.owner = ""
		}
		writeJSON(w, 200, map[string]bool{"released": true})
		return
	}
	if r.Method != http.MethodGet {
		http.Error(w, "GET required", 405)
		return
	}
	q := r.URL.Query()
	owner := q.Get("owner")
	hash := strings.ToLower(q.Get("hash"))
	index, err := strconv.Atoi(q.Get("id"))
	track, _ := strconv.ParseUint(q.Get("track"), 10, 64)
	position, _ := strconv.ParseFloat(q.Get("position"), 64)
	if math.IsNaN(position) || math.IsInf(position, 0) || position < 0 {
		position = 0
	}
	if len(hash) != 40 || strings.Trim(hash, "0123456789abcdefABCDEF") != "" || err != nil || index < 0 || len(owner) > 128 {
		http.Error(w, "invalid torrent file", 400)
		return
	}
	if s.transfer == "" {
		http.Error(w, "cache service unavailable", 503)
		return
	}
	p := &s.passive
	p.mu.Lock()
	defer p.mu.Unlock()
	if r.Context().Err() != nil {
		return
	}
	if _, closed := p.retired[owner]; owner != "" && closed {
		http.Error(w, "subtitle playback ended", 409)
		return
	}
	if owner != "" && owner != p.owner {
		p.retire(p.owner)
		p.owner = owner
		p.clearLanguages(s.stateDir)
	}
	if p.client == nil {
		p.client = &http.Client{Timeout: 2 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	query := url.Values{"hash": {hash}, "id": {strconv.Itoa(index)}}
	var snapshot struct {
		Session string              `json:"session"`
		Size    int64               `json:"file_size"`
		Ranges  []passivesubs.Range `json:"ranges"`
	}
	get := func(path string, limit int64) ([]byte, int, error) {
		req, err := http.NewRequestWithContext(ctx, "GET", s.transfer+path, nil)
		if err != nil {
			return nil, 0, err
		}
		res, err := p.client.Do(req)
		if err != nil {
			return nil, 0, err
		}
		defer res.Body.Close()
		b, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
		if int64(len(b)) > limit {
			return nil, res.StatusCode, fmt.Errorf("cache response too large")
		}
		return b, res.StatusCode, err
	}
	b, code, err := get("/cache/ranges?"+query.Encode(), 512<<10)
	if err != nil || code != 200 || json.Unmarshal(b, &snapshot) != nil || snapshot.Session == "" {
		if code == 404 {
			p.clearLanguages(s.stateDir)
			writeJSON(w, 200, map[string]any{"state": "inactive", "tracks": []any{}, "cues": []any{}})
			return
		}
		http.Error(w, "verified cache temporarily unavailable", 503)
		return
	}
	key := hash + ":" + strconv.Itoa(index)
	if p.key != key || p.session != snapshot.Session || p.extractor == nil || time.Since(p.last) > 2*time.Minute {
		p.clearLanguages(s.stateDir)
		p.extractor = passivesubs.New()
		p.key = key
		p.session = snapshot.Session
		p.last = time.Time{}
		p.languageHints = loadLanguageHints(s.stateDir, key)
	}
	selectionChanged := p.extractor.SelectTrack(track)
	urgent := q.Get("urgent") == "1" && time.Since(p.lastUrgent) >= 200*time.Millisecond
	if urgent {
		p.lastUrgent = time.Now()
	}
	performed := selectionChanged || urgent || time.Since(p.last) >= 750*time.Millisecond
	if performed {
		p.scanSequence++
		p.extractor.Scan(snapshot.Size, snapshot.Ranges, func(off, n int64) ([]byte, error) {
			values := url.Values{"hash": {hash}, "id": {strconv.Itoa(index)}, "session": {snapshot.Session}, "offset": {strconv.FormatInt(off, 10)}, "len": {strconv.FormatInt(n, 10)}}
			b, code, err := get("/cache/read?"+values.Encode(), n)
			if err != nil {
				return nil, err
			}
			if code != 200 || int64(len(b)) != n {
				return nil, passivesubs.ErrMiss
			}
			return b, nil
		}, position)
		p.last = time.Now()
	}
	x := p.extractor
	x.RestoreLanguageHints(p.languageHints)
	p.saveLanguages(s.stateDir, false)
	tracks := x.TrackList(q.Get("locale"))
	if tracks == nil {
		tracks = []passivesubs.Track{}
	}
	cues := []passivesubs.Cue{}
	document := key + ":" + snapshot.Session
	unchanged := q.Get("documentId") == document && q.Get("revision") == strconv.FormatUint(x.Revision, 10)
	if track != 0 && !unchanged {
		cues = x.Cues(track)
	}
	writeJSON(w, 200, map[string]any{"state": x.Status, "documentId": document, "revision": x.Revision, "unchanged": unchanged, "tracks": tracks, "cues": cues, "pending": x.PendingStats(), "scan": map[string]any{"sequence": p.scanSequence, "performed": performed}})
}

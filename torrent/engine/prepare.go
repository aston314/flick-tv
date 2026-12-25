// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"math"
	"net/http"
	"strings"
	"sync"
	"time"

	"server/settings"
	"tv.flick.local/torrentengine/seekindex"
)

type preparation struct {
	mu           sync.Mutex
	id           string
	index        int
	phase        string
	error        string
	target       int64
	direct       bool
	cancel       context.CancelFunc
	ctx          context.Context
	buffered     int64
	position     float64
	bufferStart  int64
	bufferMethod string
	stage        string
}

func (p *preparation) finish(err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.phase = "ready"
	if err != nil && !p.direct {
		p.phase = "failed"
		p.error = "预缓冲失败，请重试或选择其他资源"
		if errors.Is(err, context.Canceled) {
			p.phase = "cancelled"
			p.error = "已取消准备播放"
		}
		if errors.Is(err, context.DeadlineExceeded) {
			p.error = "缓冲超时，请重试或选择其他资源"
		}
	}
}

func (p *preparation) playNow() bool {
	p.mu.Lock()
	if p.phase != "preparing" && p.phase != "ready" {
		p.mu.Unlock()
		return false
	}
	p.direct = true
	p.mu.Unlock()
	p.cancel() // stop only preload readers; the session and cache stay alive
	return true
}

func (p *preparation) status(s *session) map[string]any {
	p.mu.Lock()
	defer p.mu.Unlock()
	stat := s.tor.Status()
	filled := p.buffered
	progress := float64(0)
	if p.target > 0 {
		progress = min(100, float64(filled)*100/float64(p.target))
	}
	// Completion is the preload task's state, independent of its last progress
	// sample. Never synthesize bytes or make the UI wait for a full-looking bar.
	return map[string]any{"requestId": p.id, "index": p.index, "phase": p.phase, "direct": p.direct, "progress": progress, "bufferedBytes": filled, "targetBytes": p.target, "downloadBytesPerSecond": int64(stat.DownloadSpeed), "peers": stat.ActivePeers, "error": p.error, "resumePosition": p.position, "bufferStart": p.bufferStart, "bufferMethod": p.bufferMethod, "stage": p.stage}
}

// prepare starts the upstream prebuffer independently of the HTTP request.
// A request ID makes cancellation safe when the user quickly changes sources.
func (e *engine) prepare(w http.ResponseWriter, r *http.Request) {
	hash := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/v1/torrents/"), "/prepare")
	e.mu.Lock()
	defer e.mu.Unlock()
	if r.Method == http.MethodGet || r.Method == http.MethodDelete {
		s := e.session
		id := r.URL.Query().Get("request_id")
		if s == nil || e.active != hash || s.preparation == nil || s.preparation.id != id {
			http.NotFound(w, r)
			return
		}
		if r.Method == http.MethodDelete {
			e.releaseLocked()
			jsonResponse(w, 200, map[string]bool{"cancelled": true})
			return
		}
		s.tor.AddExpiredTime(30 * time.Second)
		jsonResponse(w, 200, s.preparation.status(s))
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "POST, GET or DELETE required", 405)
		return
	}
	var body struct {
		Index     int     `json:"index"`
		RequestID string  `json:"requestId"`
		Action    string  `json:"action"`
		Position  float64 `json:"position"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil || len(body.RequestID) < 1 || len(body.RequestID) > 96 || body.Position < 0 || math.IsInf(body.Position, 0) || math.IsNaN(body.Position) || body.Position > 366*24*3600 {
		http.Error(w, "invalid preparation request", 400)
		return
	}
	v := e.library[hash]
	if v == nil || body.Index < 0 || body.Index >= len(v.Files) || !containsIndex(v.Selected, body.Index) {
		http.NotFound(w, r)
		return
	}
	if e.active == hash && e.session != nil && e.session.preparation != nil && e.session.preparation.id == body.RequestID {
		if body.Action == "play" && !e.session.preparation.playNow() {
			http.Error(w, "preparation failed; retry required", http.StatusConflict)
			return
		}
		jsonResponse(w, 200, e.session.preparation.status(e.session))
		return
	}
	if body.Action != "" {
		http.NotFound(w, r)
		return
	}
	// Only the current preparation owns the cache and its pending reads.
	e.releaseLocked()
	s, err := e.activate(v)
	if err != nil {
		apiError(w, err)
		return
	}
	target := settings.BTsets.CacheSize * int64(settings.BTsets.PreloadCache) / 100
	if target <= 0 {
		target = settings.BTsets.CacheSize / 2
	}
	target = min(target, v.Files[body.Index].Length)
	job := &preparation{id: body.RequestID, index: body.Index, phase: "preparing", target: target, position: body.Position, bufferMethod: "start", stage: "buffering"}
	if body.Position > 0 {
		job.stage = "locating"
	}
	// TorrServer has no fixed total prebuffer deadline. Slow but progressing
	// sources must remain available until the user plays now or cancels.
	ctx, cancel := context.WithCancel(s.ctx)
	job.cancel = cancel
	job.ctx = ctx
	s.preparation = job
	fileID := 0
	for _, f := range s.tor.Status().FileStats {
		if f.Path == v.Files[body.Index].Path {
			fileID = f.Id
			break
		}
	}
	if fileID == 0 {
		cancel()
		e.releaseLocked()
		http.NotFound(w, r)
		return
	}
	s.readers.Add(1)
	go func() {
		defer cancel()
		progress := func(done, total int64) {
			job.mu.Lock()
			job.buffered = max(job.buffered, done)
			job.target = total
			job.mu.Unlock()
		}
		var err error
		if body.Position > 0 {
			var point seekindex.Point
			point, err = resumePoint(ctx, s, body.Index, body.Position)
			if err == nil {
				// Keep a small overlap for interleaved audio and demuxer seeks to
				// immediately preceding packets around the indexed video keyframe.
				point.Offset = max(int64(0), point.Offset-(1<<20))
				job.mu.Lock()
				job.bufferStart = point.Offset
				job.bufferMethod = point.Format
				job.stage = "buffering"
				job.mu.Unlock()
				err = preloadFrom(ctx, s, body.Index, point.Offset, target, progress)
			} else if ctx.Err() == nil {
				// Missing or malformed indexes retain the proven upstream path.
				// Never guess byte offsets from a variable-bitrate file's duration.
				job.mu.Lock()
				job.stage = "buffering"
				job.mu.Unlock()
				err = measuredPreload(ctx, s.tor, fileID, target, progress)
			}
		} else {
			err = measuredPreload(ctx, s.tor, fileID, target, progress)
		}
		job.finish(err)
		job.mu.Lock()
		failed := job.phase != "ready"
		job.mu.Unlock()
		if err != nil && failed {
			log.Printf("playback prebuffer ended: %v", err)
		}
		s.readers.Done()
		if failed {
			e.mu.Lock()
			defer e.mu.Unlock()
			if e.session == s {
				s.tor.Close()
			}
		}
	}()
	jsonResponse(w, http.StatusAccepted, job.status(s))
}

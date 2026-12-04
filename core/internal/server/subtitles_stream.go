package server

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

// A marker at the start of a line closes the previous (possibly multi-line)
// caption. SSE frames, network chunks and newlines alone never close a cue.
var streamCueMarker = regexp.MustCompile(`^[\t ]*\[cue_([0-9]+)\]$`)

type streamMarker struct{ start, body int }
type cueStream struct {
	cues            []translationCue
	buffer          bytes.Buffer
	scan, lineStart int
	markers         []streamMarker
	complete        []translationCue
	emit            func(translationCue) error
}

func (p *cueStream) feed(delta string) error {
	if p.buffer.Len()+len(delta) > 128<<10 {
		return &translationError{502, "mapping", 0}
	}
	p.buffer.WriteString(delta)
	b := p.buffer.Bytes()
	// Inspect each new byte once. Only a short line-start marker candidate is
	// matched; repeated SSE tokens never rescan/copy the completed response.
	for p.scan < len(b) {
		at := p.scan
		p.scan++
		if b[at] == '\n' {
			p.lineStart = at + 1
			continue
		}
		if b[at] != ']' || at+1-p.lineStart > 128 {
			continue
		}
		marker := streamCueMarker.FindSubmatch(b[p.lineStart : at+1])
		if marker == nil {
			continue
		}
		number, _ := strconv.Atoi(string(marker[1]))
		if len(p.markers) >= len(p.cues) || number != len(p.markers)+1 {
			return &translationError{502, "mapping", 0}
		}
		if len(p.markers) == 0 && strings.TrimSpace(string(b[:p.lineStart])) != "" {
			return &translationError{502, "mapping", 0}
		}
		if len(p.markers) > 0 {
			if err := p.closeCue(p.lineStart); err != nil {
				return err
			}
		}
		p.markers = append(p.markers, streamMarker{p.lineStart, at + 1})
	}
	return nil
}
func (p *cueStream) closeCue(end int) error {
	i := len(p.complete)
	if i >= len(p.markers) {
		return &translationError{502, "mapping", 0}
	}
	text := strings.TrimSpace(string(p.buffer.Bytes()[p.markers[i].body:end]))
	if text == "" {
		return &translationError{502, "mapping", 0}
	}
	cue := translationCue{ID: p.cues[i].ID, Text: text}
	if p.emit != nil {
		if err := p.emit(cue); err != nil {
			return err
		}
	}
	p.complete = append(p.complete, cue)
	return nil
}
func (p *cueStream) finish() error {
	if len(p.markers) != len(p.cues) || len(p.cues) == 0 {
		return &translationError{502, "mapping", 0}
	}
	if len(p.complete) == len(p.cues) {
		return nil
	}
	return p.closeCue(p.buffer.Len())
}

func (s *Server) streamTranslation(w http.ResponseWriter, r *http.Request, ctx context.Context, dir string, q translationRequest) {
	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	write := func(value any) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if err := json.NewEncoder(w).Encode(value); err != nil {
			return err
		}
		if f, ok := w.(http.Flusher); ok {
			f.Flush()
		}
		return nil
	}
	if write(map[string]any{"type": "start"}) != nil {
		return
	}
	result, err := s.translation.translateUpdates(ctx, dir, q, func(c translationCue) error { return write(map[string]any{"type": "cue", "cue": c}) })
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		status, code, wait, message := translationFailure(err)
		_ = write(map[string]any{"type": "error", "status": status, "code": code, "retryAfter": wait, "error": message})
		return
	}
	_ = write(map[string]any{"type": "done", "cached": result.Cached, "persistent": result.Persistent})
}

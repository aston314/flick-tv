package server

import (
	"encoding/hex"
	"errors"
	"strings"
)

// Sequence and writer are optional for backward-compatible clients. The
// browser persists a stable writer identity and strictly increasing sequence.
// A deletion fences all earlier writes from that same writer; non-target
// queued progress has already been durably re-sequenced by the client.
const maxHistorySequence uint64 = 1<<53 - 1
const maxHistoryWriters = 64

type historyFence struct {
	HistoryWriter string `json:"historyWriter,omitempty"`
	HistoryCutoff uint64 `json:"historyCutoff,omitempty"`
}

func validHistoryWrite(writer string, sequence uint64) bool {
	if writer == "" {
		return sequence == 0
	}
	decoded, err := hex.DecodeString(writer)
	return err == nil && len(decoded) == 16 && writer == strings.ToLower(writer) && sequence > 0 && sequence <= maxHistorySequence
}

func (f historyFence) valid() bool {
	return validHistoryWrite(f.HistoryWriter, f.HistoryCutoff)
}

type historyFenceSnapshot struct {
	fence historyFence
	old   uint64
}

func (s *Server) applyHistoryFenceLocked(f historyFence) (historyFenceSnapshot, error) {
	snapshot := historyFenceSnapshot{fence: f}
	if f.HistoryWriter == "" {
		return snapshot, nil
	}
	if s.state.HistoryWriteFences == nil {
		s.state.HistoryWriteFences = map[string]uint64{}
	}
	snapshot.old = s.state.HistoryWriteFences[f.HistoryWriter]
	if snapshot.old == 0 && len(s.state.HistoryWriteFences) >= maxHistoryWriters {
		// Never silently evict an older fence: its journal might be replayed.
		return snapshot, errors.New("too many history writers")
	}
	if f.HistoryCutoff > snapshot.old {
		s.state.HistoryWriteFences[f.HistoryWriter] = f.HistoryCutoff
	}
	return snapshot, nil
}

func (s *Server) rollbackHistoryFenceLocked(snapshot historyFenceSnapshot) {
	f := snapshot.fence
	if f.HistoryWriter == "" || f.HistoryCutoff <= snapshot.old || s.state.HistoryWriteFences[f.HistoryWriter] != f.HistoryCutoff {
		return
	}
	if snapshot.old == 0 {
		delete(s.state.HistoryWriteFences, f.HistoryWriter)
	} else {
		s.state.HistoryWriteFences[f.HistoryWriter] = snapshot.old
	}
}

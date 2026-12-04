// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"

	"server/torr"
)

func TestPreparationStateDoesNotSynthesizeProgress(t *testing.T) {
	s := &session{tor: &torr.Torrent{}}
	p := &preparation{id: "late-display-sample", phase: "preparing", target: 32 << 20, buffered: 8 << 20}
	p.finish(nil)
	got := p.status(s)
	if got["phase"] != "ready" || got["progress"] != float64(25) || got["bufferedBytes"] != int64(8<<20) {
		t.Fatalf("completion must not fabricate bytes or 100 percent: %+v", got)
	}
	p.phase = "preparing"
	p.buffered = p.target
	got = p.status(s)
	if got["phase"] != "preparing" || got["progress"] != float64(100) {
		t.Fatalf("a full progress sample must not finish the task: %+v", got)
	}
	p.finish(context.Canceled)
	if got = p.status(s); got["phase"] != "cancelled" {
		t.Fatalf("cancellation must not auto-start playback: %+v", got)
	}
}

func TestInvalidResumeTimeRejectedBeforeActivatingTorrent(t *testing.T) {
	e := &engine{}
	for _, body := range []string{`{"requestId":"bad","position":-1}`, `{"requestId":"bad","position":1e100}`, `{"requestId":"bad","position":"600"}`} {
		w := httptest.NewRecorder()
		e.prepare(w, httptest.NewRequest("POST", "/v1/torrents/unused/prepare", strings.NewReader(body)))
		if w.Code != 400 || e.session != nil {
			t.Fatalf("accepted invalid time: %s %d", body, w.Code)
		}
	}
}

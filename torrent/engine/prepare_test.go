// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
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

// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"encoding/json"
	"log"

	"server/torr"
)

// One small completion record per head/tail preparation, including cancelled
// reads. Keep diagnostics out of the player UI and exclude source identifiers.
func measuredPreload(ctx context.Context, tor *torr.Torrent, index int, target int64, progress func(int64, int64)) error {
	return tor.PreloadContextWithTiming(ctx, index, target, progress, func(m torr.PreloadTiming) {
		data, _ := json.Marshal(preloadTimingFields(m))
		log.Printf("playback prebuffer timing: %s", data)
	})
}

func preloadTimingFields(m torr.PreloadTiming) map[string]any {
	return map[string]any{
		"headTargetBytes": m.HeadTargetBytes, "tailTargetBytes": m.TailTargetBytes,
		"headReadBytes": m.HeadReadBytes, "tailReadBytes": m.TailReadBytes,
		"headComplete": m.HeadComplete, "tailComplete": m.TailComplete,
		"headMs": m.HeadFinished.Milliseconds(), "tailMs": m.TailFinished.Milliseconds(),
		"tailOnlyWaitMs": m.TailOnlyWait.Milliseconds(), "totalMs": m.Total.Milliseconds(),
		"result": m.Result,
	}
}

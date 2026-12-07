// Package parentwatch makes supervised sidecars stop after their desktop host exits.
package parentwatch

import (
	"context"
	"time"
)

func Watch(ctx context.Context, pid int, cancel context.CancelFunc) {
	if pid <= 0 {
		return
	}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if !alive(pid) {
				cancel()
				return
			}
		}
	}
}

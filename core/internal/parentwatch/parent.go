// Package parentwatch makes supervised processes stop after their configured host exits.
package parentwatch

import (
	"context"
	"time"
)

func Watch(ctx context.Context, pid int, cancel context.CancelFunc) {
	if pid <= 0 {
		return
	}
	if !alive(pid) {
		cancel()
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

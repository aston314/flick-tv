package parentwatch

import (
	"context"
	"os"
	"testing"
	"time"
)

func TestWatchDeadHostCancelsImmediately(t *testing.T) {
	// Max signed PID is not assignable on supported Unix hosts or Windows
	// (where process IDs are multiples of four).
	pid := int(2147483647)
	if alive(pid) {
		t.Skip("unusually assigned PID")
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() {
		Watch(ctx, pid, cancel)
		close(done)
	}()
	select {
	case <-done:
		if ctx.Err() == nil {
			t.Fatal("dead configured host did not cancel child")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("dead-host watch failed to terminate")
	}
}

func TestWatchLivingHostStopsWhenContextCanceled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	called := make(chan struct{}, 1)
	done := make(chan struct{})
	go func() {
		Watch(ctx, os.Getpid(), func() { called <- struct{}{} })
		close(done)
	}()
	select {
	case <-called:
		t.Fatal("living host was incorrectly treated as dead")
	case <-time.After(30 * time.Millisecond):
	}
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("watch did not stop after explicit cancellation")
	}
}

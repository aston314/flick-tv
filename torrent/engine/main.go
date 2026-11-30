// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"runtime/debug"
	"syscall"
	"time"

	"server/settings"
	"server/torr"
)

const upstreamRevision = "cfefc6c99699471d96d781fe3a3e30f300fc56a5"

func main() {
	port := flag.Int("port", 0, "loopback HTTP port")
	instance := flag.String("instance-id", "local", "host instance")
	stateDir := flag.String("state-dir", "", "metadata directory (no media)")
	cacheMiB := flag.Int64("playback-cache-mib", 64, "RAM cache target, 32-128 MiB")
	parent := flag.Int("parent-pid", 0, "host PID; exit if reparented")
	flag.Parse()
	if *stateDir == "" || *cacheMiB < 32 || *cacheMiB > 128 {
		log.Fatal("state-dir required; playback-cache-mib must be 32..128")
	}
	if err := os.MkdirAll(*stateDir, 0700); err != nil {
		log.Fatal(err)
	}
	// This is a GC target, not an RSS hard limit. Only one media torrent is
	// activated at a time, and media bytes never go to a disk storage backend.
	debug.SetMemoryLimit((*cacheMiB + 96) << 20)
	settings.Embedded = true
	settings.Path = *stateDir
	settings.Args = &settings.ExecArgs{Path: *stateDir}
	if err := settings.InitSets(false, false); err != nil {
		log.Fatal(err)
	}
	defer settings.CloseDB()
	settings.SetBTSets(&settings.BTSets{
		CacheSize: *cacheMiB << 20, ReaderReadAHead: 75, PreloadCache: 50,
		UseDisk: false, RemoveCacheOnDrop: true, TorrentDisconnectTimeout: 30,
		ConnectionsLimit: 25, RetrackersMode: 1, DefaultTrackers: settings.DefaultTrackersText,
		DisableUPNP: true, EnableLPD: false, EnableBonjour: false,
		EnableDLNA: false, ResponsiveMode: false, StoreSettingsInJson: true,
	})
	bt := torr.NewBTS()
	if err := bt.Connect(); err != nil {
		log.Fatal(err)
	}
	e, err := openEngine(*stateDir, bt)
	if err != nil {
		log.Fatal(err)
	}
	defer bt.Disconnect()
	defer e.releaseAll()
	listener, err := net.Listen("tcp4", fmt.Sprintf("127.0.0.1:%d", *port))
	if err != nil {
		log.Fatal(err)
	}
	srv := &http.Server{Handler: e, ReadHeaderTimeout: 10 * time.Second, MaxHeaderBytes: 32 << 10}
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if *parent > 0 {
		go func() {
			ticker := time.NewTicker(time.Second)
			defer ticker.Stop()
			for {
				select {
				case <-ctx.Done():
					return
				case <-ticker.C:
					if os.Getppid() != *parent {
						cancel()
						return
					}
				}
			}
		}()
	}
	go func() {
		if err := srv.Serve(listener); err != nil && err != http.ErrServerClosed {
			log.Print(err)
			cancel()
		}
	}()
	fmt.Printf("FLICK_TV_TRANSFERD_READY %d %s\n", listener.Addr().(*net.TCPAddr).Port, *instance)
	<-ctx.Done()
	// Cancel waiting reads before shutting down HTTP or dropping torrent state.
	e.releaseAll()
	_ = srv.Close()
}

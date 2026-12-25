// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"math/rand"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/anacrolix/torrent"
	"github.com/anacrolix/torrent/bencode"
	"github.com/anacrolix/torrent/metainfo"
	"github.com/anacrolix/torrent/storage"
	"server/settings"
	"server/torr"
)

// Read the actual TorrServer cache over two real BitTorrent TCP connections.
// Synthetic bytes avoid dependence on public swarms or third-party media.
// Delay one peer's first response without serializing the other peer's queue.
func TestPreloadHeadTailTiming(t *testing.T) {
	// TorrServer's settings DB is a process singleton and cannot be opened
	// again after CloseDB. Isolate this fixture from other engine tests and
	// from repeated -count runs without changing production DB lifecycle.
	if os.Getenv("FLICK_PRELOAD_TIMING_CHILD") != "1" {
		ctx, cancel := context.WithTimeout(context.Background(), 45*time.Second)
		defer cancel()
		command := exec.CommandContext(ctx, os.Args[0], "-test.run=^TestPreloadHeadTailTiming$", "-test.v")
		command.Env = append(os.Environ(), "FLICK_PRELOAD_TIMING_CHILD=1")
		output, err := command.CombinedOutput()
		t.Logf("%s", output)
		if err != nil {
			t.Fatalf("isolated preload timing fixture: %v", err)
		}
		return
	}
	dir := t.TempDir()
	settings.Embedded, settings.Path = true, dir
	settings.Args = &settings.ExecArgs{Path: dir}
	if err := settings.InitSets(false, false); err != nil {
		t.Fatal(err)
	}
	defer settings.CloseDB()
	settings.SetBTSets(&settings.BTSets{CacheSize: 64 << 20, ReaderReadAHead: 75, PreloadCache: 50,
		TorrentDisconnectTimeout: 30, ConnectionsLimit: 8, DisableDHT: true, DisableUPNP: true,
		DisableUTP: true, RetrackersMode: 2, ResponsiveMode: false})
	bt := torr.NewBTS()
	if err := bt.Connect(); err != nil {
		t.Fatal(err)
	}
	defer bt.Disconnect()
	data := make([]byte, 64<<20)
	_, _ = rand.New(rand.NewSource(17)).Read(data)
	for _, tc := range []struct {
		name                 string
		headDelay, tailDelay time.Duration
		size                 int
		cancelAtHead         bool
	}{
		{name: "uniform", size: len(data)},
		{name: "tail_delayed", tailDelay: 2 * time.Second, size: len(data)},
		{name: "head_delayed", headDelay: 2 * time.Second, size: len(data)},
		{name: "cancel_while_tail_pending", tailDelay: 2 * time.Second, size: len(data), cancelAtHead: true},
		{name: "short_file_overlap", size: 12 << 20},
	} {
		t.Run(tc.name, func(t *testing.T) {
			file := filepath.Join(t.TempDir(), "preload-fixture.bin")
			if err := os.WriteFile(file, data[:tc.size], 0600); err != nil {
				t.Fatal(err)
			}
			info := metainfo.Info{PieceLength: 1 << 20}
			if err := info.BuildFromFilePath(file); err != nil {
				t.Fatal(err)
			}
			ib, err := bencode.Marshal(info)
			if err != nil {
				t.Fatal(err)
			}
			mi := &metainfo.MetaInfo{InfoBytes: ib}
			tr, err := torr.NewTorrent(&torrent.TorrentSpec{InfoHash: mi.HashInfoBytes(), InfoBytes: ib}, bt)
			if err != nil || !tr.GotInfo() {
				t.Fatalf("torrent metadata: %v", err)
			}
			defer tr.Close()
			head := newPreloadTimingSeed(t, mi, data[:tc.size], false, tc.headDelay)
			tail := newPreloadTimingSeed(t, mi, data[:tc.size], true, tc.tailDelay)
			ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
			defer cancel()
			started, peersAdded := make(chan struct{}), make(chan struct{})
			go func() {
				defer close(peersAdded)
				<-started
				tr.Torrent.AddClientPeer(head)
				// The pinned client's reserve is keyed by BEP40 priority. Two
				// loopback peers can replace each other before any read starts;
				// connect the first before announcing the second fixture peer.
				ticker := time.NewTicker(5 * time.Millisecond)
				defer ticker.Stop()
				for tr.Torrent.Stats().ActivePeers == 0 {
					select {
					case <-ctx.Done():
						return
					case <-ticker.C:
					}
				}
				tr.Torrent.AddClientPeer(tail)
			}()
			var measured torr.PreloadTiming
			reports := 0
			var startOnce sync.Once
			progress := func(done, _ int64) {
				if done == 0 {
					startOnce.Do(func() { close(started) })
				}
				if tc.cancelAtHead && done >= 24<<20 {
					cancel()
				}
			}
			err = tr.PreloadContextWithTiming(ctx, 1, 32<<20, progress, func(m torr.PreloadTiming) { measured = m; reports++ })
			cancel()
			<-peersAdded
			if reports != 1 {
				t.Fatalf("expected one joined timing record, got %d", reports)
			}
			if tc.cancelAtHead {
				if !errors.Is(err, context.Canceled) || measured.Result != "cancelled" || !measured.HeadComplete || measured.TailComplete {
					t.Fatalf("cancellation was recorded as completion: err=%v timing=%+v", err, measured)
				}
			} else {
				if err != nil || measured.Result != "ready" || !measured.HeadComplete || !measured.TailComplete {
					t.Fatalf("preload failed: err=%v timing=%+v", err, measured)
				}
				if measured.HeadReadBytes+measured.TailReadBytes != min(int64(tc.size), int64(32<<20)) {
					t.Fatalf("changed preload budget: %+v", measured)
				}
			}
			if tc.name == "tail_delayed" && measured.TailOnlyWait < time.Second {
				t.Fatalf("did not observe the completed head waiting for tail: %+v", measured)
			}
			if tc.name == "head_delayed" && (measured.HeadFinished <= measured.TailFinished || measured.TailOnlyWait != 0) {
				t.Fatalf("head delay misclassified as tail wait: %+v", measured)
			}
			if tc.size < 32<<20 && (measured.HeadTargetBytes != int64(tc.size) || measured.TailTargetBytes != 0 || measured.TailOnlyWait != 0) {
				t.Fatalf("overlap was counted twice: %+v", measured)
			}
			encoded, _ := json.Marshal(preloadTimingFields(measured))
			t.Logf("preload timing %s: %s", tc.name, encoded)
		})
	}
}

func newPreloadTimingSeed(t *testing.T, mi *metainfo.MetaInfo, data []byte, tail bool, delay time.Duration) *torrent.Client {
	t.Helper()
	cfg := torrent.NewDefaultClientConfig()
	cfg.DataDir = t.TempDir()
	cfg.DefaultStorage = &timingSeedStorage{data: data, tail: tail, delay: delay}
	cfg.NoDHT, cfg.NoDefaultPortForwarding, cfg.DisableIPv6 = true, true, true
	cfg.DisableTrackers, cfg.DisablePEX, cfg.DisableUTP = true, true, true
	cfg.Seed, cfg.ListenPort = true, 0
	seed, err := torrent.NewClient(cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { seed.Close() })
	if _, err := seed.AddTorrent(mi); err != nil {
		t.Fatal(err)
	}
	return seed
}

type timingSeedStorage struct {
	data  []byte
	tail  bool
	delay time.Duration
	once  sync.Once
}

func (s *timingSeedStorage) OpenTorrent(*metainfo.Info, metainfo.Hash) (storage.TorrentImpl, error) {
	return s, nil
}
func (s *timingSeedStorage) Close() error                             { return nil }
func (s *timingSeedStorage) Piece(p metainfo.Piece) storage.PieceImpl { return &timingSeedPiece{s, p} }

type timingSeedPiece struct {
	s *timingSeedStorage
	p metainfo.Piece
}

func (p *timingSeedPiece) ReadAt(b []byte, off int64) (int, error) {
	p.s.once.Do(func() { time.Sleep(p.s.delay) })
	start := p.p.Offset() + off
	n := copy(b, p.s.data[start:min(int64(len(p.s.data)), start+int64(len(b)))])
	if n < len(b) {
		return n, io.EOF
	}
	return n, nil
}
func (p *timingSeedPiece) WriteAt([]byte, int64) (int, error) {
	return 0, errors.New("read-only generated seed")
}
func (p *timingSeedPiece) MarkComplete() error    { return nil }
func (p *timingSeedPiece) MarkNotComplete() error { return nil }
func (p *timingSeedPiece) Completion() storage.Completion {
	return storage.Completion{Ok: true, Complete: p.s.tail == (p.p.Offset() >= int64(len(p.s.data))-(8<<20))}
}

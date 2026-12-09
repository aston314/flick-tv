// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/anacrolix/torrent"
	"server/settings"
	"server/torr"
	tsstate "server/torr/state"
	linkutil "server/web/api/utils"
)

type mediaFile struct {
	Index  int    `json:"index"`
	Title  string `json:"title"`
	Path   string `json:"relative_path"`
	Length int64  `json:"length"`
}

// Library metadata is persistent; engine sessions and media cache never are.
// Indices always follow metainfo order, matching the old Flick/librqbit IDs.
type entry struct {
	Hash     string               `json:"infohash"`
	Name     string               `json:"name"`
	Files    []mediaFile          `json:"files"`
	Selected []int                `json:"selected"`
	Spec     *torrent.TorrentSpec `json:"spec"`
}

type session struct {
	generation  string
	tor         *torr.Torrent
	ctx         context.Context
	cancel      context.CancelFunc
	readers     sync.WaitGroup
	preparation *preparation
}

type engine struct {
	mu       sync.Mutex // serializes metadata/session transitions, never held for reads
	bt       *torr.BTServer
	path     string
	library  map[string]*entry
	resolved map[string]*entry
	active   string
	session  *session
}

func openEngine(dir string, bt *torr.BTServer) (*engine, error) {
	e := &engine{bt: bt, path: filepath.Join(dir, "library.json"), library: map[string]*entry{}, resolved: map[string]*entry{}}
	b, err := os.ReadFile(e.path)
	if err == nil {
		err = json.Unmarshal(b, &e.library)
	}
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("read torrent library: %w", err)
	}
	return e, nil
}

func (e *engine) save() error {
	b, err := json.Marshal(e.library)
	if err != nil {
		return err
	}
	if err = os.WriteFile(e.path+".tmp", b, 0600); err != nil {
		return err
	}
	return os.Rename(e.path+".tmp", e.path)
}

func (e *engine) releaseLocked() {
	if s := e.session; s != nil {
		s.cancel()
		s.readers.Wait() // no cache eviction/drop under a live ServeContent reader
		s.tor.Close()
	}
	e.session = nil
	e.active = ""
}
func (e *engine) releaseAll() { e.mu.Lock(); defer e.mu.Unlock(); e.releaseLocked() }

func jsonResponse(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
func apiError(w http.ResponseWriter, err error) {
	jsonResponse(w, 502, map[string]string{"error": err.Error()})
}

func (e *engine) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != "GET" && r.Method != "HEAD" {
		// Control endpoints are private to the app. A remote web page may read a
		// media URL, but cannot mutate playback with a cross-origin form/fetch.
		if r.Header.Get("Origin") != "" {
			http.Error(w, "origin not allowed", 403)
			return
		}
	}
	if r.URL.Path == "/health" {
		jsonResponse(w, 200, map[string]any{"ready": true, "upstream": "TorrServer/MatriX.152", "revision": upstreamRevision, "cacheMode": "ram", "cacheTargetBytes": settings.BTsets.CacheSize})
		return
	}
	if r.URL.Path == "/cache/ranges" || r.URL.Path == "/cache/read" {
		e.passive(w, r)
		return
	}
	if strings.HasSuffix(r.URL.Path, "/media") && strings.HasPrefix(r.URL.Path, "/v1/torrents/") {
		e.media(w, r)
		return
	}
	if strings.HasSuffix(r.URL.Path, "/prepare") && strings.HasPrefix(r.URL.Path, "/v1/torrents/") {
		e.prepare(w, r)
		return
	}
	if strings.HasSuffix(r.URL.Path, "/stats") && strings.HasPrefix(r.URL.Path, "/v1/torrents/") {
		e.playbackStats(w, r)
		return
	}
	e.mu.Lock()
	defer e.mu.Unlock()
	switch {
	case r.URL.Path == "/v1/library" && r.Method == "GET":
		jsonResponse(w, 200, map[string]any{"items": e.libraryItems()})
	case r.URL.Path == "/v1/torrents" && r.Method == "GET":
		items := []any{}
		for _, v := range e.library {
			items = append(items, e.snapshot(v))
		}
		jsonResponse(w, 200, items)
	case (r.URL.Path == "/v1/torrents/resolve" || r.URL.Path == "/v1/torrents") && r.Method == "POST":
		var body struct {
			Input string `json:"input"`
			Files []int  `json:"files"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body); err != nil {
			http.Error(w, "invalid torrent request", 400)
			return
		}
		v, err := e.resolve(r.Context(), strings.TrimSpace(body.Input))
		if err != nil {
			apiError(w, err)
			return
		}
		if r.URL.Path == "/v1/torrents/resolve" {
			jsonResponse(w, 200, map[string]any{"infohash": v.Hash, "name": v.Name, "files": v.Files})
			return
		}
		if len(body.Files) == 0 {
			http.Error(w, "Select at least one video file", 400)
			return
		}
		for _, i := range body.Files {
			if i < 0 || i >= len(v.Files) || !isVideo(v.Files[i].Path) {
				http.Error(w, "Only video files may be selected", 400)
				return
			}
		}
		// Persist the selection, but fetching starts only with a playback reader.
		copy := *v
		copy.Selected = append([]int(nil), body.Files...)
		e.library[v.Hash] = &copy
		if err = e.save(); err != nil {
			apiError(w, err)
			return
		}
		if e.active != "" && e.active != v.Hash {
			e.releaseLocked()
		}
		jsonResponse(w, 200, e.snapshot(&copy))
	case r.URL.Path == "/v1/torrents/release-all" && r.Method == "POST":
		e.releaseLocked()
		jsonResponse(w, 200, map[string]bool{"released": true})
	case r.URL.Path == "/v1/torrents/remove" && r.Method == http.MethodPost:
		var body struct {
			IDs []string `json:"ids"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body); err != nil || len(body.IDs) == 0 || len(body.IDs) > 5000 {
			http.Error(w, "invalid torrent removal", http.StatusBadRequest)
			return
		}
		ids := make(map[string]struct{}, len(body.IDs))
		for _, id := range body.IDs {
			if len(id) != 40 || strings.Trim(id, "0123456789abcdefABCDEF") != "" {
				http.Error(w, "invalid torrent id", http.StatusBadRequest)
				return
			}
			if e.library[id] == nil {
				http.Error(w, "torrent not found", http.StatusNotFound)
				return
			}
			ids[id] = struct{}{}
		}
		previous := make(map[string]*entry, len(ids))
		for id := range ids {
			previous[id] = e.library[id]
			delete(e.library, id)
		}
		if err := e.save(); err != nil {
			for id, v := range previous {
				e.library[id] = v
			}
			apiError(w, err)
			return
		}
		if _, removeActive := ids[e.active]; removeActive {
			e.releaseLocked()
		}
		jsonResponse(w, http.StatusOK, map[string]any{"removed": len(ids)})
	case strings.HasPrefix(r.URL.Path, "/v1/torrents/") && strings.HasSuffix(r.URL.Path, "/release") && r.Method == "POST":
		id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/v1/torrents/"), "/release")
		if e.active == id {
			e.releaseLocked()
		}
		jsonResponse(w, 200, map[string]bool{"released": true})
	default:
		http.NotFound(w, r)
	}
}

func (e *engine) resolve(ctx context.Context, input string) (*entry, error) {
	if v := e.resolved[input]; v != nil {
		return v, nil
	}
	if input == "" || (!strings.HasPrefix(input, "magnet:?") && !strings.HasPrefix(input, "https://")) {
		return nil, errors.New("Use a magnet link or HTTPS torrent URL")
	}
	spec, err := linkutil.ParseLink(input)
	if err != nil {
		return nil, err
	}
	hash := spec.InfoHash.HexString()
	if v := e.library[hash]; v != nil {
		return v, nil
	}
	// Metadata-only session: no readers, no DownloadAll and no persisted tasks.
	t, err := torr.NewTorrent(spec, e.bt)
	if err != nil {
		return nil, err
	}
	keep := e.active == hash
	if !keep {
		defer t.Close()
	}
	// Cancellation interrupts metadata resolution without leaving a zombie task.
	select {
	case <-t.Torrent.GotInfo():
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-time.After(60 * time.Second):
		return nil, errors.New("种子元数据获取超时，请检查资源活跃度后重试")
	}
	if !t.GotInfo() {
		return nil, errors.New("torrent metadata unavailable")
	}
	spec.InfoBytes = append([]byte(nil), t.Torrent.Metainfo().InfoBytes...)
	v := &entry{Hash: hash, Name: cleanRelease(t.Torrent.Name()), Spec: spec, Files: []mediaFile{}}
	for i, f := range t.Files() {
		v.Files = append(v.Files, mediaFile{Index: i, Title: displayTitle(f.Path()), Path: f.Path(), Length: f.Length()})
	}
	if len(e.resolved) >= 8 {
		clear(e.resolved)
	}
	e.resolved[input] = v
	return v, nil
}

func (e *engine) activate(v *entry) (*session, error) {
	if e.active == v.Hash && e.session != nil && e.session.tor.Status().Stat != tsstate.TorrentClosed {
		return e.session, nil
	}
	e.releaseLocked()
	t, err := torr.NewTorrent(v.Spec, e.bt)
	if err != nil {
		return nil, err
	}
	if !t.GotInfo() {
		t.Close()
		return nil, errors.New("torrent metadata unavailable")
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := &session{tor: t, ctx: ctx, cancel: cancel, generation: rand.Text()}
	e.active = v.Hash
	e.session = s
	return s, nil
}

func (e *engine) media(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" && r.Method != "HEAD" {
		http.Error(w, "GET required", 405)
		return
	}
	hash := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/v1/torrents/"), "/media")
	index, err := strconv.Atoi(r.URL.Query().Get("index"))
	if err != nil {
		http.Error(w, "invalid file index", 400)
		return
	}
	e.mu.Lock()
	v := e.library[hash]
	if v == nil || index < 0 || index >= len(v.Files) || !containsIndex(v.Selected, index) {
		e.mu.Unlock()
		http.NotFound(w, r)
		return
	}
	s, err := e.activate(v)
	if err != nil {
		e.mu.Unlock()
		apiError(w, err)
		return
	}
	if p := s.preparation; p != nil {
		p.mu.Lock()
		ready := p.phase == "ready"
		p.mu.Unlock()
		if !ready {
			e.mu.Unlock()
			http.Error(w, "playback preparation is not complete", http.StatusConflict)
			return
		}
	}
	fileID := 0
	for _, f := range s.tor.Status().FileStats {
		if f.Path == v.Files[index].Path {
			fileID = f.Id
			break
		}
	}
	if fileID == 0 {
		e.mu.Unlock()
		http.NotFound(w, r)
		return
	}
	s.readers.Add(1)
	e.mu.Unlock()
	defer s.readers.Done()
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	stop := context.AfterFunc(s.ctx, func() {
		cancel()
		// A client can stop reading without closing TCP. Unblock a pending
		// response write as well as a pending torrent read before Drop.
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now())
	})
	defer stop()
	w.Header().Set("Access-Control-Allow-Origin", "*")
	// Use the upstream context-aware, seekable reader and HTTP Range handling.
	// No HTTP relay, media copy, custom piece cache or complete-file download.
	_ = s.tor.Stream(fileID, r.WithContext(ctx), w)
}

func containsIndex(a []int, i int) bool {
	for _, n := range a {
		if n == i {
			return true
		}
	}
	return false
}
func (e *engine) snapshot(v *entry) map[string]any {
	state := "paused"
	var filled, verified, rate int64
	peers := 0
	readers := 0
	if e.active == v.Hash && e.session != nil && e.session.tor.Status().Stat != tsstate.TorrentClosed {
		s := e.session.tor.Status()
		verified = s.LoadedSize
		rate = int64(s.DownloadSpeed)
		peers = s.ActivePeers
		state = "downloading"
		if cache := e.session.tor.GetCache(); cache != nil {
			filled = cache.GetState().Filled
			readers = cache.Readers()
		}
	}
	total := int64(0)
	files := []any{}
	for _, f := range v.Files {
		selected := containsIndex(v.Selected, f.Index)
		if selected {
			total += f.Length
		}
		files = append(files, map[string]any{"index": f.Index, "path": f.Path, "length": f.Length, "selected": selected})
	}
	return map[string]any{"infohash": v.Hash, "name": v.Name, "state": state, "verified_bytes": verified, "total_bytes": total, "peers": peers, "download_bytes_per_second": rate, "files": files, "cache_bytes": filled, "cache_limit_bytes": settings.BTsets.CacheSize, "cache_mode": "ram", "readers": readers}
}

func (e *engine) libraryItems() []map[string]any {
	items := []map[string]any{}
	for _, v := range e.library {
		for _, f := range v.Files {
			if !containsIndex(v.Selected, f.Index) {
				continue
			}
			item := map[string]any{"id": fmt.Sprintf("%s:%d", v.Hash, f.Index), "title": f.Title, "torrentId": v.Hash, "index": f.Index, "query": f.Title, "position": 0, "duration": 0, "progress": 0, "meta": fmt.Sprintf("大小 %.1f MB", float64(f.Length)/1e6)}
			item["filename"], item["sizeBytes"] = filepath.Base(f.Path), f.Length
			addEpisode(item, f.Path)
			items = append(items, item)
		}
	}
	sort.Slice(items, func(i, j int) bool { return fmt.Sprint(items[i]["title"]) < fmt.Sprint(items[j]["title"]) })
	return items
}

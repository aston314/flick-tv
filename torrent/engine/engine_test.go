// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/rand"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/anacrolix/torrent"
	"github.com/anacrolix/torrent/bencode"
	"github.com/anacrolix/torrent/metainfo"
	"github.com/anacrolix/torrent/storage"
	"golang.org/x/time/rate"
	"server/settings"
	"server/torr"
)

func TestTitlesAndMetainfoIdentity(t *testing.T) {
	for p, want := range map[string]string{
		"The.Odyssey.2026.IMAX.1080p.RIFEAI.H265.mkv": "The Odyssey (2026)",
		"The Odyssey (2026) IMAX 1080p H265.mkv":      "The Odyssey (2026)",
		"tv/The.Expanse.S01E02.1080p.mkv":             "The Expanse · S01E02",
		"tv/Dark/Season 2/03 - Lost.mkv":              "Dark · S02E03",
		"tv/Show - 3x07 - Name.mkv":                   "Show · S03E07",
	} {
		if got := displayTitle(p); got != want {
			t.Errorf("%s: %q, want %q", p, got, want)
		}
	}
}

func TestRemoveTorrentTasksDeletesSelectionAndPersists(t *testing.T) {
	dir := t.TempDir()
	hashA := strings.Repeat("a", 40)
	hashB := strings.Repeat("b", 40)
	e := &engine{
		path: dir + "/library.json",
		library: map[string]*entry{
			hashA: {Hash: hashA, Name: "A", Selected: []int{0}},
			hashB: {Hash: hashB, Name: "B", Selected: []int{1}},
		},
	}
	e.active = hashA
	request := httptest.NewRequest(http.MethodPost, "/v1/torrents/remove", strings.NewReader(`{"ids":["`+hashA+`","`+hashB+`"]}`))
	response := httptest.NewRecorder()
	e.ServeHTTP(response, request)
	if response.Code != http.StatusOK || len(e.library) != 0 || e.active != "" {
		t.Fatalf("removal response=%d library=%d active=%q body=%s", response.Code, len(e.library), e.active, response.Body.String())
	}
	data, err := os.ReadFile(e.path)
	if err != nil {
		t.Fatal(err)
	}
	if strings.TrimSpace(string(data)) != "{}" {
		t.Fatalf("removed tasks were not persisted: %s", data)
	}
}

func TestRemoveTorrentTasksRejectsUnknownIDWithoutPartialRemoval(t *testing.T) {
	hash := strings.Repeat("c", 40)
	e := &engine{library: map[string]*entry{hash: {Hash: hash, Name: "C"}}}
	request := httptest.NewRequest(http.MethodPost, "/v1/torrents/remove", strings.NewReader(`{"ids":["`+hash+`","`+strings.Repeat("d", 40)+`"]}`))
	response := httptest.NewRecorder()
	e.ServeHTTP(response, request)
	if response.Code != http.StatusNotFound || len(e.library) != 1 {
		t.Fatalf("unknown ID partially removed tasks: status=%d library=%d body=%s", response.Code, len(e.library), response.Body.String())
	}
}

// Actual local BitTorrent transfer, not an HTTP mock: a file 3x the cache
// target exercises verification, Range, eviction, refetch and stop/restart.
func TestSeededPlaybackEvictionAndRestart(t *testing.T) {
	dir := t.TempDir()
	seedDir := t.TempDir()
	file := filepath.Join(seedDir, "Playback.2026.1080p.mkv")
	f, err := os.Create(file)
	if err != nil {
		t.Fatal(err)
	}
	random := rand.New(rand.NewSource(5))
	block := make([]byte, 1<<20)
	for i := 0; i < 192; i++ {
		_, _ = random.Read(block)
		if _, err = f.Write(block); err != nil {
			t.Fatal(err)
		}
	}
	_ = f.Close()
	writeSeekFixture(t, file)
	info := metainfo.Info{PieceLength: 1 << 20}
	if err = info.BuildFromFilePath(file); err != nil {
		t.Fatal(err)
	}
	ib, err := bencode.Marshal(info)
	if err != nil {
		t.Fatal(err)
	}
	mi := &metainfo.MetaInfo{InfoBytes: ib}
	seedCfg := torrent.NewDefaultClientConfig()
	seedCfg.DataDir = seedDir
	seedFile, err := os.Open(file)
	if err != nil {
		t.Fatal(err)
	}
	defer seedFile.Close()
	seedCfg.DefaultStorage = &seedStorage{file: seedFile}
	seedCfg.NoDHT = true
	seedCfg.NoDefaultPortForwarding = true
	seedCfg.DisableIPv6 = true
	seedCfg.ListenPort = 0
	seedCfg.Seed = true
	uploadLimiter := rate.NewLimiter(rate.Inf, 16<<10)
	seedCfg.UploadRateLimiter = uploadLimiter
	seed, err := torrent.NewClient(seedCfg)
	if err != nil {
		t.Fatal(err)
	}
	defer seed.Close()
	st, err := seed.AddTorrent(mi)
	if err != nil {
		t.Fatal(err)
	}
	st.VerifyData()
	deadline := time.Now().Add(30 * time.Second)
	for st.BytesCompleted() < info.TotalLength() {
		if time.Now().After(deadline) {
			t.Fatal("seed verification timeout")
		}
		time.Sleep(20 * time.Millisecond)
	}
	settings.Embedded = true
	settings.Path = dir
	settings.Args = &settings.ExecArgs{Path: dir}
	if err = settings.InitSets(false, false); err != nil {
		t.Fatal(err)
	}
	defer settings.CloseDB()
	settings.SetBTSets(&settings.BTSets{CacheSize: 64 << 20, ReaderReadAHead: 75, TorrentDisconnectTimeout: 300, ConnectionsLimit: 8, DisableDHT: true, DisableUPNP: true, DisableUTP: true, RetrackersMode: 2, ResponsiveMode: false})
	bt := torr.NewBTS()
	if err = bt.Connect(); err != nil {
		t.Fatal(err)
	}
	defer bt.Disconnect()
	e, err := openEngine(dir, bt)
	if err != nil {
		t.Fatal(err)
	}
	defer e.releaseAll()
	// Supply a deterministic local peer for metadata discovery; resolution still
	// goes through the real magnet parsing and metadata-exchange path.
	tr, err := torr.NewTorrent(&torrent.TorrentSpec{InfoHash: mi.HashInfoBytes()}, bt)
	if err != nil {
		t.Fatal(err)
	}
	tr.Torrent.AddClientPeer(seed)
	input := "magnet:?xt=urn:btih:" + mi.HashInfoBytes().HexString()
	v, err := e.resolve(context.Background(), input)
	if err != nil {
		t.Fatal(err)
	}
	if len(v.Files) != 1 || v.Files[0].Index != 0 || v.Files[0].Length != 192<<20 {
		t.Fatalf("bad metadata: %+v", v)
	}
	if len(bt.ListTorrents()) != 0 {
		t.Fatal("resolve left a live torrent")
	}
	v.Selected = []int{0}
	e.library[v.Hash] = v
	if err = e.save(); err != nil {
		t.Fatal(err)
	}
	s, err := e.activate(v)
	if err != nil {
		t.Fatal(err)
	}
	s.tor.Torrent.AddClientPeer(seed)
	h := httptest.NewServer(e)
	defer h.Close()
	client := &http.Client{Timeout: 40 * time.Second}
	source := h.URL + "/v1/torrents/" + v.Hash + "/media?index=0"
	readRange := func(start, length int64) {
		t.Helper()
		req, _ := http.NewRequest("GET", source, nil)
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-%d", start, start+length-1))
		res, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		got, err := io.ReadAll(res.Body)
		if err != nil {
			t.Fatal(err)
		}
		if res.StatusCode != 206 || int64(len(got)) != length {
			t.Fatalf("bad range %d len=%d: %s", start, len(got), res.Status)
		}
		original, _ := os.Open(file)
		defer original.Close()
		want := make([]byte, length)
		_, _ = original.ReadAt(want, start)
		if !bytes.Equal(got, want) {
			t.Fatalf("corrupted range at %d", start)
		}
	}
	readRange(0, 1<<20)
	// Let already requested swarm blocks finish before attributing byte changes
	// to these synchronous cache requests.
	uploadLimiter.SetLimit(0)
	stable := time.Now().Add(3 * time.Second)
	last := s.tor.Status().BytesReadData
	quiet := 0
	for time.Now().Before(stable) {
		time.Sleep(100 * time.Millisecond)
		n := s.tor.Status().BytesReadData
		if n == last {
			quiet++
			if quiet >= 5 {
				break
			}
		} else {
			quiet = 0
		}
		last = n
	}
	// Passive API reads the same verified bytes without a second Reader or
	// download demand. A miss must not start a torrent or alter priorities.
	passiveCall := func(path string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		e.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		return rec
	}
	cacheQuery := "?hash=" + v.Hash + "&id=0"
	check := passiveCall("/cache/ranges" + cacheQuery)
	var cached struct {
		Session string                       `json:"session"`
		Size    int64                        `json:"file_size"`
		Ranges  []struct{ Start, End int64 } `json:"ranges"`
	}
	if check.Code != 200 || json.Unmarshal(check.Body.Bytes(), &cached) != nil || cached.Session == "" || cached.Size != 192<<20 || len(cached.Ranges) == 0 {
		t.Fatal("cache ranges", check.Body.String())
	}
	priorities := fmt.Sprint(s.tor.GetCache().GetState().Pieces)
	readersBefore, bytesBefore := s.tor.GetCache().Readers(), s.tor.Status().BytesReadData
	passiveURL := "/cache/read" + cacheQuery + "&session=" + cached.Session
	check = passiveCall(passiveURL + "&offset=0&len=4096")
	want := make([]byte, 4096)
	seedFile.ReadAt(want, 0)
	if check.Code != 200 || !bytes.Equal(check.Body.Bytes(), want) {
		t.Fatal("passive bytes differ")
	}
	for _, suffix := range []string{"&offset=104857600&len=4096", "&offset=1048575&len=2"} {
		// The first request is definitely outside the first reader's cache;
		// the second also checks the all-or-nothing cross-piece contract.
		check = passiveCall(passiveURL + suffix)
		if check.Code != 404 && check.Code != 200 {
			t.Fatal(check.Code)
		}
		if check.Code == 200 && check.Body.Len() != 2 {
			t.Fatal("uncached interior data exposed")
		}
	}
	for _, suffix := range []string{"&offset=-1&len=1", "&offset=0&len=0", "&offset=0&len=4194305", "&offset=9223372036854775807&len=2"} {
		if check = passiveCall(passiveURL + suffix); check.Code != 400 {
			t.Fatal("invalid range accepted", suffix)
		}
	}
	if check = passiveCall("/cache/read" + cacheQuery + "&session=old&offset=0&len=1"); check.Code != 409 {
		t.Fatal("stale session accepted")
	}
	if s.tor.GetCache().Readers() != readersBefore || s.tor.Status().BytesReadData != bytesBefore || fmt.Sprint(s.tor.GetCache().GetState().Pieces) != priorities {
		t.Fatalf("passive state: readers %d -> %d, bytes %d -> %d, pieces equal=%v", readersBefore, s.tor.GetCache().Readers(), bytesBefore, s.tor.Status().BytesReadData, fmt.Sprint(s.tor.GetCache().GetState().Pieces) == priorities)
	}
	uploadLimiter.SetLimit(rate.Inf)
	readRange(191<<20, 1<<20)
	readRange(16<<20, 112<<20)
	// Wait for the upstream asynchronous sweeper and inspect allocated cache.
	time.Sleep(1500 * time.Millisecond)
	cache := s.tor.GetCache().GetState()
	if cache.Filled > 96<<20 {
		t.Fatalf("cache did not stabilize: %d", cache.Filled)
	}
	evicted := -1
	for id := 16; id < 112; id++ {
		if cache.Pieces[id].Size == 0 {
			evicted = id
			break
		}
	}
	if evicted < 0 {
		t.Fatal("no previously read interior piece was evicted")
	}
	before := s.tor.Status().BytesReadData
	readRange(int64(evicted)<<20, 1<<20) // bytes must be fetched again after eviction
	if s.tor.Status().BytesReadData <= before {
		t.Fatal("evicted read did not fetch data again")
	}
	t.Logf("192 MiB seed, 112 MiB sequential read, cache after sweep %.1f MiB, evicted range refetched correctly", float64(cache.Filled)/(1<<20))
	// Close while a request is actively streaming and leave its client unread.
	res, err := client.Get(source)
	if err != nil {
		t.Fatal(err)
	}
	done := make(chan struct{})
	go func() { e.releaseAll(); close(done) }()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("release blocked on active HTTP reader")
	}
	_ = res.Body.Close()
	if len(bt.ListTorrents()) != 0 || e.session != nil {
		t.Fatal("release retained media session")
	}
	if check = passiveCall("/cache/ranges" + cacheQuery); check.Code != 404 || e.session != nil || len(bt.ListTorrents()) != 0 {
		t.Fatal("passive request activated an inactive torrent")
	}
	prepareURL := "/v1/torrents/" + v.Hash + "/prepare"
	call := func(method, url, body string) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(method, url, strings.NewReader(body))
		e.ServeHTTP(rec, req)
		return rec
	}
	start := func(id string) {
		t.Helper()
		rec := call("POST", prepareURL, fmt.Sprintf(`{"index":0,"requestId":%q}`, id))
		if rec.Code != 202 {
			t.Fatalf("prepare: %d %s", rec.Code, rec.Body.String())
		}
	}
	start("cancel-before-data")
	blocked := call("GET", "/v1/torrents/"+v.Hash+"/media?index=0", "")
	if blocked.Code != 409 {
		t.Fatalf("opened media before ready: %d", blocked.Code)
	}
	beforeCancel := time.Now()
	if rec := call("DELETE", prepareURL+"?request_id=cancel-before-data", ""); rec.Code != 200 {
		t.Fatal(rec.Body.String())
	}
	if time.Since(beforeCancel) > 2*time.Second || len(bt.ListTorrents()) != 0 {
		t.Fatal("prebuffer cancellation did not release waiting reads")
	}
	start("real-preload")
	if check = passiveCall(passiveURL + "&offset=0&len=1"); check.Code != 409 {
		t.Fatal("old cache generation reused")
	}
	// A stale cancel from the previous source must not drop this preparation.
	if rec := call("DELETE", prepareURL+"?request_id=cancel-before-data", ""); rec.Code != 404 {
		t.Fatal("stale cancel accepted")
	}
	e.mu.Lock()
	s = e.session
	if _, hasDeadline := s.preparation.ctx.Deadline(); hasDeadline {
		t.Fatal("preparation has an added wall-clock timeout")
	}
	s.tor.Torrent.AddClientPeer(seed)
	e.mu.Unlock()
	deadline = time.Now().Add(30 * time.Second)
	for {
		rec := call("GET", prepareURL+"?request_id=real-preload", "")
		var result struct {
			Phase    string  `json:"phase"`
			Progress float64 `json:"progress"`
			Target   int64   `json:"targetBytes"`
			Error    string  `json:"error"`
		}
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &result) != nil {
			t.Fatal(rec.Body.String())
		}
		if result.Phase == "failed" {
			t.Fatal(result.Error)
		}
		if result.Phase == "ready" {
			if result.Progress != 100 || result.Target != 32<<20 {
				t.Fatalf("wrong prebuffer: %+v", result)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("real upstream prebuffer did not complete")
		}
		time.Sleep(20 * time.Millisecond)
	}
	readRange(0, 1<<20)
	readRange(191<<20, 1<<20)
	t.Log("upstream 32 MiB prebuffer completed; cancellation/stale request/media gate passed")
	e.releaseAll()
	start("direct-play")
	e.mu.Lock()
	directSession := e.session
	directCache := directSession.tor.GetCache()
	e.mu.Unlock()
	response := call("POST", prepareURL, `{"index":0,"requestId":"direct-play","action":"play"}`)
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	deadline = time.Now().Add(3 * time.Second)
	for {
		directSession.preparation.mu.Lock()
		phase := directSession.preparation.phase
		directSession.preparation.mu.Unlock()
		if phase == "ready" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("direct play waited for buffer fill")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if e.session != directSession || directSession.tor.GetCache() != directCache {
		t.Fatal("direct play discarded the session cache")
	}
	if directSession.preparation.status(directSession)["progress"] == float64(100) {
		t.Fatal("direct play fabricated a full buffer")
	}
	directSession.tor.Torrent.AddClientPeer(seed)
	readRange(0, 1<<20)
	e.releaseAll()
	// Resume must prepare the indexed region, not 32 MiB at the file start.
	response = call("POST", prepareURL, `{"index":0,"requestId":"resume-index","position":120}`)
	if response.Code != 202 {
		t.Fatal(response.Body.String())
	}
	e.mu.Lock()
	resumeSession := e.session
	resumeSession.tor.Torrent.AddClientPeer(seed)
	e.mu.Unlock()
	deadline = time.Now().Add(30 * time.Second)
	for {
		rec := call("GET", prepareURL+"?request_id=resume-index", "")
		var result struct {
			Phase    string `json:"phase"`
			Method   string `json:"bufferMethod"`
			Start    int64  `json:"bufferStart"`
			Buffered int64  `json:"bufferedBytes"`
			Target   int64  `json:"targetBytes"`
		}
		if json.Unmarshal(rec.Body.Bytes(), &result) != nil || result.Phase == "failed" {
			t.Fatal(rec.Body.String())
		}
		if result.Phase == "ready" {
			if result.Method != "mkv" || result.Start != 127<<20 || result.Buffered != 32<<20 || result.Target != 32<<20 {
				t.Fatalf("wrong resume region: %+v", result)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("resume preload did not finish")
		}
		time.Sleep(20 * time.Millisecond)
	}
	resumeState := resumeSession.tor.GetCache().GetState()
	if resumeState.Pieces[128].Size == 0 || resumeState.Pieces[16].Size != 0 || resumeSession.tor.GetCache().Readers() != 0 {
		t.Fatal("resume filled the beginning or retained an extra reader")
	}
	readRange(128<<20, 1<<20)
	t.Log("indexed resume buffered 127-159 MiB, skipped opening video and handed off without a second reader")
	e.releaseAll()
	response = call("POST", prepareURL, `{"index":0,"requestId":"resume-cancel","position":120}`)
	if response.Code != 202 {
		t.Fatal(response.Body.String())
	}
	beforeCancel = time.Now()
	response = call("DELETE", prepareURL+"?request_id=resume-cancel", "")
	if response.Code != 200 || time.Since(beforeCancel) > 2*time.Second || e.session != nil {
		t.Fatal("resume index read could not be cancelled")
	}
	response = call("POST", prepareURL, `{"index":0,"requestId":"resume-direct","position":120}`)
	if response.Code != 202 {
		t.Fatal(response.Body.String())
	}
	e.mu.Lock()
	resumeDirect := e.session
	resumeCache := resumeDirect.tor.GetCache()
	e.mu.Unlock()
	response = call("POST", prepareURL, `{"index":0,"requestId":"resume-direct","action":"play"}`)
	if response.Code != 200 {
		t.Fatal(response.Body.String())
	}
	deadline = time.Now().Add(2 * time.Second)
	for {
		resumeDirect.preparation.mu.Lock()
		phase := resumeDirect.preparation.phase
		resumeDirect.preparation.mu.Unlock()
		if phase == "ready" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("play now did not interrupt resume index read")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if e.session != resumeDirect || resumeDirect.tor.GetCache() != resumeCache {
		t.Fatal("resume play now replaced its cache")
	}
	e.releaseAll()
	// A fast LAN swarm completing every piece immediately hid our previous
	// divergence from TorrServer. On a slow swarm, preload must advance from
	// received chunks without waiting for the entire 8 MiB piece to verify.
	slowInfo := metainfo.Info{PieceLength: 8 << 20}
	if err := slowInfo.BuildFromFilePath(file); err != nil {
		t.Fatal(err)
	}
	slowBytes, err := bencode.Marshal(slowInfo)
	if err != nil {
		t.Fatal(err)
	}
	slowMeta := &metainfo.MetaInfo{InfoBytes: slowBytes}
	if _, err := seed.AddTorrent(slowMeta); err != nil {
		t.Fatal(err)
	}
	uploadLimiter.SetLimit(128 << 10)
	slow, err := torr.NewTorrent(&torrent.TorrentSpec{InfoHash: slowMeta.HashInfoBytes(), InfoBytes: slowBytes}, bt)
	if err != nil {
		t.Fatal(err)
	}
	if !slow.GotInfo() {
		t.Fatal("slow preload metadata missing")
	}
	slow.Torrent.AddClientPeer(seed)
	preloadCtx, cancelPreload := context.WithCancel(context.Background())
	progressed := make(chan int64, 1)
	finished := make(chan error, 1)
	go func() {
		finished <- slow.PreloadContext(preloadCtx, 1, 32<<20, func(done, total int64) {
			if done > 0 {
				select {
				case progressed <- done:
				default:
				}
			}
		})
	}()
	select {
	case n := <-progressed:
		for _, piece := range slow.GetCache().GetState().Pieces {
			if piece.Completed {
				t.Fatal("test did not exercise an incomplete piece")
			}
		}
		t.Logf("preload advanced %d bytes before any complete 8 MiB piece at 128 KiB/s", n)
	case <-time.After(10 * time.Second):
		cancelPreload()
		slow.Close()
		t.Fatal("preload waited for a whole piece instead of using TorrServer responsive reads")
	}
	cancelPreload()
	select {
	case <-finished:
	case <-time.After(3 * time.Second):
		slow.Close()
		t.Fatal("responsive preload did not cancel")
	}
	slow.Close()
	uploadLimiter.SetLimit(rate.Inf)
	restarted, err := openEngine(dir, bt)
	if err != nil {
		t.Fatal(err)
	}
	if restarted.active != "" || restarted.session != nil || len(bt.ListTorrents()) != 0 || len(restarted.library) != 1 {
		t.Fatal("restart resumed a torrent or lost metadata")
	}
	data, _ := json.Marshal(e.libraryItems())
	if !bytes.Contains(data, []byte(v.Hash+":0")) {
		t.Fatal("history identity changed")
	}
	_ = filepath.Walk(dir, func(p string, info os.FileInfo, err error) error {
		if err == nil && !info.IsDir() && info.Size() > 2<<20 {
			t.Errorf("media persisted on disk: %s (%d)", p, info.Size())
		}
		return err
	})
}

func TestLibraryFileMetadataDescribesSelectedVideoRatherThanSeasonPack(t *testing.T) {
	e := &engine{library: map[string]*entry{
		"hash": {
			Hash: "hash", Name: "Season pack",
			Selected: []int{1},
			Files: []mediaFile{
				{Index: 0, Title: "Episode one", Path: "Season/Show.S01E01.1080p.mkv", Length: 1 << 30},
				{Index: 1, Title: "Episode two", Path: "Season/Show.S01E02.2160p.WEB-DL-NTb.mkv", Length: 8 << 30},
			},
		},
	}}
	items := e.libraryItems()
	if len(items) != 1 || items[0]["filename"] != "Show.S01E02.2160p.WEB-DL-NTb.mkv" || items[0]["sizeBytes"] != int64(8<<30) {
		t.Fatalf("selected video metadata: %#v", items)
	}
}

// The TorrServer fork intentionally omits generic disk storage. This read-only
// seed backend exposes an already generated fixture; the receiver uses the
// unmodified upstream torrstor cache and must verify every received piece.
type seedStorage struct{ file *os.File }

func (s *seedStorage) OpenTorrent(*metainfo.Info, metainfo.Hash) (storage.TorrentImpl, error) {
	return s, nil
}
func (s *seedStorage) Close() error { return nil }
func (s *seedStorage) Piece(p metainfo.Piece) storage.PieceImpl {
	return &seedPiece{s.file, p.Offset()}
}

type seedPiece struct {
	file   *os.File
	offset int64
}

func (p *seedPiece) ReadAt(b []byte, off int64) (int, error) { return p.file.ReadAt(b, p.offset+off) }
func (p *seedPiece) WriteAt([]byte, int64) (int, error)      { return 0, fmt.Errorf("read-only seed") }
func (p *seedPiece) MarkComplete() error                     { return nil }
func (p *seedPiece) MarkNotComplete() error                  { return nil }
func (p *seedPiece) Completion() storage.Completion {
	return storage.Completion{Complete: true, Ok: true}
}

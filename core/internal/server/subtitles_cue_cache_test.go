package server

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	product "tv.flick.local"
	"tv.flick.local/core/internal/passivesubs"
)

func cueCacheSample(t *testing.T) translationRequest {
	t.Helper()
	q := translationSample()
	q.Cache = &subtitleCacheSource{Hash: strings.Repeat("a", 40), FileID: 2, Track: passivesubs.Track{ID: 3, Language: "eng", Codec: "S_TEXT/UTF8", Supported: true}}
	for i := range q.Cues {
		q.Cues[i].Start = float64(300 + i*4)
		q.Cues[i].End = q.Cues[i].Start + 3
	}
	q.Position = 300
	if err := validateTranslation(&q); err != nil {
		t.Fatal(err)
	}
	return q
}

func successfulCueTranslator(t *testing.T) (*translationService, *[]string) {
	t.Helper()
	requests := []string{}
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "anon") {
			fmt.Fprint(w, `{"userId":"u","token":"t"}`)
			return
		}
		var body map[string]string
		json.NewDecoder(r.Body).Decode(&body)
		requests = append(requests, body["source_text"])
		markers := cueMarker.FindAllString(body["source_text"], -1)
		lines := []string{}
		if len(markers) == 0 {
			lines = append(lines, "已翻译")
		}
		for _, m := range markers {
			lines = append(lines, m+" 已翻译")
		}
		json.NewEncoder(w).Encode(map[string]string{"translated_text": strings.Join(lines, "\n")})
	})
	return service, &requests
}

func TestCueCacheSurvivesRestartSessionBatchOrderAndPartialViewing(t *testing.T) {
	service, requests := successfulCueTranslator(t)
	dir := t.TempDir()
	q := cueCacheSample(t)
	if res, err := service.translate(context.Background(), dir, q); err != nil || !res.Persistent || res.Cached {
		t.Fatal(res, err)
	}
	if len(*requests) != 1 {
		t.Fatal(*requests)
	}
	path := cueCachePath(dir, *q.Cache, q.Target)
	info, err := os.Stat(path)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal(info, err)
	}
	old := time.Now().Add(-time.Hour)
	os.Chtimes(path, old, old)
	// Reopen under another playback identity, a different order, and new cue IDs.
	restarted := newTranslationService()
	restarted.base = "http://127.0.0.1:1"
	q.DocumentID = "new-random-session"
	q.Source = "auto"
	q.Cues[0], q.Cues[1] = q.Cues[1], q.Cues[0]
	q.Cues[0].ID = "new-b"
	q.Cues[1].ID = "new-a"
	res, err := restarted.translate(context.Background(), dir, q)
	if err != nil || !res.Cached || res.Cues[0].ID != "new-b" || len(*requests) != 1 {
		t.Fatal(res, err, *requests)
	}
	if info, _ = os.Stat(path); !info.ModTime().After(old) {
		t.Fatal("cache hit did not touch LRU time")
	}
	// A distant fragment plus one old cue: only the unseen cue goes to HY.
	q.Cues = append(q.Cues[:1], translationCue{ID: "late", Text: "A new line forty-five minutes later.", Start: 2700, End: 2703})
	q.Position = 2700
	if res, err = service.translate(context.Background(), dir, q); err != nil || res.Cached || len(*requests) != 2 || strings.Contains((*requests)[1], "The door") {
		t.Fatal(res, err, *requests)
	}
	doc := service.journal.load(dir, *q.Cache, q.Target)
	if len(doc.Entries) != 3 {
		t.Fatal("partial viewing did not merge existing cues", len(doc.Entries))
	}
	// Target/track/changed original are isolated, rather than reusing stale text.
	q.Cues = q.Cues[:1]
	q.Cues[0].Text = "Different release text at the same timestamp."
	if _, err = service.translate(context.Background(), dir, q); err != nil || len(*requests) != 3 {
		t.Fatal(err, *requests)
	}
	q.Target = "ja"
	if _, err = service.translate(context.Background(), dir, q); err != nil || len(*requests) != 4 {
		t.Fatal(err)
	}
	q.Cache.Track.ID = 4
	if _, err = service.translate(context.Background(), dir, q); err != nil || len(*requests) != 5 {
		t.Fatal(err)
	}
}

func TestNativeFallbackPrioritySurvivesJournalRestart(t *testing.T) {
	service, _ := successfulCueTranslator(t)
	dir := t.TempDir()
	q := cueCacheSample(t)
	q.Cues[0].Fallback = true
	if _, err := service.translate(context.Background(), dir, q); err != nil {
		t.Fatal(err)
	}
	reopened := newTranslationService()
	doc := reopened.journal.load(dir, *q.Cache, q.Target)
	if !doc.Entries[savedCueKey(q.Cues[0])].Fallback || doc.Entries[savedCueKey(q.Cues[1])].Fallback {
		t.Fatal("lost native versus Go priority", doc.Entries)
	}
	// A later authoritative cue retains the same identity but upgrades priority.
	q.Cues[0].Fallback = false
	if !reopened.journal.save(dir, *q.Cache, q.Target, q.Cues[:1], []translationCue{{ID: q.Cues[0].ID, Text: "原文已到达"}}, q.Position) {
		t.Fatal("could not upgrade source priority")
	}
	doc = reopened.journal.load(dir, *q.Cache, q.Target)
	if doc.Entries[savedCueKey(q.Cues[0])].Fallback {
		t.Fatal("native priority survived authoritative replacement")
	}
}

func TestRestoreCueCacheBeforeTorrentMetadataAndWithoutAnyNetwork(t *testing.T) {
	service, _ := successfulCueTranslator(t)
	q := cueCacheSample(t)
	dir := t.TempDir()
	if _, err := service.translate(context.Background(), dir, q); err != nil {
		t.Fatal(err)
	}
	s := New(product.Load(), "restarted", false, "http://127.0.0.1:1")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	call := func(source subtitleCacheSource, target string, position float64) *httptest.ResponseRecorder {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"source": source, "targetLanguage": target, "position": position, "locale": "en"})
		return send(t, s, "POST", "/api/subtitles/translation-cache", string(body))
	}
	discovery := subtitleCacheSource{Hash: q.Cache.Hash, FileID: 2}
	var restored struct {
		Tracks []passivesubs.Track
		Cues   []savedTranslationCue
	}
	res := call(discovery, "zh", 300)
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &restored) != nil || len(restored.Tracks) != 1 || restored.Tracks[0].ID != 3 || restored.Tracks[0].LangName != "English" || len(restored.Cues) != 0 {
		t.Fatal(res.Body.String())
	}
	res = call(*q.Cache, "zh", 300)
	if res.Code != 200 || json.Unmarshal(res.Body.Bytes(), &restored) != nil || len(restored.Cues) != 2 || restored.Cues[0].Start != 300 || restored.Cues[0].Translated != "已翻译" {
		t.Fatal(res.Body.String())
	}
	res = call(*q.Cache, "zh", 2000)
	json.Unmarshal(res.Body.Bytes(), &restored)
	if len(restored.Cues) != 0 {
		t.Fatal("whole document sent outside playback window")
	}
	res = call(*q.Cache, "ja", 300)
	json.Unmarshal(res.Body.Bytes(), &restored)
	if len(restored.Cues) != 0 {
		t.Fatal("wrong target reused")
	}
}

func TestCueCachePersistsOnlyMappedSuccessfulSplitPrefix(t *testing.T) {
	calls := 0
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if strings.HasSuffix(r.URL.Path, "anon") {
			fmt.Fprint(w, `{"userId":"u","token":"t"}`)
			return
		}
		calls++
		var body map[string]string
		json.NewDecoder(r.Body).Decode(&body)
		if calls == 1 {
			fmt.Fprint(w, `{"translated_text":"missing cue markers"}`)
			return
		}
		if calls == 2 {
			fmt.Fprint(w, `{"translated_text":"[cue_1] 成功的一句"}`)
			return
		}
		w.WriteHeader(429)
	})
	dir := t.TempDir()
	q := cueCacheSample(t)
	if _, err := service.translate(context.Background(), dir, q); err == nil {
		t.Fatal("incomplete batch succeeded")
	}
	doc := service.journal.load(dir, *q.Cache, q.Target)
	if len(doc.Entries) != 1 {
		t.Fatal("successful prefix not retained", doc)
	}
	q.Cues = q.Cues[:1]
	res, err := service.translate(context.Background(), dir, q)
	if err != nil || !res.Cached || res.Cues[0].Text != "成功的一句" || calls != 3 {
		t.Fatal(res, err, calls)
	}
}

func TestAtomicCueCacheCrashRecoveryCorruptionAndBudget(t *testing.T) {
	dir := t.TempDir()
	q := cueCacheSample(t)
	j := cueJournal{}
	translated := []translationCue{{ID: q.Cues[0].ID, Text: "已完成"}, {ID: q.Cues[1].ID, Text: "已完成"}}
	if !j.save(dir, *q.Cache, q.Target, q.Cues, translated, 300) {
		t.Fatal("save failed")
	}
	path := cueCachePath(dir, *q.Cache, q.Target)
	for _, suffix := range []string{".tmp", "-broken.tmp"} {
		if err := os.WriteFile(path+suffix, []byte(`{"entries":`), 0600); err != nil {
			t.Fatal(err)
		}
	}
	s := New(product.Load(), "restart", false, "")
	if s.OpenState(dir) != nil {
		t.Fatal("restart failed")
	}
	if files, _ := filepath.Glob(filepath.Join(filepath.Dir(path), "*.tmp")); len(files) != 0 {
		t.Fatal("orphan files retained", files)
	}
	if doc := j.load(dir, *q.Cache, q.Target); len(doc.Entries) != 2 {
		t.Fatal("crash replaced last good document")
	}
	// No partial or queued status is ever persisted.
	bad := []translationCue{{ID: q.Cues[0].ID, Text: ""}}
	if j.save(dir, *q.Cache, q.Target, q.Cues[:1], bad, 300) {
		t.Fatal("pending/empty translation saved")
	}
	if err := os.WriteFile(path, []byte(`{"policy":"old","entries":{}}`), 0600); err != nil {
		t.Fatal(err)
	}
	if doc := j.load(dir, *q.Cache, q.Target); len(doc.Entries) != 0 {
		t.Fatal("corrupt policy reused")
	}
	// Sparse files exercise a real aggregate cap without allocating their data.
	for i := 0; i < 30; i++ {
		p := filepath.Join(filepath.Dir(path), fmt.Sprintf("budget-%02d.json", i))
		f, err := os.Create(p)
		if err != nil {
			t.Fatal(err)
		}
		f.Truncate(cueDocumentLimit)
		f.Close()
		at := time.Now().Add(time.Duration(i-100) * time.Minute)
		os.Chtimes(p, at, at)
	}
	legacyDir := filepath.Join(dir, "subtitles", "translation-cache")
	os.MkdirAll(legacyDir, 0700)
	for i := 0; i < 10; i++ {
		f, err := os.Create(filepath.Join(legacyDir, fmt.Sprintf("legacy-%d.json", i)))
		if err != nil {
			t.Fatal(err)
		}
		f.Truncate(256 << 10)
		f.Close()
	}
	j.mu.Lock()
	j.pruneLocked(dir, true)
	j.mu.Unlock()
	var size int64
	entries, _ := os.ReadDir(filepath.Dir(path))
	for _, entry := range entries {
		info, _ := entry.Info()
		size += info.Size()
	}
	legacyFiles, _ := os.ReadDir(legacyDir)
	for _, entry := range legacyFiles {
		info, _ := entry.Info()
		size += info.Size()
	}
	if size > cueCacheLimit {
		t.Fatal("cache grew past byte budget", size)
	}
	if _, err := os.Stat(filepath.Join(filepath.Dir(path), "budget-00.json")); !os.IsNotExist(err) {
		t.Fatal("oldest cache not evicted")
	}
	old := time.Now().Add(-31 * 24 * time.Hour)
	fresh := filepath.Join(filepath.Dir(path), "budget-29.json")
	os.Chtimes(fresh, old, old)
	j.mu.Lock()
	j.pruneLocked(dir, true)
	j.mu.Unlock()
	if _, err := os.Stat(fresh); !os.IsNotExist(err) {
		t.Fatal("TTL did not expire")
	}
}

func TestConcurrentCueMergePreservesSuccessesAndOverlap(t *testing.T) {
	dir := t.TempDir()
	q := cueCacheSample(t)
	j := cueJournal{}
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			cue := translationCue{ID: fmt.Sprint(i), Start: 1, End: 3, Text: fmt.Sprintf("Overlap %d", i)}
			j.save(dir, *q.Cache, q.Target, []translationCue{cue}, []translationCue{{ID: cue.ID, Text: "译文"}}, 1)
		}(i)
	}
	wg.Wait()
	if doc := j.load(dir, *q.Cache, q.Target); len(doc.Entries) != 20 {
		t.Fatal("concurrent merge lost overlapping entries", len(doc.Entries))
	}
}

func TestCancelledCueTranslationNeverPersistsPendingWork(t *testing.T) {
	started := make(chan struct{})
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "anon") {
			fmt.Fprint(w, `{"userId":"u","token":"t"}`)
			return
		}
		var body map[string]string
		json.NewDecoder(r.Body).Decode(&body)
		close(started)
		<-r.Context().Done()
	})
	q := cueCacheSample(t)
	dir := t.TempDir()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { _, err := service.translate(ctx, dir, q); done <- err }()
	<-started
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("cancel returned success")
		}
	case <-time.After(3 * time.Second):
		t.Fatal("cancelled translation kept running")
	}
	if doc := service.journal.load(dir, *q.Cache, q.Target); len(doc.Entries) != 0 {
		t.Fatal("queued/partial work was persisted")
	}
}

func TestCueDocumentLimitsAndInvalidTiming(t *testing.T) {
	q := cueCacheSample(t)
	bad := q
	bad.Cues = append([]translationCue(nil), q.Cues...)
	bad.Cues[0].End = bad.Cues[0].Start
	if validateTranslation(&bad) == nil {
		t.Fatal("zero duration accepted")
	}
	bad = q
	bad.Cache = &subtitleCacheSource{Hash: "../../outside", FileID: 0, Track: q.Cache.Track}
	if validateTranslation(&bad) == nil {
		t.Fatal("path-like hash accepted")
	}
	dir := t.TempDir()
	j := cueJournal{}
	for batch := 0; batch < 4; batch++ {
		raw := []translationCue{}
		translated := []translationCue{}
		for i := 0; i < 12; i++ {
			id := fmt.Sprintf("%d-%d", batch, i)
			raw = append(raw, translationCue{ID: id, Text: strings.Repeat("x", 8000), Start: float64(batch*12 + i), End: float64(batch*12 + i + 1)})
			translated = append(translated, translationCue{ID: id, Text: strings.Repeat("译", 20000)})
		}
		if !j.save(dir, *q.Cache, q.Target, raw, translated, float64(batch*12)) {
			t.Fatal("bounded save failed")
		}
	}
	info, err := os.Stat(cueCachePath(dir, *q.Cache, q.Target))
	if err != nil || info.Size() > cueDocumentLimit {
		t.Fatal("document exceeded limit", info, err)
	}
	doc := j.load(dir, *q.Cache, q.Target)
	if len(doc.Entries) == 0 || len(doc.Entries) >= 48 {
		t.Fatal("document trimming did not preserve nearby successes", len(doc.Entries))
	}
}

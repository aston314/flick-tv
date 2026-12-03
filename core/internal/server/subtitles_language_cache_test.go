package server

import (
	"bytes"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"

	"tv.flick.local/core/internal/passivesubs"
	"tv.flick.local/core/internal/subtitlemeta"
)

func TestLanguageHintsPersistPerTrackAndReleaseWithSession(t *testing.T) {
	dir := t.TempDir()
	b, err := os.ReadFile("../passivesubs/testdata/text-tracks.mkv")
	if err != nil {
		t.Fatal(err)
	}
	b = bytes.ReplaceAll(b, []byte("eng"), []byte("und"))
	x := passivesubs.New()
	ranges := []passivesubs.Range{{Start: 0, End: int64(len(b))}}
	x.Scan(int64(len(b)), ranges, func(at, n int64) ([]byte, error) { return b[at : at+n], nil }, 0)
	p := &passiveSubtitleService{key: "torrent-hash:0", extractor: x}
	p.saveLanguages(dir, true)
	path := languageCachePath(dir, p.key)
	hints := loadLanguageHints(dir, p.key)
	if len(hints) == 0 {
		t.Fatal("sample evidence was not persisted")
	}
	if info, err := os.Stat(path); err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("cache file permissions", info, err)
	}
	p.clearLanguages(dir)
	if p.extractor != nil || p.key != "" || p.session != "" {
		t.Fatal("playback release retained parser state")
	}
	if got := loadLanguageHints(dir, "torrent-hash:0"); len(got) == 0 {
		t.Fatal("release removed reusable language evidence", got)
	}
}

func TestLanguageHintsRejectFormerScriptDetectorVersion(t *testing.T) {
	dir := t.TempDir()
	key := "torrent-hash:3"
	doc := languageDocument{
		Version: 1,
		File:    key,
		Tracks: map[string]subtitlemeta.LanguageEvidence{
			"111:3:S_TEXT/UTF8": {BCP47: "zh-Hans", Confidence: .97, Preview: "先前的字幕"},
		},
	}
	data, err := json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	path := languageCachePath(dir, key)
	if err := atomicCueDocument(path, data); err != nil {
		t.Fatal(err)
	}
	if got := loadLanguageHints(dir, key); got != nil {
		t.Fatal("old script decision prevented re-detection", got)
	}
	doc.Version = languageCacheVersion
	data, err = json.Marshal(doc)
	if err != nil {
		t.Fatal(err)
	}
	if err := atomicCueDocument(path, data); err != nil {
		t.Fatal(err)
	}
	if got := loadLanguageHints(dir, key); got["111:3:S_TEXT/UTF8"].BCP47 != "zh-Hans" {
		t.Fatal("current evidence did not restore", got)
	}
}

func TestLanguageHintCacheIsBoundedAndExpires(t *testing.T) {
	dir := t.TempDir()
	base := filepath.Join(dir, "subtitle-languages")
	if err := os.MkdirAll(base, 0700); err != nil {
		t.Fatal(err)
	}
	old := filepath.Join(base, "old.json")
	if err := os.WriteFile(old, []byte(`{"version":1,"file":"old","tracks":{}}`), 0600); err != nil {
		t.Fatal(err)
	}
	expired := time.Now().Add(-31 * 24 * time.Hour)
	if err := os.Chtimes(old, expired, expired); err != nil {
		t.Fatal(err)
	}
	pruneLanguageHints(dir)
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal("expired hint remained", err)
	}
	if got := loadLanguageHints(dir, "old"); got != nil {
		t.Fatal("expired document loaded", got)
	}
}

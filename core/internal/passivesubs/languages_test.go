package passivesubs

import (
	"bytes"
	"strings"
	"testing"

	"tv.flick.local/core/internal/subtitlemeta"
)

func unknownTracks() []byte {
	var b []byte
	for i := uint64(3); i <= 38; i++ {
		b = append(b, el(0xae, u(0xd7, i), u(0x73c5, 1<<60+i), u(0x83, 17), el(0x86, []byte("S_TEXT/UTF8")), el(0x22b59c, []byte("und")))...)
	}
	return b
}

func TestAll36UnknownTracksAreSampledWithoutSelectedTrackReads(t *testing.T) {
	h := append(el(idEBML, el(0x4282, []byte("matroska"))), []byte{0x18, 0x53, 0x80, 0x67, 0xff}...)
	h = append(h, el(idInfo, u(0x2ad7b1, 1000000))...)
	h = append(h, el(idTracks, unknownTracks())...)
	body := u(0xe7, 1000)
	lines := []string{
		"We need to leave before the others find out what happened.",
		"I thought you said that nobody would be waiting for us here.",
		"There is something about this place that I cannot explain.",
		"You should have told me the truth when we first met.",
		"Everything we have been looking for is inside that building.",
	}
	for i, line := range lines {
		for id := byte(3); id <= 38; id++ {
			body = append(body, group(id, int16(i*1000), line, 800)...)
		}
	}
	b := append(h, el(idCluster, body)...)
	ranges := []Range{{0, int64(len(b))}}
	x := New()
	for i := 0; i < 3; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
	}
	if len(x.TrackList("zh-Hans")) != 36 {
		t.Fatal("lost tracks")
	}
	for _, track := range x.TrackList("zh-Hans") {
		if track.LangBCP47 != "en" || track.LanguageSource != "content" || track.SampleLine == "" || track.UID == "" {
			t.Fatal(track)
		}
	}
	restored := New()
	if err := restored.tracks(unknownTracks()); err != nil {
		t.Fatal(err)
	}
	restored.RestoreLanguageHints(x.LanguageHints())
	if len(restored.cues) != 0 || restored.TrackList("en")[0].LangBCP47 != "en" {
		t.Fatal("metadata restoration required media reads")
	}
}

func TestHintIdentityAndContainerMetadataHavePriority(t *testing.T) {
	x := New()
	x.tracks(el(0xae, u(0xd7, 3), u(0x73c5, 111), u(0x83, 17), el(0x86, []byte("S_TEXT/UTF8")), el(0x22b59c, []byte("und"))))
	e := subtitlemeta.LanguageEvidence{BCP47: "en", Confidence: .99, Preview: "First line"}
	x.RestoreLanguageHints(map[string]subtitlemeta.LanguageEvidence{"222:3:S_TEXT/UTF8": e})
	if x.TrackList("en")[0].LanguageSource != "" {
		t.Fatal("another track UID inherited the hint")
	}
	x.RestoreLanguageHints(map[string]subtitlemeta.LanguageEvidence{"111:3:S_TEXT/UTF8": e})
	if x.TrackList("en")[0].LanguageSource != "content" {
		t.Fatal("matching hint was not restored")
	}
	x.tracks(track(3, "S_TEXT/UTF8", u(0x73c5, 111), el(0x22b59d, []byte("fr"))))
	if x.TrackList("en")[0].LangBCP47 != "fr" {
		t.Fatal("authored language lost")
	}
}

func TestRestoredGenericChineseCanRefineWithoutStaleCacheOverwrite(t *testing.T) {
	tracks := el(0xae, u(0xd7, 3), u(0x73c5, 111), u(0x83, 17), el(0x86, []byte("S_TEXT/UTF8")), el(0x22b59c, []byte("und")))
	x := New()
	if err := x.tracks(tracks); err != nil {
		t.Fatal(err)
	}
	hints := map[string]subtitlemeta.LanguageEvidence{
		"111:3:S_TEXT/UTF8": {BCP47: "zh", Confidence: .9, Preview: "早先保存的字幕内容"},
	}
	x.RestoreLanguageHints(hints)
	initialRevision := x.Revision
	for _, line := range []string{
		"我们现在必须带着铁盒和鱼一起离开这里否则他们就会发现事情的真相",
		"你不是说过那个可爱的小鸟今天晚上不会再回到这个地方等我们的吗",
		"我不知道这个故事里到底有没有龙但是你应该先告诉我们完整的真相",
		"你应该早一点告诉我关于这里发生的事情我们现在就不会如此被动",
		"如果我们一直留在这里就没办法知道外面发生了什么事情必须先离开",
	} {
		x.observeLanguage(Cue{Track: 3, Text: line})
		// The server restores on every poll, including after an in-memory hint
		// becomes more specific. The old generic cache must not freeze/downgrade it.
		x.RestoreLanguageHints(hints)
	}
	row := x.TrackList("zh-Hans")[0]
	if row.LangBCP47 != "zh-Hans" || row.ID != 3 || row.UID != "111" || row.LanguageSource != "content" || row.SampleLine != hints["111:3:S_TEXT/UTF8"].Preview {
		t.Fatal("restored generic hint did not refine", row)
	}
	if x.Revision <= initialRevision {
		t.Fatal("refinement did not notify the subtitle list")
	}
	reopened := New()
	if err := reopened.tracks(tracks); err != nil {
		t.Fatal(err)
	}
	reopened.RestoreLanguageHints(x.LanguageHints())
	if got := reopened.TrackList("zh-Hant")[0]; got.LangBCP47 != "zh-Hans" || got.LangName != "簡體中文" || len(reopened.cues) != 0 {
		t.Fatal("refined hint was not reusable across UI locales without media reads", got)
	}
}

func TestCachedTrackTagsAndASSPrivateTitle(t *testing.T) {
	x := New()
	x.tracks(el(0xae, u(0xd7, 3), u(0x73c5, 111), u(0x83, 17), el(0x86, []byte("S_TEXT/ASS")), el(0x22b59d, []byte("und")), el(0x63a2, []byte("[Script Info]\nTitle: Commentary\n[V4+ Styles]\nStyle: Default,Arial,28"))))
	tags := el(0x1254c367, el(0x7373, el(0x63c0, u(0x63c5, 111)), el(0x67c8, el(0x45a3, []byte("LANGUAGE")), el(0x4487, []byte("fra")))))
	b := append(bytes.Repeat([]byte{0}, 80), tags...)
	x.metaRefs[0x1254c367] = 80
	s := &snapshotReader{size: int64(len(b)), ranges: []Range{{0, 80}}, budget: 1 << 20, pending: &x.fragments, source: func(int64, int64) ([]byte, error) { t.Fatal("uncached Tags triggered a read"); return nil, ErrMiss }}
	x.cachedTags(s)
	s.ranges = []Range{{80, int64(len(b))}}
	s.source = source(t, b, s.ranges)
	x.cachedTags(s)
	track := x.TrackList("zh-Hans")[0]
	if track.LangBCP47 != "fr" || track.Title != "Commentary" || track.LanguageSource == "content" {
		t.Fatal(track)
	}
	if got := scriptTitle("[Script Info]\nTitle: 简体中文\n[V4+ Styles]\nStyle: Default,Arial,28", ""); got != "简体中文" {
		t.Fatal(got)
	}
	if got := scriptTitle("[V4+ Styles]\nStyle: Default,SimHei,28", ""); strings.TrimSpace(got) != "" {
		t.Fatal("font was treated as language")
	}
}

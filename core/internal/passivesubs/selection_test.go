package passivesubs

import (
	"bytes"
	"fmt"
	"testing"
)

// Forty tracks cross the old shared 3,000-cue ceiling after only 75 lines.
// The selected track must retain its full ahead batch, while und tracks still
// acquire language evidence and a switch can reread verified bytes.
func TestSelectedTrackDoesNotCompeteWithOtherLanguages(t *testing.T) {
	var tracks, clusters [][]byte
	for id := 1; id <= 40; id++ {
		extra := [][]byte{}
		if id == 8 {
			extra = append(extra, el(0x22b59c, []byte("und")))
		}
		tracks = append(tracks, track(uint64(id), "S_TEXT/UTF8", extra...))
	}
	h := bytes.Join([][]byte{el(idEBML, el(0x4282, []byte("matroska"))), {0x18, 0x53, 0x80, 0x67, 0xff}, el(idInfo, u(0x2ad7b1, 1000000)), el(idTracks, tracks...)}, nil)
	for i := 0; i < 120; i++ {
		parts := [][]byte{u(0xe7, uint64(i*4000))}
		for id := 1; id <= 40; id++ {
			text := fmt.Sprintf("We should leave this place together before the others come back, line %d.", i)
			if id == 8 {
				text = fmt.Sprintf("我们现在就出发，大家一起去寻找新的家园。这里还有许多美丽的风景，让我们继续这段难忘的旅行。第%d句。", i)
			}
			parts = append(parts, group(byte(id), 0, text, 3000))
		}
		clusters = append(clusters, el(idCluster, parts...))
	}
	b := bytes.Join(append([][]byte{h}, clusters...), nil)
	ranges := []Range{{0, int64(len(b))}}
	x := New()
	x.SelectTrack(3)
	for i := 0; i < 10; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 200)
	}
	if got := x.Cues(3); len(got) != 120 || got[len(got)-1].Start != 476 {
		t.Fatalf("selected ahead timeline was evicted: %d", len(got))
	}
	if len(x.Cues(0)) != 120 {
		t.Fatal("unselected captions occupied the timeline", len(x.Cues(0)))
	}
	identified := false
	for _, tr := range x.TrackList("zh-Hans") {
		if tr.ID == 8 && tr.LangBCP47 == "zh-Hans" {
			identified = true
		}
	}
	if !identified {
		t.Fatal("unselected und track lost passive language sampling")
	}
	revision := x.Revision
	for i := 0; i < 10; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 200)
	}
	if x.Revision != revision {
		t.Fatal("unchanged cache repeatedly evicted and re-extracted captions", revision, x.Revision)
	}
	x.SelectTrack(8)
	for i := 0; i < 10; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 200)
	}
	if len(x.Cues(8)) != 120 || len(x.Cues(3)) != 0 {
		t.Fatal("track switch failed to rebuild from cache", len(x.Cues(8)), len(x.Cues(3)))
	}
	x.SelectTrack(0)
	for i := 0; i < 3; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 200)
	}
	if len(x.Cues(0)) != 0 || len(x.TrackList("en")) != 40 {
		t.Fatal("inventory polling retained full captions or lost tracks")
	}
}

func TestTrackSwitchRevisitsCachedPrefixOfUnfinishedCluster(t *testing.T) {
	h := testHeader()
	c := el(idCluster, u(0xe7, 1000), group(1, 0, "First track", 2000), group(2, 0, "0,0,Default,,0,0,0,,Second track", 2000), group(1, 2000, "This last caption is not completely cached yet", 2000))
	b := append(h, c...)
	ranges := []Range{{0, int64(len(b) - 8)}}
	x := New()
	x.SelectTrack(1)
	x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
	if len(x.Cues(1)) != 1 || len(x.clusters) != 1 {
		t.Fatal("test needs an unfinished Cluster", x.Cues(1), len(x.clusters))
	}
	x.SelectTrack(2)
	for i := 0; i < 3; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
	}
	if cues := x.Cues(2); len(cues) != 1 || cues[0].Text != "Second track" {
		t.Fatal("switch skipped earlier cached blocks of the active Cluster", cues)
	}
}

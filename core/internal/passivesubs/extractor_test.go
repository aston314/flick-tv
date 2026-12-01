package passivesubs

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strconv"
	"testing"
)

func el(id uint64, body ...[]byte) []byte {
	var raw [8]byte
	binary.BigEndian.PutUint64(raw[:], id)
	first := 0
	for raw[first] == 0 {
		first++
	}
	b := bytes.Join(body, nil)
	size := len(b)
	n := 1
	for size >= (1<<(7*n))-1 {
		n++
	}
	header := append([]byte{}, raw[first:]...)
	encoded := make([]byte, n)
	for i := n - 1; i >= 0; i-- {
		encoded[i] = byte(size)
		size >>= 8
	}
	encoded[0] |= 1 << uint(8-n)
	return append(append(header, encoded...), b...)
}
func u(id uint64, n uint64) []byte {
	var b [8]byte
	binary.BigEndian.PutUint64(b[:], n)
	at := 0
	for at < 7 && b[at] == 0 {
		at++
	}
	return el(id, b[at:])
}
func track(id uint64, codec string, extra ...[]byte) []byte {
	return el(0xae, u(0xd7, id), u(0x83, 17), el(0x86, []byte(codec)), el(0x22b59c, []byte("eng")), bytes.Join(extra, nil))
}
func group(id byte, rel int16, text string, duration uint64) []byte {
	b := []byte{0x80 | id, byte(uint16(rel) >> 8), byte(rel), 0}
	b = append(b, []byte(text)...)
	return el(0xa0, el(0xa1, b), u(0x9b, duration))
}
func testHeader() []byte {
	return append(el(idEBML, el(0x4282, []byte("matroska"))), append([]byte{0x18, 0x53, 0x80, 0x67, 0xff}, bytes.Join([][]byte{
		el(idInfo, u(0x2ad7b1, 1000000)),
		el(idTracks, track(1, "S_TEXT/UTF8"), track(2, "S_TEXT/ASS"), track(3, "S_HDMV/PGS")),
	}, nil)...)...)
}
func source(t *testing.T, b []byte, ranges []Range) ReadFunc {
	return func(at, n int64) ([]byte, error) {
		t.Helper()
		if !covered(ranges, at, n) {
			t.Fatalf("read outside verified ranges %d %d", at, n)
		}
		return append([]byte{}, b[at:at+n]...), nil
	}
}

func TestSparseSeekAndSplitSubtitleBlock(t *testing.T) {
	h := testHeader()
	first := el(idCluster, u(0xe7, 10000), group(1, -500, "First", 2000), group(1, -500, "Overlap", 3000), group(2, 0, "0,0,Default,,0,0,0,,Hello\\Nworld", 1500))
	hole := el(0xec, bytes.Repeat([]byte{0x70}, 512<<10))
	last := el(idCluster, u(0xe7, 3000000), group(1, 125, "After seek", 4000))
	b := bytes.Join([][]byte{h, first, hole, last}, nil)
	x := New()
	ranges := []Range{{0, int64(len(h) + 15)}}
	x.Scan(int64(len(b)), ranges, source(t, b, ranges), 10)
	if len(x.cues) != 0 {
		t.Fatal("incomplete group was consumed")
	}
	ranges = []Range{{0, int64(len(h) + len(first))}, {int64(len(b) - len(last)), int64(len(b))}}
	for i := 0; i < 3; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 3000)
	}
	cues := x.Cues(0)
	if len(cues) != 4 || cues[0].Start != 9.5 || cues[0].End != 11.5 || cues[3].Start != 3000.125 || cues[3].End != 3004.125 {
		t.Fatalf("wrong timestamps or lost overlaps: %+v", cues)
	}
	if cues[2].Text != "Hello\nworld" || len(x.Tracks) != 3 || x.Tracks[2].Supported {
		t.Fatal("ASS or PGS handling", cues, x.Tracks)
	}
	// A repeated/out-of-order seek must not duplicate simultaneous cues.
	for i := 0; i < 3; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 10)
	}
	if len(x.cues) != 4 {
		t.Fatal("duplicate cues")
	}
}

func TestEvictionRetryAndUnknownSizeCluster(t *testing.T) {
	h := testHeader()
	body := append(u(0xe7, 1000), group(1, 0, "Retried", 700)...)
	c := append([]byte{0x1f, 0x43, 0xb6, 0x75, 0xff}, body...)
	b := append(h, c...)
	x := New()
	ranges := []Range{{0, int64(len(b))}}
	miss := true
	read := func(at, n int64) ([]byte, error) {
		if miss && at >= int64(len(h)) {
			return nil, ErrMiss
		}
		return append([]byte{}, b[at:at+n]...), nil
	}
	// Snapshot said present, read loses the race to eviction. Retry succeeds.
	x.Scan(int64(len(b)), ranges, func(at, n int64) ([]byte, error) { return nil, ErrMiss }, 1)
	miss = false
	x.Scan(int64(len(b)), ranges, read, 1)
	if got := x.Cues(1); len(got) != 1 || got[0].End != 1.7 {
		t.Fatal(got)
	}
	// Entire prefix is gone; retained track metadata still handles a seek.
	other := el(idCluster, u(0xe7, 60000), group(1, 0, "Later", 1000))
	b = append(b, other...)
	ranges = []Range{{int64(len(b) - len(other)), int64(len(b))}}
	x.Scan(int64(len(b)), ranges, source(t, b, ranges), 60)
	if len(x.Cues(1)) != 2 {
		t.Fatal(x.Cues(1))
	}
}

func TestFalseMagicLacingAndUnsupportedEncodings(t *testing.T) {
	h := testHeader()
	fake := el(idCluster, u(0xe7, 1), el(0xe1, []byte("not a valid cluster child")))
	data := append(h, el(0xec, fake)...)
	x := New()
	r := []Range{{0, int64(len(data))}}
	x.Scan(int64(len(data)), r, source(t, data, r), 0)
	if len(x.cues) != 0 || len(x.clusters) != 0 {
		t.Fatal("false Cluster signature accepted")
	}
	if err := x.tracks(el(0xae, u(0xd7, 4), u(0x83, 17), el(0x86, []byte("S_TEXT/UTF8")), el(0x6d80, el(0x6240)))); err != nil || x.Tracks[0].Supported {
		t.Fatal("compressed track accepted")
	}
	if err := x.tracks(track(1, "S_TEXT/UTF8", u(0x23e383, 1000000000))); err != nil {
		t.Fatal(err)
	}
	if cue, _, _ := x.block([]byte{0x81, 0, 0, 0x02, 1, 2, 3}, -1, 0, 0); cue.ID != "" {
		t.Fatal("lacing misread")
	}
	if _, ok, _ := x.block([]byte{0x81, 0, 0, 0, 'a'}, -1, 1000, 0); !ok {
		t.Fatal("default duration")
	}
}

func TestRangeDifferenceAndBoundaryCuts(t *testing.T) {
	if got := subtract([]Range{{0, 100}, {200, 300}}, []Range{{10, 20}, {50, 220}}); !reflect.DeepEqual(got, []Range{{0, 10}, {20, 50}, {220, 300}}) {
		t.Fatal(got)
	}
	h := testHeader()
	c := el(idCluster, u(0xe7, 1000), group(1, 0, "Split", 1000))
	b := append(h, c...)
	// Every possible byte cut across a Cluster ID, EBML size and BlockGroup.
	for cut := len(h); cut < len(b); cut++ {
		x := New()
		ranges := []Range{{0, int64(cut)}}
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
		ranges = []Range{{0, int64(len(b))}}
		for i := 0; i < 2; i++ {
			x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
		}
		if len(x.Cues(1)) != 1 {
			t.Fatalf("lost subtitle at cut %d", cut-len(h))
		}
	}
}

func TestNewSeekRangeTakesPriorityOverUnscannedOldCache(t *testing.T) {
	h := testHeader()
	padding := el(0xec, bytes.Repeat([]byte{0x70}, 3<<20))
	last := el(idCluster, u(0xe7, 600000), group(1, 0, "New seek", 1000))
	b := bytes.Join([][]byte{h, padding, last}, nil)
	x := New()
	ranges := []Range{{0, int64(len(h) + len(padding))}}
	x.Scan(int64(len(b)), ranges, source(t, b, ranges), 0)
	ranges = []Range{{0, int64(len(b))}}
	x.Scan(int64(len(b)), ranges, source(t, b, ranges), 600)
	if cues := x.Cues(1); len(cues) != 1 || cues[0].Start != 600 {
		t.Fatal("seek queued behind old bytes", cues)
	}
}

func TestPendingClusterLimitDoesNotDiscardUnparsedCandidates(t *testing.T) {
	b := testHeader()
	for i := 0; i < 200; i++ {
		b = append(b, el(idCluster, u(0xe7, uint64(i*1000)), group(1, 0, "Line", 500))...)
		b = append(b, el(0xec, []byte{0})...)
	}
	x := New()
	ranges := []Range{{0, int64(len(b))}}
	for i := 0; i < 4; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 100)
	}
	if cues := x.Cues(1); len(cues) != 200 {
		t.Fatal("candidate capacity silently lost cues", len(cues))
	}
}

// Compare against an independently muxed/demuxed file, rather than only our
// handcrafted EBML. Runs when FFmpeg is installed (local or CI Ubuntu).
func TestFFmpegMatroskaTimestampReference(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not installed")
	}
	dir := t.TempDir()
	srt := filepath.Join(dir, "test.srt")
	mkv := filepath.Join(dir, "test.mkv")
	os.WriteFile(srt, []byte("1\n00:00:01,125 --> 00:00:03,750\nFirst\n\n2\n00:00:02,000 --> 00:00:04,500\nOverlap\n\n3\n00:00:08,250 --> 00:00:09,999\nAfter seek\n"), 0600)
	cmd := exec.Command("ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=s=64x64:r=5:d=12", "-i", srt, "-map", "0:v", "-map", "1:s", "-c:v", "mpeg4", "-c:s", "srt", "-cluster_time_limit", "1000", mkv)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatal(err, string(out))
	}
	b, err := os.ReadFile(mkv)
	if err != nil {
		t.Fatal(err)
	}
	x := New()
	r := []Range{{0, int64(len(b))}}
	for i := 0; i < 3; i++ {
		x.Scan(int64(len(b)), r, source(t, b, r), 0)
	}
	out, err := exec.Command("ffprobe", "-v", "quiet", "-select_streams", "s", "-show_packets", "-show_entries", "packet=pts_time,duration_time", "-of", "json", mkv).Output()
	if err != nil {
		t.Fatal(err)
	}
	var probe struct {
		Packets []map[string]string `json:"packets"`
	}
	if json.Unmarshal(out, &probe) != nil {
		t.Fatal(string(out))
	}
	cues := x.Cues(0)
	if len(cues) != len(probe.Packets) || len(cues) != 3 {
		t.Fatalf("%s: %+v reference %s", x.Status, cues, out)
	}
	for i, p := range probe.Packets {
		start, _ := strconv.ParseFloat(p["pts_time"], 64)
		duration, _ := strconv.ParseFloat(p["duration_time"], 64)
		if fmt.Sprintf("%.6f/%.6f", cues[i].Start, cues[i].End) != fmt.Sprintf("%.6f/%.6f", start, start+duration) {
			t.Fatal(cues[i], p)
		}
	}
}

package passivesubs

import (
	"bytes"
	"encoding/binary"
	"math/rand"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestEveryClusterCutSurvivesPrefixEviction(t *testing.T) {
	h := testHeader()
	c := el(idCluster, u(0xe7, 10000), group(1, -500, "A subtitle split across verified pieces", 2500))
	b := append(h, c...)
	for cut := len(h) + 1; cut < len(b); cut++ {
		t.Run(stringCut(cut-len(h)), func(t *testing.T) {
			x := New()
			ranges := []Range{{0, int64(cut)}}
			x.Scan(int64(len(b)), ranges, source(t, b, ranges), 10)
			// The prefix really is gone: the source rejects any old-byte read.
			ranges = []Range{{int64(cut), int64(len(b))}}
			for i := 0; i < 3; i++ {
				x.Scan(int64(len(b)), ranges, source(t, b, ranges), 10)
			}
			cues := x.Cues(1)
			if len(cues) != 1 || cues[0].Start != 9.5 || cues[0].End != 12 || cues[0].Text != "A subtitle split across verified pieces" {
				t.Fatal(cues)
			}
		})
	}
}

func stringCut(n int) string { return "byte-" + strconv.Itoa(n) }

func TestPendingSubtitleCombinesOverlapsAndOutOfOrderRanges(t *testing.T) {
	h := testHeader()
	text := "Keep both sides while the middle arrives later"
	c := el(idCluster, u(0xe7, 1000), group(1, 0, text, 2000))
	b := append(h, c...)
	start := bytes.Index(b, []byte(text))
	left, right := start+8, start+len(text)-8
	x := New()
	ranges := []Range{{0, int64(left)}, {int64(right), int64(len(b))}}
	x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
	if len(x.Cues(1)) != 0 {
		t.Fatal("published an incomplete subtitle")
	}
	// Only the overlapping middle remains, both saved sides are now evicted.
	ranges = []Range{{int64(left - 3), int64(right + 3)}}
	for i := 0; i < 3; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
	}
	if cues := x.Cues(1); len(cues) != 1 || cues[0].Text != text {
		t.Fatal(cues)
	}
}

func TestPendingTTLAllowsLaterRefetch(t *testing.T) {
	h := testHeader()
	text := "A waiting subtitle must remain retryable"
	b := append(h, el(idCluster, u(0xe7, 1000), group(1, 0, text, 2000))...)
	cut := bytes.Index(b, []byte(text)) + 8
	now := time.Unix(1000, 0)
	x := New()
	x.fragments.clock = func() time.Time { return now }
	ranges := []Range{{0, int64(cut)}}
	x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
	if x.PendingStats().Bytes == 0 {
		t.Fatal("no unfinished bytes were retained")
	}
	now = now.Add(pendingTTL + time.Second)
	ranges = []Range{{int64(cut), int64(len(b))}}
	x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
	if x.PendingStats().ExpiredFragments == 0 || len(x.Cues(1)) != 0 {
		t.Fatal("expired prefix was reused", x.PendingStats())
	}
	ranges = []Range{{0, int64(len(b))}}
	for i := 0; i < 3; i++ {
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
	}
	if cues := x.Cues(1); len(cues) != 1 || cues[0].Text != text {
		t.Fatal("expiration permanently marked bytes consumed", cues)
	}
}

func TestPendingGlobalBudgetAndFragmentOwnership(t *testing.T) {
	p := pendingStore{}
	now := time.Unix(1000, 0)
	p.clock = func() time.Time { return now }
	for i := 0; i < 20; i++ {
		at := int64(i * (maxPendingFragment + 100))
		data := bytes.Repeat([]byte{byte(i + 1)}, maxPendingFragment)
		if !p.add(at, data, Range{at, at + int64(len(data))}) {
			t.Fatal("unexpected insertion rejection")
		}
		data[0] = 0 // retained fragments must own their small allocation
		now = now.Add(time.Second)
	}
	if p.bytes > maxPendingBytes || p.peak > maxPendingBytes || p.evicted == 0 || p.prefix(0, 1) != nil {
		t.Fatal("LRU budget", p.bytes, p.peak, p.evicted)
	}
	last := int64(19 * (maxPendingFragment + 100))
	if got := p.prefix(last, 1); len(got) != 1 || got[0] != 20 {
		t.Fatal("borrowed a mutable media buffer", got)
	}
	for _, f := range p.fragments {
		if cap(f.data) > maxPendingFragment {
			t.Fatal("large backing array retained", cap(f.data))
		}
	}
	now = now.Add(pendingTTL + time.Second)
	p.expire()
	if p.bytes != 0 || len(p.fragments) != 0 || p.expired == 0 {
		t.Fatal("expired fragments kept memory")
	}
}

func TestRandomOverlapInsertionKeepsOneImmutableByteSequence(t *testing.T) {
	random := rand.New(rand.NewSource(17))
	original := make([]byte, 4096)
	random.Read(original)
	p := pendingStore{}
	// Deliberately insert suffixes, overlaps and holes in arbitrary order.
	for i := 0; i < 300; i++ {
		start := random.Intn(len(original))
		end := min(len(original), start+random.Intn(200)+1)
		if !p.add(int64(start), original[start:end], Range{int64(start), int64(end)}) {
			t.Fatal("small fragment rejected")
		}
	}
	if !p.add(0, original, Range{0, int64(len(original))}) || !bytes.Equal(p.prefix(0, int64(len(original))), original) {
		t.Fatal("overlap merge corrupted bytes")
	}
	if p.bytes != len(original) {
		t.Fatal("overlap counted twice", p.bytes)
	}
	p.discard(100, 200)
	if p.bytes != len(original)-100 || len(p.prefix(0, int64(len(original)))) != 100 {
		t.Fatal("discard left hidden coverage")
	}
	if !p.add(100, original[100:200], Range{100, 200}) || !bytes.Equal(p.prefix(0, int64(len(original))), original) {
		t.Fatal("discarded gap could not be filled again")
	}
}

func TestMetadataFragmentsSurvivePrefixEviction(t *testing.T) {
	h := testHeader()
	b := append(h, el(idCluster, u(0xe7, 1000), group(1, 0, "Metadata survived", 1000))...)
	for cut := 1; cut < len(h); cut++ {
		x := New()
		ranges := []Range{{0, int64(cut)}}
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
		ranges = []Range{{int64(cut), int64(len(b))}}
		for i := 0; i < 3; i++ {
			x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
		}
		if cues := x.Cues(1); len(cues) != 1 {
			t.Fatalf("metadata lost at byte %d, state=%s", cut, x.Status)
		}
	}
}

func TestASSLongVINTAndUnicodeFragmentsSurviveEviction(t *testing.T) {
	h := testHeader()
	text := strings.Repeat("你好，字幕", 20)
	body := append(u(0xe7, 1000), group(2, 0, "0,0,Default,,0,0,0,,{\\i1}"+text, 2000)...)
	var size [8]byte
	binary.BigEndian.PutUint64(size[:], uint64(len(body)))
	size[0] = 1 // eight-byte EBML size
	c := bytes.Join([][]byte{clusterID, size[:], body}, nil)
	b := append(h, c...)
	for cut := len(h) + 1; cut < len(b); cut++ {
		x := New()
		ranges := []Range{{0, int64(cut)}}
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
		ranges = []Range{{int64(cut), int64(len(b))}}
		for i := 0; i < 2; i++ {
			x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
		}
		if cues := x.Cues(2); len(cues) != 1 || cues[0].Text != text {
			t.Fatalf("ASS/VINT lost at byte %d", cut-len(h))
		}
	}
}

func TestLargeClusterDoesNotRetainVideoPayload(t *testing.T) {
	h := append(el(idEBML, el(0x4282, []byte("matroska"))), append([]byte{0x18, 0x53, 0x80, 0x67, 0xff}, bytes.Join([][]byte{
		el(idInfo, u(0x2ad7b1, 1000000)), el(idTracks, track(1, "S_TEXT/UTF8"), el(0xae, u(0xd7, 4), u(0x83, 1), el(0x86, []byte("V_MPEG4/ISO/ASP")))),
	}, nil)...)...)
	video := el(0xa3, []byte{0x84, 0, 0, 0x80}, bytes.Repeat([]byte{0x70}, 16<<20))
	text := "Small subtitle in a large Cluster"
	c := el(idCluster, u(0xe7, 1000), video, group(1, 0, text, 2000))
	b := append(h, c...)
	textAt := bytes.Index(b, []byte(text))
	cut := textAt + 8
	groupAt := int64(bytes.LastIndex(b[:textAt], []byte{0xa0}))
	x := New()
	ranges := []Range{{0, int64(len(h) + 64)}, {groupAt, int64(cut)}}
	x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
	ranges = []Range{{int64(cut), int64(len(b))}}
	x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
	if cues := x.Cues(1); len(cues) != 1 || cues[0].Text != text {
		t.Fatal(cues)
	}
	if stats := x.PendingStats(); stats.PeakBytes > 1024 || stats.Bytes != 0 {
		t.Fatal("video payload entered pending store", stats)
	}
	t.Logf("16 MiB video payload: pending peak %d bytes, released to %d", x.PendingStats().PeakBytes, x.PendingStats().Bytes)
}

func TestSimpleBlockFragmentsWithDefaultDuration(t *testing.T) {
	h := append(el(idEBML, el(0x4282, []byte("matroska"))), append([]byte{0x18, 0x53, 0x80, 0x67, 0xff}, bytes.Join([][]byte{
		el(idInfo, u(0x2ad7b1, 1000000)), el(idTracks, track(1, "S_TEXT/UTF8", u(0x23e383, 2000000000))),
	}, nil)...)...)
	text := "SimpleBlock with a retained prefix"
	c := el(idCluster, u(0xe7, 1000), el(0xa3, []byte{0x81, 0, 0, 0}, []byte(text)))
	b := append(h, c...)
	for cut := len(h) + 1; cut < len(b); cut++ {
		x := New()
		ranges := []Range{{0, int64(cut)}}
		x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
		ranges = []Range{{int64(cut), int64(len(b))}}
		for i := 0; i < 2; i++ {
			x.Scan(int64(len(b)), ranges, source(t, b, ranges), 1)
		}
		if cues := x.Cues(1); len(cues) != 1 || cues[0].Start != 1 || cues[0].End != 3 || cues[0].Text != text {
			t.Fatalf("SimpleBlock lost at byte %d", cut-len(h))
		}
	}
}

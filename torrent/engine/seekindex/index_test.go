// SPDX-License-Identifier: GPL-3.0-only
package seekindex

import (
	"bytes"
	"encoding/binary"
	"math"
	"os"
	"testing"
)

func u32(v uint32) []byte { b := make([]byte, 4); binary.BigEndian.PutUint32(b, v); return b }
func u64(v uint64) []byte { b := make([]byte, 8); binary.BigEndian.PutUint64(b, v); return b }
func elem(id uint64, payload ...[]byte) []byte {
	full := u64(id)
	i := 0
	for i < 7 && full[i] == 0 {
		i++
	}
	b := append([]byte{}, full[i:]...)
	data := bytes.Join(payload, nil)
	for n := 1; n <= 8; n++ {
		if uint64(len(data)) < (uint64(1)<<(7*n))-1 {
			size := u64(uint64(len(data)) | (uint64(1) << (7 * n)))
			b = append(b, size[8-n:]...)
			return append(b, data...)
		}
	}
	panic("size")
}
func uintElem(id, v uint64) []byte { return elem(id, u64(v)) }
func mkvFixture() ([]byte, int64) {
	info := elem(0x1549a966, uintElem(0x2ad7b1, 1000000))
	tracks := elem(0x1654ae6b, elem(0xae, uintElem(0xd7, 1), uintElem(0x83, 1)), elem(0xae, uintElem(0xd7, 2), uintElem(0x83, 17)))
	seek := func(id uint64, offset uint64) []byte {
		return elem(0x4dbb, elem(0x53ab, u64(id)), uintElem(0x53ac, offset))
	}
	head := elem(0x114d9b74, seek(0x1549a966, 128), seek(0x1654ae6b, 256), seek(0x1c53bb6b, 8192))
	cue := func(at, off, track uint64) []byte {
		return elem(0xbb, uintElem(0xb3, at), elem(0xb7, uintElem(0xf7, track), uintElem(0xf1, off)))
	}
	cues := elem(0x1c53bb6b, cue(0, 1024, 1), cue(10000, 4096, 1), cue(13000, 6144, 2), cue(20000, 6144, 1))
	segment := make([]byte, 12000)
	copy(segment, head)
	copy(segment[128:], info)
	copy(segment[256:], tracks)
	copy(segment[1024:], elem(0x1f43b675, uintElem(0xe7, 0)))
	copy(segment[4096:], elem(0x1f43b675, uintElem(0xe7, 10000)))
	copy(segment[6144:], elem(0x1f43b675, uintElem(0xe7, 20000)))
	copy(segment[8192:], cues)
	file := append(elem(0x1a45dfa3), elem(0x18538067, segment)...)
	return file, int64(len(file) - len(segment) + 4096)
}

type observed struct {
	*bytes.Reader
	total   int
	offsets []int64
}

func (o *observed) ReadAt(b []byte, off int64) (int, error) {
	o.total += len(b)
	o.offsets = append(o.offsets, off)
	return o.Reader.ReadAt(b, off)
}
func TestMKVUsesVideoCuesAndTimestampScaleWithoutScanningClusters(t *testing.T) {
	b, want := mkvFixture()
	r := &observed{Reader: bytes.NewReader(b)}
	p, err := Resolve(r, int64(len(b)), 15)
	if err != nil || p.Offset != want || p.Seconds != 10 || p.Format != "mkv" {
		t.Fatalf("%+v %v want %d", p, err, want)
	}
	if r.total > 2048 {
		t.Fatalf("read media instead of metadata: %d", r.total)
	}
	for _, off := range r.offsets {
		if off > 1024 && off < 4000 {
			t.Fatal("scanned intervening video")
		}
	}
}
func TestMalformedAndMissingIndexesFallBackWithoutGuessing(t *testing.T) {
	for _, b := range [][]byte{bytes.Repeat([]byte{1}, 128), append(elem(0x1a45dfa3), elem(0x18538067, elem(0x1f43b675, []byte{0}))...), []byte{0x1a, 0x45, 0xdf, 0xa3, 0xff, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0}} {
		if p, err := Resolve(bytes.NewReader(b), int64(len(b)), 20); err == nil {
			t.Fatalf("guessed %+v", p)
		}
	}
	b, _ := mkvFixture()
	for _, at := range []float64{-1, 0, math.NaN(), math.Inf(1)} {
		if _, err := Resolve(bytes.NewReader(b), int64(len(b)), at); err == nil {
			t.Fatal("invalid time accepted")
		}
	}
	for i := 0; i < len(b); i += 137 {
		if _, err := Resolve(bytes.NewReader(b[:i]), int64(i), 15); err == nil {
			t.Fatal("truncated index accepted")
		}
	}
}
func atomTest(kind string, payload ...[]byte) []byte {
	data := bytes.Join(payload, nil)
	return append(append(u32(uint32(len(data)+8)), []byte(kind)...), data...)
}
func fullTable(rows ...[]byte) []byte {
	return append(append(make([]byte, 4), u32(uint32(len(rows)))...), bytes.Join(rows, nil)...)
}
func mp4Fixture(wide bool, edit bool) []byte {
	times := atomTest("stts", fullTable(append(u32(10), u32(1000)...)))
	sync := atomTest("stss", fullTable(u32(1), u32(5), u32(9)))
	chunks := atomTest("stsc", fullTable(bytes.Join([][]byte{u32(1), u32(2), u32(1)}, nil)))
	offsets := []byte{}
	for _, off := range []uint64{1000, 2000, 5000, 6000, 9000} {
		if wide {
			offsets = append(offsets, u64(off)...)
		} else {
			offsets = append(offsets, u32(uint32(off))...)
		}
	}
	name := "stco"
	if wide {
		name = "co64"
	}
	co := atomTest(name, append(append(make([]byte, 4), u32(5)...), offsets...))
	sizes := atomTest("stsz", bytes.Join([][]byte{make([]byte, 4), u32(100), u32(10)}, nil))
	mdhd := atomTest("mdhd", bytes.Join([][]byte{make([]byte, 12), u32(1000), u32(10000)}, nil))
	hdlr := atomTest("hdlr", append(make([]byte, 8), []byte("vide")...))
	mdia := atomTest("mdia", mdhd, hdlr, atomTest("minf", atomTest("stbl", times, sync, chunks, co, sizes)))
	edits := []byte{}
	if edit {
		edits = atomTest("edts", atomTest("elst", fullTable(bytes.Join([][]byte{u32(2000), u32(0xffffffff), u32(0x10000)}, nil), bytes.Join([][]byte{u32(10000), u32(0), u32(0x10000)}, nil))))
	}
	return append(atomTest("ftyp", []byte("isom0000")), atomTest("moov", atomTest("mvhd", bytes.Join([][]byte{make([]byte, 12), u32(1000)}, nil)), atomTest("trak", edits, mdia))...)
}
func TestMP4UsesSyncSamplesChunkTablesAndEdits(t *testing.T) {
	for _, wide := range []bool{false, true} {
		for _, edit := range []bool{false, true} {
			b := mp4Fixture(wide, edit)
			b = append(b, atomTest("mdat", make([]byte, 12000))...)
			at := 6.5
			if edit {
				at += 2
			}
			p, err := Resolve(bytes.NewReader(b), int64(len(b)), at)
			if err != nil || p.Offset != 5000 || p.Seconds != 4 || p.Format != "mp4" {
				t.Fatalf("wide=%v edit=%v %+v %v", wide, edit, p, err)
			}
		}
	}
}
func FuzzResolveBoundedMetadata(f *testing.F) {
	b, _ := mkvFixture()
	f.Add(b)
	f.Add(mp4Fixture(false, false))
	f.Fuzz(func(t *testing.T, b []byte) {
		if len(b) > maxMetadata {
			return
		}
		r := &observed{Reader: bytes.NewReader(b)}
		_, _ = Resolve(r, int64(len(b)), 15)
		if r.total > maxMetadata {
			t.Fatal("metadata budget exceeded")
		}
	})
}

func TestRealMuxedVideoIndexesMatchReferenceKeyframes(t *testing.T) {
	// Self-generated H264 with B-frames: MKV points to the containing Cluster,
	// MP4 to the sync sample (reference packet position checked with ffprobe).
	for _, tc := range []struct {
		format string
		offset int64
	}{{"mkv", 4131}, {"mp4", 4636}} {
		f, err := os.Open("testdata/indexed." + tc.format)
		if err != nil {
			t.Fatal(err)
		}
		st, _ := f.Stat()
		p, err := Resolve(f, st.Size(), 8.7)
		f.Close()
		if err != nil || p.Offset != tc.offset || p.Seconds < 7.5 || p.Seconds > 8.7 {
			t.Fatalf("%s %+v %v", tc.format, p, err)
		}
	}
}

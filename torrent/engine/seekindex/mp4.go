// SPDX-License-Identifier: GPL-3.0-only
package seekindex

import (
	"encoding/binary"
	"math"
)

type box struct {
	kind      string
	data, end int64
}

func atom(b []byte, off, limit int64) (box, bool) {
	if len(b) < 8 {
		return box{}, false
	}
	size := uint64(binary.BigEndian.Uint32(b))
	header := int64(8)
	if size == 1 {
		if len(b) < 16 {
			return box{}, false
		}
		size = binary.BigEndian.Uint64(b[8:])
		header = 16
	}
	if size == 0 {
		size = uint64(limit - off)
	}
	if size < uint64(header) || off < 0 || off > limit || size > uint64(limit-off) {
		return box{}, false
	}
	return box{string(b[4:8]), off + header, off + int64(size)}, true
}
func boxes(b []byte, fn func(string, []byte) bool) bool {
	for off := int64(0); off < int64(len(b)); {
		a, ok := atom(b[off:], off, int64(len(b)))
		if !ok {
			return false
		}
		if !fn(a.kind, b[a.data:a.end]) {
			return false
		}
		off = a.end
	}
	return true
}
func findBox(b []byte, name string) ([]byte, bool) {
	var out []byte
	ok := boxes(b, func(kind string, v []byte) bool {
		if kind == name && out == nil {
			out = v
		}
		return true
	})
	return out, ok && out != nil
}
func table(b []byte, width int) (int, bool) {
	if len(b) < 8 {
		return 0, false
	}
	n := uint64(binary.BigEndian.Uint32(b[4:]))
	return int(n), n <= uint64((len(b)-8)/width)
}
func timescale(b []byte) (uint32, bool) {
	off := 12
	if len(b) > 0 && b[0] == 1 {
		off = 20
	}
	if len(b) < off+4 {
		return 0, false
	}
	v := binary.BigEndian.Uint32(b[off:])
	return v, v > 0
}
func (s *source) mp4(seconds float64) (Point, error) {
	var moov []byte
	for off := int64(0); off < s.size; {
		s.headers++
		if s.headers > maxIndexHeaders {
			return Point{}, ErrUnsupported
		}
		b, err := s.read(off, min(int64(16), s.size-off))
		if err != nil {
			return Point{}, err
		}
		a, ok := atom(b, off, s.size)
		if !ok {
			return Point{}, ErrUnsupported
		}
		if a.kind == "moov" {
			moov, err = s.read(a.data, a.end-a.data)
			if err != nil {
				return Point{}, err
			}
			break
		}
		off = a.end
	}
	if moov == nil {
		return Point{}, ErrUnsupported
	}
	if _, ok := findBox(moov, "mvex"); ok {
		return Point{}, ErrUnsupported
	} // Fragmented MP4 needs its fragment index.
	mvhd, _ := findBox(moov, "mvhd")
	movieScale, _ := timescale(mvhd)
	var answer Point
	found := false
	if !boxes(moov, func(kind string, track []byte) bool {
		if kind != "trak" || found {
			return true
		}
		p, ok := mp4Track(track, seconds, movieScale, s.size)
		if ok {
			answer = p
			found = true
		}
		return true
	}) || !found {
		return Point{}, ErrUnsupported
	}
	return answer, nil
}
func mp4Track(trak []byte, seconds float64, movieScale uint32, fileSize int64) (Point, bool) {
	mdia, ok := findBox(trak, "mdia")
	if !ok {
		return Point{}, false
	}
	hdlr, ok := findBox(mdia, "hdlr")
	if !ok || len(hdlr) < 12 || string(hdlr[8:12]) != "vide" {
		return Point{}, false
	}
	mdhd, ok := findBox(mdia, "mdhd")
	if !ok {
		return Point{}, false
	}
	scale, ok := timescale(mdhd)
	if !ok {
		return Point{}, false
	}
	target := seconds * float64(scale)
	// Account for the common initial empty edit and normal-rate media edit.
	if edts, ok := findBox(trak, "edts"); ok {
		elst, ok := findBox(edts, "elst")
		if !ok || movieScale == 0 {
			return Point{}, false
		}
		var valid bool
		target, valid = editTime(elst, seconds, movieScale, scale)
		if !valid {
			return Point{}, false
		}
	}
	minf, ok := findBox(mdia, "minf")
	if !ok {
		return Point{}, false
	}
	stbl, ok := findBox(minf, "stbl")
	if !ok {
		return Point{}, false
	}
	// Decode timestamps can precede presentation timestamps for B-frames.
	// A conservative composition offset keeps the selected sync sample before
	// the requested presentation time instead of accidentally warming ahead.
	if ctts, exists := findBox(stbl, "ctts"); exists {
		n, valid := table(ctts, 8)
		if !valid || ctts[0] > 1 {
			return Point{}, false
		}
		maxOffset := int64(0)
		for i := 0; i < n; i++ {
			raw := binary.BigEndian.Uint32(ctts[12+i*8:])
			offset := int64(raw)
			if ctts[0] == 1 {
				offset = int64(int32(raw))
			}
			maxOffset = max(maxOffset, offset)
		}
		target = math.Max(0, target-float64(maxOffset))
	}
	stts, ok := findBox(stbl, "stts")
	if !ok {
		return Point{}, false
	}
	count, ok := table(stts, 8)
	if !ok {
		return Point{}, false
	}
	sample, total, decodeTime := uint64(0), uint64(0), float64(0)
	located := false
	for i := 0; i < count; i++ {
		row := stts[8+i*8:]
		n, d := uint64(binary.BigEndian.Uint32(row)), uint64(binary.BigEndian.Uint32(row[4:]))
		if n == 0 || d == 0 || n > 1<<32 || total+n > 1<<32 {
			return Point{}, false
		}
		end := decodeTime + float64(n*d)
		if !located && target < end {
			sample = total + uint64(math.Max(0, math.Floor((target-decodeTime)/float64(d)))) + 1
			located = true
		}
		total += n
		decodeTime = end
	}
	if !located || sample == 0 || sample > total {
		return Point{}, false
	}
	// Choose a preceding sync sample, not an arbitrary compressed frame.
	if stss, ok := findBox(stbl, "stss"); ok {
		n, ok := table(stss, 4)
		if !ok {
			return Point{}, false
		}
		sync := uint64(0)
		last := uint64(0)
		for i := 0; i < n; i++ {
			v := uint64(binary.BigEndian.Uint32(stss[8+i*4:]))
			if v == 0 || v <= last || v > total {
				return Point{}, false
			}
			last = v
			if v <= sample {
				sync = v
			}
		}
		if sync == 0 {
			return Point{}, false
		}
		sample = sync
	}
	stsc, ok := findBox(stbl, "stsc")
	if !ok {
		return Point{}, false
	}
	n, ok := table(stsc, 12)
	if !ok || n == 0 {
		return Point{}, false
	}
	offsets, wide := []byte(nil), false
	if b, ok := findBox(stbl, "co64"); ok {
		offsets = b
		wide = true
	} else {
		offsets, _ = findBox(stbl, "stco")
	}
	width := 4
	if wide {
		width = 8
	}
	chunks, ok := table(offsets, width)
	if !ok || chunks == 0 {
		return Point{}, false
	}
	chunk, inChunk, preceding := uint64(0), uint64(0), uint64(0)
	for i := 0; i < n; i++ {
		row := stsc[8+i*12:]
		first, per := uint64(binary.BigEndian.Uint32(row)), uint64(binary.BigEndian.Uint32(row[4:]))
		next := uint64(chunks) + 1
		if i+1 < n {
			next = uint64(binary.BigEndian.Uint32(stsc[8+(i+1)*12:]))
		}
		if first < 1 || i == 0 && first != 1 || per == 0 || next <= first || next > uint64(chunks)+1 {
			return Point{}, false
		}
		run := (next - first) * per
		if sample > preceding && sample <= preceding+run {
			within := sample - preceding - 1
			chunk = first + within/per
			inChunk = within % per
			break
		}
		preceding += run
	}
	if chunk < 1 || chunk > uint64(chunks) {
		return Point{}, false
	}
	var off uint64
	if wide {
		off = binary.BigEndian.Uint64(offsets[8+(chunk-1)*8:])
	} else {
		off = uint64(binary.BigEndian.Uint32(offsets[8+(chunk-1)*4:]))
	}
	if off >= uint64(fileSize) {
		return Point{}, false
	}
	stsz, ok := findBox(stbl, "stsz")
	if !ok || len(stsz) < 12 {
		return Point{}, false
	}
	fixed := uint64(binary.BigEndian.Uint32(stsz[4:]))
	samples := uint64(binary.BigEndian.Uint32(stsz[8:]))
	if samples < total {
		return Point{}, false
	}
	if fixed > 0 {
		additional := fixed * inChunk
		if additional >= uint64(fileSize)-off {
			return Point{}, false
		}
		off += additional
	} else {
		if samples > uint64((len(stsz)-12)/4) {
			return Point{}, false
		}
		for j := sample - 1 - inChunk; j < sample-1; j++ {
			size := uint64(binary.BigEndian.Uint32(stsz[12+j*4:]))
			if size > uint64(fileSize) || off > uint64(fileSize)-size {
				return Point{}, false
			}
			off += size
		}
	}
	if off >= uint64(fileSize) {
		return Point{}, false
	}
	// Return decode timestamp of the chosen keyframe for diagnostics only.
	remaining := sample - 1
	at := uint64(0)
	for i := 0; i < count; i++ {
		row := stts[8+i*8:]
		n, d := uint64(binary.BigEndian.Uint32(row)), uint64(binary.BigEndian.Uint32(row[4:]))
		step := min(remaining, n)
		at += step * d
		remaining -= step
		if remaining == 0 {
			break
		}
	}
	return Point{Offset: int64(off), Seconds: float64(at) / float64(scale), Format: "mp4"}, true
}
func editTime(b []byte, seconds float64, movieScale, mediaScale uint32) (float64, bool) {
	width := 12
	if len(b) > 0 && b[0] == 1 {
		width = 20
	}
	n, ok := table(b, width)
	if !ok || n == 0 {
		return 0, false
	}
	movieTime := seconds * float64(movieScale)
	elapsed := float64(0)
	for i := 0; i < n; i++ {
		row := b[8+i*width:]
		var duration uint64
		var media int64
		if width == 20 {
			duration = binary.BigEndian.Uint64(row)
			media = int64(binary.BigEndian.Uint64(row[8:]))
		} else {
			duration = uint64(binary.BigEndian.Uint32(row))
			media = int64(int32(binary.BigEndian.Uint32(row[4:])))
		}
		if binary.BigEndian.Uint32(row[width-4:]) != 0x00010000 {
			return 0, false
		}
		if movieTime < elapsed+float64(duration) {
			if media < 0 {
				return 0, false
			}
			return float64(media) + (movieTime-elapsed)*float64(mediaScale)/float64(movieScale), true
		}
		elapsed += float64(duration)
	}
	return 0, false
}

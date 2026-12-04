// SPDX-License-Identifier: GPL-3.0-only
// Package seekindex locates a preceding video random-access point using only
// container metadata. It never estimates byte positions from file percentages.
package seekindex

import (
	"encoding/binary"
	"errors"
	"io"
	"math"
)

var ErrUnsupported = errors.New("usable container seek index unavailable")

const maxMetadata = 16 << 20
const maxIndexHeaders = 128

type Point struct {
	Offset  int64
	Seconds float64
	Format  string
}
type source struct {
	io.ReaderAt
	size, budget int64
	headers      int
}

func (s *source) read(off, n int64) ([]byte, error) {
	if off < 0 || n < 0 || off > s.size || n > s.size-off || n > s.budget {
		return nil, ErrUnsupported
	}
	s.budget -= n
	b := make([]byte, int(n))
	_, err := s.ReadAt(b, off)
	return b, err
}
func Resolve(r io.ReaderAt, size int64, seconds float64) (Point, error) {
	if size < 16 || seconds <= 0 || math.IsInf(seconds, 0) || math.IsNaN(seconds) {
		return Point{}, ErrUnsupported
	}
	s := &source{ReaderAt: r, size: size, budget: maxMetadata}
	b, err := s.read(0, 8)
	if err != nil {
		return Point{}, err
	}
	if binary.BigEndian.Uint32(b) == 0x1a45dfa3 {
		return s.mkv(seconds)
	}
	if string(b[4:]) == "ftyp" || string(b[4:]) == "moov" || string(b[4:]) == "free" || string(b[4:]) == "wide" {
		return s.mp4(seconds)
	}
	return Point{}, ErrUnsupported
}

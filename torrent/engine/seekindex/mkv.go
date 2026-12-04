// SPDX-License-Identifier: GPL-3.0-only
package seekindex

import (
	"math"
)

type element struct {
	id        uint64
	data, end int64
}

func vint(b []byte, id bool) (uint64, int, bool) {
	if len(b) == 0 || b[0] == 0 {
		return 0, 0, false
	}
	n := 1
	mask := byte(0x80)
	for b[0]&mask == 0 {
		mask >>= 1
		n++
	}
	if n > 8 || id && n > 4 || n > len(b) {
		return 0, 0, false
	}
	v := uint64(b[0])
	if !id {
		v &= uint64(mask - 1)
	}
	for _, x := range b[1:n] {
		v = v<<8 | uint64(x)
	}
	return v, n, true
}
func ebml(b []byte, off, limit int64) (element, bool) {
	id, n, ok := vint(b, true)
	if !ok {
		return element{}, false
	}
	size, m, ok := vint(b[n:], false)
	if !ok {
		return element{}, false
	}
	start := off + int64(n+m)
	if start > limit {
		return element{}, false
	}
	unknown := size == (uint64(1)<<(7*m))-1
	if unknown {
		if id != 0x18538067 && id != 0x1f43b675 {
			return element{}, false
		}
		return element{id, start, limit}, true
	}
	if size > uint64(limit-start) {
		return element{}, false
	}
	return element{id, start, start + int64(size)}, true
}
func children(b []byte, fn func(uint64, []byte) bool) bool {
	for off := int64(0); off < int64(len(b)); {
		e, ok := ebml(b[off:], off, int64(len(b)))
		if !ok {
			return false
		}
		if !fn(e.id, b[e.data:e.end]) {
			return false
		}
		off = e.end
	}
	return true
}
func number(b []byte) uint64 {
	var v uint64
	for _, x := range b {
		v = v<<8 | uint64(x)
	}
	return v
}
func (s *source) elementAt(off int64) (element, error) {
	s.headers++
	if s.headers > maxIndexHeaders {
		return element{}, ErrUnsupported
	}
	n := min(int64(12), s.size-off)
	if n <= 0 {
		return element{}, ErrUnsupported
	}
	b, err := s.read(off, n)
	if err != nil {
		return element{}, err
	}
	e, ok := ebml(b, off, s.size)
	if !ok {
		return element{}, ErrUnsupported
	}
	return e, nil
}
func (s *source) payload(e element) ([]byte, error) { return s.read(e.data, e.end-e.data) }
func (s *source) mkv(seconds float64) (Point, error) {
	var segment element
	for off := int64(0); off < s.size; {
		e, err := s.elementAt(off)
		if err != nil {
			return Point{}, err
		}
		if e.id == 0x18538067 {
			segment = e
			break
		}
		off = e.end
	}
	if segment.id == 0 {
		return Point{}, ErrUnsupported
	}
	positions := map[uint64]int64{}
	var cue element
	scale := uint64(1000000)
	videoTrack := uint64(0)
	// Element sizes skip media payload; SeekHead normally gives direct Cues/Info/Tracks offsets.
	for off := segment.data; off < segment.end; {
		e, err := s.elementAt(off)
		if err != nil {
			return Point{}, err
		}
		if e.id == 0x1c53bb6b {
			cue = e
			break
		}
		if e.id == 0x114d9b74 {
			b, err := s.payload(e)
			if err != nil {
				return Point{}, err
			}
			if !children(b, func(id uint64, data []byte) bool {
				if id != 0x4dbb {
					return true
				}
				var target, pos uint64
				hasPos := false
				ok := children(data, func(id uint64, v []byte) bool {
					if len(v) > 8 {
						return false
					}
					if id == 0x53ab {
						target = number(v)
					}
					if id == 0x53ac {
						pos = number(v)
						hasPos = true
					}
					return true
				})
				if ok && hasPos && pos < uint64(segment.end-segment.data) && (target == 0x1c53bb6b || target == 0x1549a966 || target == 0x1654ae6b) {
					positions[target] = segment.data + int64(pos)
				}
				return ok
			}) {
				return Point{}, ErrUnsupported
			}
		}
		if e.id == 0x1549a966 || e.id == 0x1654ae6b {
			positions[e.id] = off
		}
		if e.id == 0x1f43b675 {
			return Point{}, ErrUnsupported
		}
		if at, ok := positions[0x1c53bb6b]; ok {
			cue, err = s.elementAt(at)
			if err != nil {
				return Point{}, err
			}
			if cue.id != 0x1c53bb6b {
				return Point{}, ErrUnsupported
			}
			break
		}
		off = e.end
	}
	if cue.id == 0 {
		return Point{}, ErrUnsupported
	}
	if at, ok := positions[0x1549a966]; ok {
		info, err := s.elementAt(at)
		if err != nil {
			return Point{}, err
		}
		if info.id != 0x1549a966 {
			return Point{}, ErrUnsupported
		}
		b, err := s.payload(info)
		if err != nil {
			return Point{}, err
		}
		if !children(b, func(id uint64, v []byte) bool {
			if id == 0x2ad7b1 {
				if len(v) > 8 {
					return false
				}
				scale = number(v)
			}
			return true
		}) || scale == 0 {
			return Point{}, ErrUnsupported
		}
	}
	if at, ok := positions[0x1654ae6b]; ok {
		tracks, err := s.elementAt(at)
		if err != nil {
			return Point{}, err
		}
		if tracks.id != 0x1654ae6b {
			return Point{}, ErrUnsupported
		}
		b, err := s.payload(tracks)
		if err != nil {
			return Point{}, err
		}
		if !children(b, func(id uint64, v []byte) bool {
			if id != 0xae {
				return true
			}
			var num, kind uint64
			ok := children(v, func(id uint64, v []byte) bool {
				if id == 0xd7 {
					num = number(v)
				}
				if id == 0x83 {
					kind = number(v)
				}
				return true
			})
			if kind == 1 && videoTrack == 0 {
				videoTrack = num
			}
			return ok
		}) {
			return Point{}, ErrUnsupported
		}
	}
	// Without a video track mapping, an audio/subtitle cue is not a safe keyframe.
	if videoTrack == 0 {
		return Point{}, ErrUnsupported
	}
	b, err := s.payload(cue)
	if err != nil {
		return Point{}, err
	}
	best := Point{Seconds: -1, Format: "mkv"}
	ok := children(b, func(id uint64, v []byte) bool {
		if id != 0xbb {
			return true
		}
		var timestamp uint64
		var offsets []uint64
		if !children(v, func(id uint64, v []byte) bool {
			if id == 0xb3 {
				if len(v) > 8 {
					return false
				}
				timestamp = number(v)
			}
			if id == 0xb7 {
				var track, offset uint64
				hasOffset := false
				if !children(v, func(id uint64, v []byte) bool {
					if len(v) > 8 {
						return false
					}
					if id == 0xf7 {
						track = number(v)
					}
					if id == 0xf1 {
						offset = number(v)
						hasOffset = true
					}
					return true
				}) {
					return false
				}
				if track == videoTrack && hasOffset {
					offsets = append(offsets, offset)
				}
			}
			return true
		}) {
			return false
		}
		at := float64(timestamp) * float64(scale) / 1e9
		if math.IsInf(at, 0) {
			return false
		}
		if at <= seconds && at > best.Seconds {
			for _, offset := range offsets {
				if offset >= uint64(segment.end-segment.data) {
					return false
				}
				best.Offset = segment.data + int64(offset)
				best.Seconds = at
				break
			}
		}
		return true
	})
	if !ok || best.Seconds < 0 {
		return Point{}, ErrUnsupported
	}
	e, err := s.elementAt(best.Offset)
	if err != nil {
		return Point{}, err
	}
	if e.id != 0x1f43b675 {
		return Point{}, ErrUnsupported
	}
	return best, nil
}

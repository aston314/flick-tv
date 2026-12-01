// Package passivesubs extracts Matroska text subtitles from verified cache
// snapshots. It has no torrent, player, network-fetch or translation dependency.
package passivesubs

import (
	"encoding/binary"
	"errors"
	"math"
)

var (
	ErrMiss    = errors.New("verified cache range unavailable")
	errInvalid = errors.New("invalid or unsupported Matroska element")
	errBudget  = errors.New("passive scan budget exhausted")
)

const (
	idEBML     = 0x1a45dfa3
	idSegment  = 0x18538067
	idInfo     = 0x1549a966
	idTracks   = 0x1654ae6b
	idCluster  = 0x1f43b675
	idCues     = 0x1c53bb6b
	idSeekHead = 0x114d9b74
)

type element struct {
	id        uint64
	data, end int64
	unknown   bool
}

func vintLength(first byte, id bool) int {
	if first == 0 {
		return 0
	}
	n, mask := 1, byte(0x80)
	for first&mask == 0 {
		n++
		mask >>= 1
	}
	if n > 8 || (id && n > 4) {
		return 0
	}
	return n
}

func vint(b []byte, id bool) (uint64, int, error) {
	if len(b) == 0 {
		return 0, 0, ErrMiss
	}
	n := vintLength(b[0], id)
	if n == 0 {
		return 0, 0, errInvalid
	}
	if len(b) < n {
		return 0, 0, ErrMiss
	}
	v := uint64(b[0])
	if !id {
		v &= uint64((byte(0x80) >> uint(n-1)) - 1)
	}
	for _, c := range b[1:n] {
		v = v<<8 | uint64(c)
	}
	return v, n, nil
}

func decode(b []byte, off, limit int64) (element, error) {
	id, n, err := vint(b, true)
	if err != nil {
		return element{}, err
	}
	size, m, err := vint(b[n:], false)
	if err != nil {
		return element{}, err
	}
	start := off + int64(n+m)
	unknown := size == (uint64(1)<<(7*m))-1
	if start > limit || (!unknown && size > uint64(limit-start)) {
		return element{}, errInvalid
	}
	end := limit
	if !unknown {
		end = start + int64(size)
	}
	if unknown && id != idCluster && id != idSegment {
		return element{}, errInvalid
	}
	return element{id, start, end, unknown}, nil
}

func each(b []byte, fn func(uint64, []byte) error) error {
	for off := int64(0); off < int64(len(b)); {
		e, err := decode(b[off:], off, int64(len(b)))
		if err != nil {
			return err
		}
		if e.unknown {
			return errInvalid
		}
		if err = fn(e.id, b[e.data:e.end]); err != nil {
			return err
		}
		off = e.end
	}
	return nil
}

func uintValue(b []byte) uint64 {
	var v uint64
	for _, c := range b {
		v = v<<8 | uint64(c)
	}
	return v
}
func signedValue(b []byte) int64 {
	v := int64(uintValue(b))
	if len(b) > 0 && len(b) < 8 && b[0]&0x80 != 0 {
		v |= -1 << uint(len(b)*8)
	}
	return v
}
func floatValue(b []byte) float64 {
	if len(b) == 4 {
		return float64(math.Float32frombits(binary.BigEndian.Uint32(b)))
	}
	if len(b) == 8 {
		return math.Float64frombits(binary.BigEndian.Uint64(b))
	}
	return math.NaN()
}

package passivesubs

// Range is file-relative, with an exclusive End.
type Range struct {
	Start int64 `json:"start"`
	End   int64 `json:"end"`
}
type ReadFunc func(offset, length int64) ([]byte, error)

func covered(ranges []Range, off, n int64) bool {
	for _, r := range ranges {
		if off >= r.Start && off <= r.End && n >= 0 && n <= r.End-off {
			return true
		}
	}
	return false
}

type snapshotReader struct {
	size   int64
	ranges []Range
	source ReadFunc
	budget int64
	window []byte
	at     int64
}

func (s *snapshotReader) read(off, n int64) ([]byte, error) {
	if off < 0 || n < 0 || off > s.size || n > s.size-off {
		return nil, errInvalid
	}
	if n == 0 {
		return []byte{}, nil
	}
	if off >= s.at && off-s.at <= int64(len(s.window)) && n <= int64(len(s.window))-(off-s.at) {
		return s.window[off-s.at : off-s.at+n], nil
	}
	if !covered(s.ranges, off, n) {
		return nil, ErrMiss
	}
	length := n
	for _, r := range s.ranges {
		if off >= r.Start && off < r.End {
			length = min(r.End-off, max(n, 32<<10))
			break
		}
	}
	if length > s.budget {
		return nil, errBudget
	}
	s.budget -= length
	b, err := s.source(off, length)
	if err != nil {
		return nil, err
	}
	if int64(len(b)) != length {
		return nil, ErrMiss
	}
	s.at, s.window = off, b
	return b[:n], nil
}

func (s *snapshotReader) header(off, limit int64) (element, error) {
	n := min(int64(12), limit-off)
	for _, r := range s.ranges {
		if off >= r.Start && off < r.End {
			n = min(n, r.End-off)
			break
		}
	}
	if n <= 0 {
		return element{}, ErrMiss
	}
	b, err := s.read(off, n)
	if err != nil {
		return element{}, err
	}
	return decode(b, off, limit)
}

func merge(list []Range, r Range) []Range {
	out := make([]Range, 0, len(list)+1)
	for _, a := range list {
		if a.End < r.Start {
			out = append(out, a)
		} else if r.End < a.Start {
			out = append(out, r)
			r = a
		} else {
			r.Start = min(r.Start, a.Start)
			r.End = max(r.End, a.End)
		}
	}
	return append(out, r)
}

func subtract(current, done []Range) []Range {
	out := []Range{}
	for _, r := range current {
		at := r.Start
		for _, d := range done {
			if d.End <= at {
				continue
			}
			if d.Start >= r.End {
				break
			}
			if d.Start > at {
				out = append(out, Range{at, min(d.Start, r.End)})
			}
			at = max(at, d.End)
			if at >= r.End {
				break
			}
		}
		if at < r.End {
			out = append(out, Range{at, r.End})
		}
	}
	return out
}

package passivesubs

import (
	"sort"
	"time"
)

const (
	maxPendingBytes     = 2 << 20
	maxPendingFragment  = 128 << 10
	maxPendingFragments = 1024
	pendingTTL          = time.Minute
)

type fragment struct {
	start   int64
	data    []byte
	updated time.Time
}

// PendingStats counts retained payload, not Go heap/RSS or temporary copies.
type PendingStats struct {
	Bytes            int    `json:"bytes"`
	PeakBytes        int    `json:"peakBytes"`
	Fragments        int    `json:"fragments"`
	EvictedFragments uint64 `json:"evictedFragments"`
	ExpiredFragments uint64 `json:"expiredFragments"`
	LimitBytes       int    `json:"limitBytes"`
	TTLSeconds       int    `json:"ttlSeconds"`
	HeaderCandidates int    `json:"headerCandidates"`
}

// Only requested EBML headers, essential metadata and text subtitle bytes enter
// this store. It is not a copy of a Cluster, video payload or torrent cache.
type pendingStore struct {
	fragments        []fragment
	bytes, peak      int
	evicted, expired uint64
	updates          uint64
	clock            func() time.Time
}

func (p *pendingStore) now() time.Time {
	if p.clock != nil {
		return p.clock()
	}
	return time.Now()
}

func (p *pendingStore) expire() {
	now := p.now()
	out := p.fragments[:0]
	for _, f := range p.fragments {
		if now.Sub(f.updated) >= pendingTTL {
			p.bytes -= len(f.data)
			p.expired++
			continue
		}
		out = append(out, f)
	}
	clear(p.fragments[len(out):])
	p.fragments = out
}

func (p *pendingStore) ranges() []Range {
	out := make([]Range, 0, len(p.fragments))
	for _, f := range p.fragments {
		r := Range{f.start, f.start + int64(len(f.data))}
		if len(out) > 0 && out[len(out)-1].End == r.Start {
			out[len(out)-1].End = r.End
		} else {
			out = append(out, r)
		}
	}
	return out
}

func (p *pendingStore) room(n int, protect Range) bool {
	for p.bytes+n > maxPendingBytes || len(p.fragments) >= maxPendingFragments {
		oldest := -1
		for i, f := range p.fragments {
			if f.start < protect.End && f.start+int64(len(f.data)) > protect.Start {
				continue
			}
			if oldest < 0 || f.updated.Before(p.fragments[oldest].updated) {
				oldest = i
			}
		}
		if oldest < 0 {
			return false
		}
		p.bytes -= len(p.fragments[oldest].data)
		p.evicted++
		copy(p.fragments[oldest:], p.fragments[oldest+1:])
		p.fragments[len(p.fragments)-1] = fragment{}
		p.fragments = p.fragments[:len(p.fragments)-1]
	}
	return true
}

// Overlap is clipped before insertion; all data belongs to one immutable file
// generation. Adjacent small fragments are merged without retaining backing
// arrays of unrelated media windows.
func (p *pendingStore) add(off int64, data []byte, protect Range) bool {
	defer p.normalize()
	end := off + int64(len(data))
	for _, r := range subtract([]Range{{off, end}}, p.ranges()) {
		for at := r.Start; at < r.End; {
			n := int(min(r.End-at, maxPendingFragment))
			if !p.room(n, protect) {
				return false
			}
			b := append([]byte(nil), data[at-off:at-off+int64(n)]...)
			p.fragments = append(p.fragments, fragment{at, b, p.now()})
			p.bytes += n
			p.updates++
			p.peak = max(p.peak, p.bytes)
			at += int64(n)
		}
	}
	return true
}

func (p *pendingStore) normalize() {
	sort.Slice(p.fragments, func(i, j int) bool { return p.fragments[i].start < p.fragments[j].start })
	merged := p.fragments[:0]
	for _, f := range p.fragments {
		if len(merged) > 0 {
			last := &merged[len(merged)-1]
			if last.start+int64(len(last.data)) == f.start && len(last.data)+len(f.data) <= maxPendingFragment {
				b := make([]byte, len(last.data)+len(f.data))
				copy(b, last.data)
				copy(b[len(last.data):], f.data)
				last.data = b
				if f.updated.After(last.updated) {
					last.updated = f.updated
				}
				continue
			}
		}
		merged = append(merged, f)
	}
	clear(p.fragments[len(merged):])
	p.fragments = merged
}

func (p *pendingStore) prefix(off, n int64) []byte {
	end := off
	for _, f := range p.fragments {
		if f.start > end {
			break
		}
		if f.start+int64(len(f.data)) <= end {
			continue
		}
		end = min(off+n, f.start+int64(len(f.data)))
		if end == off+n {
			break
		}
	}
	if end == off {
		return nil
	}
	b := make([]byte, int(end-off))
	at := off
	for _, f := range p.fragments {
		if f.start > at || at == end {
			break
		}
		if f.start+int64(len(f.data)) <= at {
			continue
		}
		length := min(end-at, f.start+int64(len(f.data))-at)
		copy(b[at-off:], f.data[at-f.start:at-f.start+length])
		at += length
	}
	return b
}

func (p *pendingStore) discard(start, end int64) {
	out := make([]fragment, 0, len(p.fragments))
	for _, f := range p.fragments {
		fend := f.start + int64(len(f.data))
		if f.start >= end || fend <= start {
			out = append(out, f)
			continue
		}
		p.bytes -= len(f.data)
		if f.start < start {
			b := append([]byte(nil), f.data[:start-f.start]...)
			out = append(out, fragment{f.start, b, f.updated})
			p.bytes += len(b)
		}
		if fend > end {
			b := append([]byte(nil), f.data[end-f.start:]...)
			out = append(out, fragment{end, b, f.updated})
			p.bytes += len(b)
		}
	}
	p.fragments = out
	if len(p.fragments) > maxPendingFragments {
		p.room(0, Range{})
	}
}

func (x *Extractor) PendingStats() PendingStats {
	p := &x.fragments
	return PendingStats{Bytes: p.bytes, PeakBytes: p.peak, Fragments: len(p.fragments), EvictedFragments: p.evicted, ExpiredFragments: p.expired, LimitBytes: maxPendingBytes, TTLSeconds: int(pendingTTL / time.Second), HeaderCandidates: len(x.candidates)}
}

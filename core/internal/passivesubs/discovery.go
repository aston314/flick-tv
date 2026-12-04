package passivesubs

import "bytes"

var clusterID = []byte{0x1f, 0x43, 0xb6, 0x75}

func (x *Extractor) candidate(s *snapshotReader, at int64, prefix []byte) bool {
	if current, exists := x.clusters[at]; exists && !current.rescan {
		return true
	}
	if _, exists := x.candidates[at]; !exists {
		if len(x.candidates) >= 128 {
			return false
		}
		x.candidates[at] = x.fragments.now()
	}
	prefix = prefix[:min(len(prefix), 12)]
	if e, err := decode(prefix, at, s.size); err == nil {
		prefix = prefix[:e.data-at]
	}
	if !x.fragments.add(at, prefix, Range{at, min(at+12, s.size)}) {
		return false
	}
	return x.resolveCandidate(s, at)
}

func (x *Extractor) resolveCandidate(s *snapshotReader, at int64) bool {
	before := x.fragments.updates
	e, err := s.header(at, s.size)
	if err == nil {
		if e.id == idCluster && !x.addCluster(at, e) {
			return false
		}
		delete(x.candidates, at)
		return true
	}
	if err == errInvalid {
		delete(x.candidates, at)
		return true
	}
	if x.fragments.updates > before {
		x.candidates[at] = x.fragments.now()
	}
	return err != errBudget
}

func (x *Extractor) retryCandidates(s *snapshotReader) {
	for at, updated := range x.candidates {
		if x.fragments.now().Sub(updated) >= pendingTTL {
			delete(x.candidates, at)
			x.discoveryCoverage = nil // allow a later refetch to rediscover this header
			continue
		}
		if !x.resolveCandidate(s, at) {
			break
		}
	}
}

// Discovery coverage only says that bytes have been searched for a Cluster
// signature. It is deliberately separate from parser cursors and fragments.
func (x *Extractor) discover(s *snapshotReader, ranges, newRanges []Range) {
	for _, batch := range [][]Range{newRanges, ranges} {
		for _, r := range subtract(batch, x.discoveryCoverage) {
			for _, available := range ranges {
				if r.Start >= available.Start && r.End <= available.End {
					r.Start = max(available.Start, r.Start-15)
					r.End = min(available.End, r.End+15)
					break
				}
			}
			for at := r.Start; at < r.End; {
				n := min(int64(256<<10), r.End-at)
				b, err := s.read(at, n)
				if err != nil {
					break
				}
				full := false
				consumed := at + n - 15
				for offset := 0; offset < len(b); {
					i := bytes.Index(b[offset:], clusterID)
					if i < 0 {
						break
					}
					i += offset
					absolute := at + int64(i)
					if !x.candidate(s, absolute, b[i:]) {
						full = true
						consumed = min(consumed, absolute)
						break
					}
					offset = i + 4
				}
				// Keep at most three signature bytes if the Cluster ID itself is
				// split at a cache boundary that may disappear before the next poll.
				if !full {
					for tail := 1; tail <= 3 && tail <= len(b); tail++ {
						if bytes.Equal(b[len(b)-tail:], clusterID[:tail]) {
							absolute := at + int64(len(b)-tail)
							if !x.candidate(s, absolute, b[len(b)-tail:]) {
								full = true
								consumed = min(consumed, absolute)
							}
							break
						}
					}
				}
				advance := consumed - at
				if advance <= 0 {
					break
				}
				x.discoveryCoverage = merge(x.discoveryCoverage, Range{at, at + advance})
				if full {
					break
				}
				at += advance
			}
		}
	}
}

package passivesubs

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
	"unicode/utf8"
)

type Track struct {
	ID                      uint64 `json:"id"`
	Language                string `json:"language"`
	Title                   string `json:"title"`
	Codec                   string `json:"codec"`
	Supported               bool   `json:"supported"`
	Reason                  string `json:"reason,omitempty"`
	Private                 string `json:"private,omitempty"`
	kind                    uint64
	scale                   float64
	delay, offset, duration int64
}

type Cue struct {
	ID    string  `json:"id"`
	Track uint64  `json:"track"`
	Start float64 `json:"start"`
	End   float64 `json:"end"`
	Text  string  `json:"text"`
	ASS   string  `json:"ass,omitempty"`
}

type cluster struct {
	start, pos, end            int64
	unknown, timeSet, blockSet bool
	time                       uint64
	pending                    []Cue
}

type Extractor struct {
	Revision            uint64
	Tracks              []Track
	all                 map[uint64]Track
	scale               float64
	metadataAt, segment int64
	gotInfo, gotTracks  bool
	metaRefs            map[uint64]int64
	clusters            map[int64]*cluster
	scanned             []Range
	previous            []Range
	cues                map[string]Cue
	Status              string
	Unsupported         bool
}

func New() *Extractor {
	return &Extractor{scale: 1e6, all: map[uint64]Track{}, metaRefs: map[uint64]int64{}, clusters: map[int64]*cluster{}, cues: map[string]Cue{}, Status: "waiting-header"}
}

func (x *Extractor) info(b []byte) error {
	return each(b, func(id uint64, v []byte) error {
		if id == 0x2ad7b1 {
			n := uintValue(v)
			if n == 0 || n > 1e9 {
				return errInvalid
			}
			x.scale = float64(n)
		}
		return nil
	})
}

func (x *Extractor) tracks(b []byte) error {
	var tracks []Track
	all := map[uint64]Track{}
	err := each(b, func(id uint64, data []byte) error {
		if id != 0xae {
			return nil
		}
		if len(all) >= 64 {
			return errInvalid
		}
		t := Track{Language: "und", scale: 1}
		encoded := false
		err := each(data, func(id uint64, v []byte) error {
			switch id {
			case 0xd7:
				t.ID = uintValue(v)
			case 0x83:
				t.kind = uintValue(v)
			case 0x86:
				t.Codec = string(v)
			case 0x536e:
				t.Title = string(v)
			case 0x22b59c:
				if t.Language == "und" {
					t.Language = string(v)
				}
			case 0x22b59d:
				t.Language = string(v)
			case 0x63a2:
				if len(v) > 256<<10 {
					return errInvalid
				}
				t.Private = string(v)
			case 0x23e383:
				t.duration = int64(uintValue(v))
			case 0x23314f:
				t.scale = floatValue(v)
			case 0x537f:
				t.offset = signedValue(v)
			case 0x56aa:
				t.delay = int64(uintValue(v))
			case 0x6d80:
				encoded = true
			}
			return nil
		})
		if err != nil {
			return err
		}
		if t.ID == 0 || math.IsNaN(t.scale) || math.IsInf(t.scale, 0) || t.scale <= 0 {
			return errInvalid
		}
		if _, ok := all[t.ID]; ok {
			return errInvalid
		}
		switch t.Codec {
		case "S_TEXT/UTF8", "S_TEXT/ASS", "S_TEXT/SSA":
			t.Supported = true
		default:
			t.Reason = "此字幕格式尚不支持缓存抽取"
		}
		if encoded {
			t.Supported = false
			t.Reason = "压缩或加密字幕暂不支持缓存抽取"
		}
		if t.kind != 17 {
			t.Private = ""
		} else {
			tracks = append(tracks, t)
		}
		all[t.ID] = t
		return nil
	})
	if err == nil {
		x.Tracks = tracks
		x.all = all
	}
	return err
}

func (x *Extractor) metadata(s *snapshotReader) error {
	// SeekHead references allow Info/Tracks to be located beyond a large
	// attachment without retaining a fixed-size prefix of video data.
	for _, id := range []uint64{idInfo, idTracks} {
		if (id == idInfo && x.gotInfo) || (id == idTracks && x.gotTracks) {
			continue
		}
		if at, ok := x.metaRefs[id]; ok {
			e, err := s.header(at, s.size)
			if err != nil {
				continue
			}
			if e.id != id || e.end-e.data > 1<<20 {
				return errInvalid
			}
			b, err := s.read(e.data, e.end-e.data)
			if err != nil {
				continue
			}
			if id == idInfo {
				err = x.info(b)
				x.gotInfo = err == nil
			} else {
				err = x.tracks(b)
				x.gotTracks = err == nil
			}
			if err != nil {
				return err
			}
		}
	}
	for steps := 0; steps < 128 && (!x.gotInfo || !x.gotTracks); steps++ {
		e, err := s.header(x.metadataAt, s.size)
		if err != nil {
			return err
		}
		if x.metadataAt == 0 && e.id != idEBML {
			return errInvalid
		}
		switch e.id {
		case idEBML:
			if x.metadataAt != 0 {
				return errInvalid
			}
		case idSegment:
			x.segment = e.data
			x.metadataAt = e.data
			continue
		case idInfo, idTracks, idSeekHead:
			if e.end-e.data > 1<<20 {
				return errInvalid
			}
			b, err := s.read(e.data, e.end-e.data)
			if err != nil {
				return err
			}
			if e.id == idInfo {
				err = x.info(b)
				x.gotInfo = err == nil
			}
			if e.id == idTracks {
				err = x.tracks(b)
				x.gotTracks = err == nil
			}
			if e.id == idSeekHead {
				err = each(b, func(id uint64, v []byte) error {
					if id != 0x4dbb {
						return nil
					}
					var target, position uint64
					if err := each(v, func(id uint64, v []byte) error {
						if id == 0x53ab {
							target = uintValue(v)
						}
						if id == 0x53ac {
							position = uintValue(v)
						}
						return nil
					}); err != nil {
						return err
					}
					if position < uint64(s.size-x.segment) {
						x.metaRefs[target] = x.segment + int64(position)
					}
					return nil
				})
			}
			if err != nil {
				return err
			}
		case idCluster:
			x.gotInfo = true // TimestampScale has a specified default.
			if !x.gotTracks {
				return ErrMiss
			}
			x.addCluster(x.metadataAt, e)
			return nil
		}
		if e.unknown {
			return errInvalid
		}
		x.metadataAt = e.end
	}
	if !x.gotInfo || !x.gotTracks {
		return ErrMiss
	}
	return nil
}

var assTags = regexp.MustCompile(`\{[^}]*\}|<[^>]*>`)

func plain(s string) string {
	s = assTags.ReplaceAllString(s, "")
	s = strings.NewReplacer(`\N`, "\n", `\n`, "\n", `\h`, " ", "\r", "").Replace(s)
	return strings.TrimSpace(s)
}

func (x *Extractor) block(data []byte, duration int64, timestamp uint64, offset int64) (Cue, bool, error) {
	id, n, err := vint(data, false)
	if err != nil || len(data) < n+3 {
		return Cue{}, false, errInvalid
	}
	t, ok := x.all[id]
	if !ok {
		return Cue{}, false, errInvalid
	}
	flags := data[n+2]
	// Text subtitle lacing is not silently interpreted as a single cue.
	if flags&0x06 != 0 {
		if t.kind == 17 {
			return Cue{}, false, nil
		}
		return Cue{}, true, nil
	}
	if t.kind != 17 || !t.Supported {
		return Cue{}, true, nil
	}
	rel := int16(binary.BigEndian.Uint16(data[n : n+2]))
	start := ((float64(timestamp)+float64(rel)*t.scale)*x.scale + float64(t.offset) - float64(t.delay)) / 1e9
	seconds := float64(t.duration) / 1e9
	if duration >= 0 {
		seconds = float64(duration) * x.scale * t.scale / 1e9
	}
	if seconds <= 0 || math.IsInf(seconds, 0) || seconds > 24*3600 || start < -3600 || start > 1e9 {
		return Cue{}, true, nil
	}
	payload := data[n+3:]
	if len(payload) > 64<<10 || !utf8.Valid(payload) {
		return Cue{}, true, nil
	}
	raw := string(payload)
	text := raw
	ass := ""
	if t.Codec == "S_TEXT/ASS" || t.Codec == "S_TEXT/SSA" {
		fields := strings.SplitN(raw, ",", 9)
		if len(fields) != 9 {
			return Cue{}, true, nil
		}
		text = fields[8]
		ass = raw
	}
	text = plain(text)
	if text == "" {
		return Cue{}, true, nil
	}
	return Cue{ID: fmt.Sprintf("%d:%d", id, offset), Track: id, Start: math.Max(0, start), End: start + seconds, Text: text, ASS: ass}, true, nil
}

func (x *Extractor) addCluster(at int64, e element) bool {
	if _, ok := x.clusters[at]; ok {
		return true
	}
	if len(x.clusters) < 128 {
		x.clusters[at] = &cluster{start: at, pos: e.data, end: e.end, unknown: e.unknown}
		return true
	}
	return false
}

func segmentElement(id uint64) bool {
	switch id {
	case idCluster, idCues, idInfo, idTracks, idSeekHead, 0x1941a469, 0x1254c367, 0x1043a770:
		return true
	}
	return false
}

func (x *Extractor) parseCluster(s *snapshotReader, c *cluster) (bool, error) {
	for step := 0; step < 4096 && c.pos < c.end; step++ {
		e, err := s.header(c.pos, c.end)
		if err != nil {
			return false, err
		}
		if c.unknown && segmentElement(e.id) {
			return true, nil
		}
		if e.unknown {
			return false, errInvalid
		}
		var cue Cue
		var valid bool
		switch e.id {
		case 0xe7:
			if c.timeSet || e.end-e.data > 8 {
				return false, errInvalid
			}
			b, err := s.read(e.data, e.end-e.data)
			if err != nil {
				return false, err
			}
			c.time = uintValue(b)
			c.timeSet = true
		case 0xa3, 0xa0:
			if !c.timeSet {
				return false, errInvalid
			}
			// Video and audio payloads are skipped by their EBML lengths. Only
			// text blocks/groups are copied, never a second demux media stream.
			if e.id == 0xa3 {
				prefix, err := s.read(e.data, min(e.end-e.data, 12))
				if err != nil {
					return false, err
				}
				id, _, err := vint(prefix, false)
				if err != nil {
					return false, errInvalid
				}
				t, ok := x.all[id]
				if !ok {
					return false, errInvalid
				}
				if t.kind != 17 || !t.Supported {
					valid = true
					break
				}
			}
			if e.end-e.data > 128<<10 {
				break
			}
			b, err := s.read(e.data, e.end-e.data)
			if err != nil {
				return false, err
			}
			if e.id == 0xa3 {
				cue, valid, err = x.block(b, -1, c.time, c.pos)
			} else {
				var block []byte
				duration := int64(-1)
				err = each(b, func(id uint64, v []byte) error {
					if id == 0xa1 {
						block = v
					}
					if id == 0x9b {
						duration = int64(uintValue(v))
					}
					return nil
				})
				if err == nil && block != nil {
					cue, valid, err = x.block(block, duration, c.time, c.pos)
				}
			}
			if err != nil {
				return false, err
			}
		case 0xec, 0xbf, 0xa7, 0xab, 0x5854: // Void, CRC, Position, PrevSize, SilentTracks
		default:
			return false, errInvalid
		}
		if valid {
			c.blockSet = true
		}
		if cue.ID != "" {
			c.pending = append(c.pending, cue)
		}
		if c.timeSet && c.blockSet {
			for _, cue := range c.pending {
				if _, exists := x.cues[cue.ID]; !exists {
					x.Revision++
				}
				x.cues[cue.ID] = cue
			}
			c.pending = nil
		}
		c.pos = e.end
		if len(x.cues) > 6000 {
			return false, errBudget
		}
	}
	return c.pos >= c.end, nil
}

// Scan keeps structural cursors across missing spans. Byte-range subtraction
// is used only for discovering Cluster boundaries, not for declaring partially
// parsed subtitle blocks consumed. No media bytes survive this call.
func (x *Extractor) Scan(size int64, ranges []Range, read ReadFunc, position float64) {
	if x.Unsupported {
		return
	}
	s := &snapshotReader{size: size, ranges: ranges, source: read, budget: 4 << 20}
	if !x.gotTracks || !x.gotInfo {
		err := x.metadata(s)
		if err == errInvalid {
			x.Status = "unsupported-container"
			x.Unsupported = true
			return
		}
		if err != nil {
			x.Status = "waiting-header"
			return
		}
	}
	x.Status = "ready"
	// Prefer newly arrived seek ranges before unfinished old clusters.
	newRanges := subtract(ranges, x.previous)
	x.previous = append(x.previous[:0], ranges...)
	remaining := s.budget
	s.budget = min(s.budget, 1<<20)
	discoveryBudget := s.budget
	for _, batch := range [][]Range{newRanges, ranges} {
		for _, r := range subtract(batch, x.scanned) {
			// Difference boundaries are not EBML boundaries. Include neighbours
			// from the same verified span so IDs/sizes split across polls survive.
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
					i := bytes.Index(b[offset:], []byte{0x1f, 0x43, 0xb6, 0x75})
					if i < 0 {
						break
					}
					i += offset
					absolute := at + int64(i)
					e, err := s.header(absolute, size)
					if err == nil && e.id == idCluster {
						if !x.addCluster(absolute, e) {
							full = true
							consumed = min(consumed, absolute)
							break
						}
					}
					offset = i + 4
				}
				// Retest the last 15 bytes once neighbours arrive: the EBML ID
				// or its size may straddle this snapshot/read boundary.
				advance := consumed - at
				if advance <= 0 {
					break
				}
				x.scanned = merge(x.scanned, Range{at, at + advance})
				if full {
					break
				}
				at += advance
			}
		}
	}
	s.budget = remaining - (discoveryBudget - s.budget)
	starts := make([]int64, 0, len(x.clusters))
	for at := range x.clusters {
		starts = append(starts, at)
	}
	sort.Slice(starts, func(i, j int) bool {
		a, b := x.clusters[starts[i]], x.clusters[starts[j]]
		an, bn := covered(newRanges, a.pos, 1), covered(newRanges, b.pos, 1)
		if an != bn {
			return an
		}
		if a.timeSet && b.timeSet {
			return math.Abs(float64(a.time)*x.scale/1e9-position) < math.Abs(float64(b.time)*x.scale/1e9-position)
		}
		return starts[i] > starts[j]
	})
	seen := map[int64]bool{}
	for _, at := range starts {
		seen[at] = true
	}
	for i := 0; i < len(starts) && i < 512; i++ {
		at := starts[i]
		c := x.clusters[at]
		if c == nil {
			continue
		}
		done, err := x.parseCluster(s, c)
		if done || err == errInvalid {
			delete(x.clusters, at)
		}
		if done && !c.unknown && c.end < s.size {
			// A known Cluster boundary gives a trustworthy next anchor without
			// scanning the intervening video payload for magic bytes.
			next, err := s.header(c.end, s.size)
			if err == nil && next.id == idCluster && !seen[c.end] {
				x.addCluster(c.end, next)
				starts = append(starts, c.end)
				seen[c.end] = true
			}
		}
		if err == errBudget {
			break
		}
	}
	// Bound long sessions, malformed inputs and repeated seeks.
	if len(x.scanned) > 2048 {
		x.scanned = nil
	}
	textBytes := 0
	for _, c := range x.cues {
		textBytes += len(c.Text) + len(c.ASS)
	}
	if len(x.cues) > 3000 || textBytes > 4<<20 {
		cues := x.Cues(0)
		sort.Slice(cues, func(i, j int) bool { return math.Abs(cues[i].Start-position) < math.Abs(cues[j].Start-position) })
		x.cues = map[string]Cue{}
		textBytes = 0
		for i, c := range cues {
			if i >= 3000 || textBytes+len(c.Text)+len(c.ASS) > 4<<20 {
				break
			}
			x.cues[c.ID] = c
			textBytes += len(c.Text) + len(c.ASS)
		}
		x.scanned = nil // evicted cues may be extracted again on a backward seek
		x.Revision++
	}
	if len(x.clusters) > 96 {
		dropped := false
		for _, at := range starts {
			c, ok := x.clusters[at]
			if ok && !covered(ranges, c.pos, 1) {
				delete(x.clusters, at)
				dropped = true
			}
		}
		if dropped {
			x.scanned = nil
		}
	}
}

func (x *Extractor) Cues(track uint64) []Cue {
	cues := []Cue{}
	for _, c := range x.cues {
		if track == 0 || c.Track == track {
			cues = append(cues, c)
		}
	}
	sort.Slice(cues, func(i, j int) bool {
		if cues[i].Start == cues[j].Start {
			return cues[i].ID < cues[j].ID
		}
		return cues[i].Start < cues[j].Start
	})
	return cues
}

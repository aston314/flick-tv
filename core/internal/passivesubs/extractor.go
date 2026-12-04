package passivesubs

import (
	"encoding/binary"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"tv.flick.local/core/internal/subtitlemeta"
)

type Track struct {
	subtitlemeta.Metadata
	ID                        uint64 `json:"id"`
	UID                       string `json:"track_uid,omitempty"`
	Language                  string `json:"language"`
	Title                     string `json:"title"`
	Codec                     string `json:"codec"`
	Supported                 bool   `json:"supported"`
	SampleState               string `json:"sample_state,omitempty"`
	Reason                    string `json:"reason,omitempty"`
	Private                   string `json:"private,omitempty"`
	kind                      uint64
	scale                     float64
	delay, offset, duration   int64
	bcp47, legacy             string
	defaultTrack, forced, sdh bool
	evidence                  subtitlemeta.LanguageEvidence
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
	readyCues                  []Cue
	group                      *blockGroup
	current                    *element
	updated                    time.Time
	rescan                     bool
}

type blockGroup struct {
	pos, end int64
	block    *element
	duration int64
	valid    bool
	skipped  bool
	current  *element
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
	discoveryCoverage   []Range
	previous            []Range
	fragments           pendingStore
	candidates          map[int64]time.Time
	cues                map[string]Cue
	Status              string
	Unsupported         bool
	selected            uint64
	selectionSet        bool
	probes              map[uint64]*subtitlemeta.LanguageProbe
	tagged              map[uint64]trackTags
}

func New() *Extractor {
	return &Extractor{scale: 1e6, all: map[uint64]Track{}, metaRefs: map[uint64]int64{}, clusters: map[int64]*cluster{}, candidates: map[int64]time.Time{}, cues: map[string]Cue{}, Status: "waiting-header"}
}

// SelectTrack reserves the bounded cue timeline for the track being played.
// Other tracks still pass through language sampling, without storing thousands
// of unused captions or repeatedly evicting the selected track's ahead cues.
// Zero is inventory-only. Standalone Scan callers retain the all-track mode.
func (x *Extractor) SelectTrack(track uint64) bool {
	if x.selectionSet && x.selected == track {
		return false
	}
	x.selected, x.selectionSet = track, true
	for _, c := range x.clusters {
		c.rescan = true
	}
	for id, cue := range x.cues {
		if cue.Track != track {
			delete(x.cues, id)
		}
	}
	// A changed selection can re-extract its own text from verified cache only.
	x.discoveryCoverage = nil
	x.Revision++
	return true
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
		t := Track{Language: "und", scale: 1, defaultTrack: true}
		encoded := false
		err := each(data, func(id uint64, v []byte) error {
			switch id {
			case 0xd7:
				t.ID = uintValue(v)
			case 0x73c5:
				t.UID = fmt.Sprint(uintValue(v))
			case 0x83:
				t.kind = uintValue(v)
			case 0x86:
				t.Codec = string(v)
			case 0x536e:
				t.Title = string(v)
			case 0x22b59c:
				t.legacy = string(v)
			case 0x22b59d:
				t.bcp47 = string(v)
			case 0x88:
				t.defaultTrack = uintValue(v) != 0
			case 0x55aa:
				t.forced = uintValue(v) != 0
			case 0x55ab:
				t.sdh = uintValue(v) != 0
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
		t.Language = subtitlemeta.Normalize(t.bcp47, t.legacy, t.Title, "zh-Hans").BCP47
		if t.kind == 17 && (t.Codec == "S_TEXT/ASS" || t.Codec == "S_TEXT/SSA") {
			t.Title = scriptTitle(t.Private, t.Title)
			t.Language = subtitlemeta.Normalize(t.bcp47, t.legacy, t.Title, "zh-Hans").BCP47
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
		x.Tracks = x.TrackList("zh-Hans")
		x.all = all
	}
	return err
}

// TrackList changes presentation only; original Matroska IDs and parser state
// remain independent of UI locale, sorting and duplicate labels.
func (x *Extractor) TrackList(locale string) []Track {
	inputs := make([]subtitlemeta.Input, 0, len(x.Tracks))
	byID := map[uint64]Track{}
	for _, t := range x.Tracks {
		legacy := t.legacy
		bcp47 := t.bcp47
		if legacy == "" && t.bcp47 == "" {
			legacy = t.Language
		}
		if hint, ok := x.tagged[t.ID]; ok {
			if t.Title == "" {
				t.Title = hint.title
			}
			if subtitlemeta.Normalize(t.bcp47, legacy, t.Title, locale).BCP47 == "und" && hint.language != "" {
				legacy = hint.language
				bcp47 = ""
			}
		}
		evidence := t.evidence
		if p := x.probes[t.ID]; p != nil {
			evidence = p.Evidence
		}
		inputs = append(inputs, subtitlemeta.Input{ID: t.ID, BCP47: bcp47, Language: legacy, Title: t.Title, Codec: t.Codec, Default: t.defaultTrack, Forced: t.forced, SDH: t.sdh, Evidence: evidence})
		byID[t.ID] = t
	}
	out := make([]Track, 0, len(inputs))
	for _, meta := range subtitlemeta.List(inputs, locale) {
		t := byID[meta.TrackID]
		t.Metadata = meta
		t.Language = meta.LangBCP47
		if t.Supported && subtitlemeta.Normalize(t.bcp47, t.legacy, t.Title, locale).BCP47 == "und" {
			t.SampleState = "waiting"
			if meta.SampleLine != "" {
				t.SampleState = "sampling"
			}
			if meta.LanguageSource == "content" {
				t.SampleState = "identified"
			}
		}
		out = append(out, t)
	}
	return out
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
			b, err := s.retained(e.data, e.end-e.data)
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
			s.pending.discard(at, e.end)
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
			s.pending.discard(x.metadataAt, e.data)
			x.segment = e.data
			x.metadataAt = e.data
			continue
		case idInfo, idTracks, idSeekHead:
			if e.end-e.data > 1<<20 {
				return errInvalid
			}
			b, err := s.retained(e.data, e.end-e.data)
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
		s.pending.discard(x.metadataAt, e.end)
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
	if current, ok := x.clusters[at]; ok {
		if current.rescan {
			*current = cluster{start: at, pos: e.data, end: e.end, unknown: e.unknown, updated: x.fragments.now()}
		}
		return true
	}
	if len(x.clusters) < 128 {
		x.clusters[at] = &cluster{start: at, pos: e.data, end: e.end, unknown: e.unknown, updated: x.fragments.now()}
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

// readBlock copies payload only after the track prefix identifies a supported
// subtitle. Audio/video blocks are skipped by their declared EBML size.
func (x *Extractor) readBlock(s *snapshotReader, e element) ([]byte, bool, error) {
	prefix, err := s.retained(e.data, min(e.end-e.data, 1))
	if err == nil && len(prefix) == 0 {
		return nil, false, errInvalid
	}
	if err != nil {
		return nil, false, err
	}
	headerSize := vintLength(prefix[0], false) + 3
	if headerSize == 3 || int64(headerSize) > e.end-e.data {
		return nil, false, errInvalid
	}
	prefix, err = s.retained(e.data, int64(headerSize))
	id, n, vintErr := vint(prefix, false)
	if vintErr != nil {
		if err != nil {
			return nil, false, err
		}
		return nil, false, vintErr
	}
	if len(prefix) < n+3 {
		if err != nil {
			return nil, false, err
		}
		return nil, false, ErrMiss
	}
	t, ok := x.all[id]
	if !ok {
		return nil, false, errInvalid
	}
	if t.kind != 17 || !t.Supported {
		return nil, true, nil
	}
	if x.selectionSet && id != x.selected {
		probe := x.probes[id]
		if t.Language != "und" || (probe != nil && !probe.Evidence.CanRefine()) {
			return nil, true, nil
		}
	}
	if e.end-e.data > 128<<10 {
		return nil, true, nil
	}
	block, err := s.retained(e.data, e.end-e.data)
	return block, true, err
}

func (x *Extractor) parseGroup(s *snapshotReader, c *cluster, e element) (Cue, bool, error) {
	if c.group == nil {
		c.group = &blockGroup{pos: e.data, end: e.end, duration: -1}
	}
	g := c.group
	for steps := 0; steps < 4096 && g.pos < g.end; steps++ {
		if g.current == nil {
			child, err := s.header(g.pos, g.end)
			if err != nil {
				return Cue{}, false, err
			}
			if child.unknown {
				return Cue{}, false, errInvalid
			}
			g.current = &child
		}
		child := *g.current
		switch child.id {
		case 0xa1:
			if g.block != nil && g.block.data != child.data {
				return Cue{}, false, errInvalid
			}
			copy := child
			g.block = &copy
			block, valid, err := x.readBlock(s, child)
			if err != nil && err != ErrMiss && err != errBudget {
				return Cue{}, false, err
			}
			g.valid = g.valid || valid
			g.skipped = err == nil && valid && block == nil
			// Keep supported subtitle payload until duration/other group metadata has
			// arrived. Video/audio data was never retained in the first place.
			s.pending.discard(g.pos, child.data)
		case 0x9b:
			if child.end-child.data > 8 {
				return Cue{}, false, errInvalid
			}
			b, err := s.retained(child.data, child.end-child.data)
			if err != nil {
				return Cue{}, false, err
			}
			g.duration = int64(uintValue(b))
			s.pending.discard(g.pos, child.end)
		default:
			s.pending.discard(g.pos, child.end)
		}
		g.pos = child.end
		g.current = nil
	}
	if g.pos < g.end {
		return Cue{}, false, errBudget
	}
	if g.block == nil || g.skipped {
		return Cue{}, g.valid, nil
	}
	b, valid, err := x.readBlock(s, *g.block)
	if err != nil {
		return Cue{}, false, err
	}
	if b == nil {
		return Cue{}, valid, nil
	}
	return x.block(b, g.duration, c.time, c.pos)
}

func (x *Extractor) parseCluster(s *snapshotReader, c *cluster) (bool, error) {
	for step := 0; step < 4096 && c.pos < c.end; step++ {
		if c.current == nil {
			e, err := s.header(c.pos, c.end)
			if err != nil {
				return false, err
			}
			c.current = &e
		}
		e := *c.current
		if c.unknown && segmentElement(e.id) {
			return true, nil
		}
		if e.unknown {
			return false, errInvalid
		}
		var cue Cue
		var valid bool
		var err error
		switch e.id {
		case 0xe7:
			if c.timeSet || e.end-e.data > 8 {
				return false, errInvalid
			}
			b, err := s.retained(e.data, e.end-e.data)
			if err != nil {
				return false, err
			}
			c.time = uintValue(b)
			c.timeSet = true
		case 0xa3, 0xa0:
			if !c.timeSet {
				return false, errInvalid
			}
			if e.id == 0xa3 {
				var b []byte
				b, valid, err = x.readBlock(s, e)
				if err == nil && b != nil {
					cue, valid, err = x.block(b, -1, c.time, c.pos)
				}
			} else {
				cue, valid, err = x.parseGroup(s, c, e)
			}
			if err != nil {
				return false, err
			}
		case 0xec, 0xbf, 0xa7, 0xab, 0x5854:
		default:
			return false, errInvalid
		}
		if valid {
			c.blockSet = true
		}
		if cue.ID != "" {
			c.readyCues = append(c.readyCues, cue)
		}
		if c.timeSet && c.blockSet {
			for _, cue := range c.readyCues {
				if x.selectionSet && cue.Track != x.selected {
					x.observeLanguage(cue)
					continue
				}
				if _, exists := x.cues[cue.ID]; !exists {
					x.Revision++
					x.observeLanguage(cue)
				}
				x.cues[cue.ID] = cue
			}
			c.readyCues = nil
		}
		s.pending.discard(c.pos, e.end)
		c.pos = e.end
		c.current = nil
		c.group = nil
		if len(x.cues) > 6000 {
			return false, errBudget
		}
	}
	return c.pos >= c.end, nil
}

// Scan keeps structural cursors across missing spans. Byte-range subtraction
// is used only for discovering Cluster boundaries, not for declaring partially
// parsed subtitle blocks consumed. Only explicitly requested small unfinished
// headers, metadata and text blocks may survive in the bounded fragment store.
func (x *Extractor) Scan(size int64, ranges []Range, read ReadFunc, position float64) {
	if x.Unsupported {
		return
	}
	x.fragments.expire()
	for at, c := range x.clusters {
		if x.fragments.now().Sub(c.updated) >= pendingTTL {
			delete(x.clusters, at)
			x.discoveryCoverage = nil
		}
	}
	s := &snapshotReader{size: size, ranges: ranges, source: read, budget: 4 << 20, pending: &x.fragments}
	if !x.gotTracks || !x.gotInfo {
		err := x.metadata(s)
		if err == errInvalid {
			x.Status = "unsupported-container"
			x.Unsupported = true
			x.fragments.discard(0, size)
			clear(x.clusters)
			clear(x.candidates)
			return
		}
		if err != nil {
			x.Status = "waiting-header"
			return
		}
	}
	x.Status = "ready"
	x.cachedTags(s)
	// Prefer newly arrived seek ranges before unfinished old clusters.
	newRanges := subtract(ranges, x.previous)
	x.previous = append(x.previous[:0], ranges...)
	remaining := s.budget
	s.budget = min(s.budget, 1<<20)
	discoveryBudget := s.budget
	x.retryCandidates(s)
	x.discover(s, ranges, newRanges)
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
		previous, updates := c.pos, x.fragments.updates
		groupPos := int64(-1)
		if c.group != nil {
			groupPos = c.group.pos
		}
		done, err := x.parseCluster(s, c)
		if c.pos != previous || x.fragments.updates != updates || (c.group != nil && c.group.pos != groupPos) {
			c.updated = x.fragments.now()
		}
		if done || err == errInvalid {
			delete(x.clusters, at)
		}
		nextAt := c.end
		if c.unknown {
			nextAt = c.pos
		}
		if done {
			x.fragments.discard(c.start, nextAt)
		}
		if done && nextAt < s.size {
			// A known Cluster boundary gives a trustworthy next anchor without
			// scanning the intervening video payload for magic bytes.
			next, err := s.header(nextAt, s.size)
			if err == nil && next.id == idCluster && !seen[nextAt] {
				x.addCluster(nextAt, next)
				starts = append(starts, nextAt)
				seen[nextAt] = true
			}
		}
		if err == errBudget {
			break
		}
	}
	// Bound long sessions, malformed inputs and repeated seeks.
	if len(x.discoveryCoverage) > 2048 {
		x.discoveryCoverage = nil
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
		x.discoveryCoverage = nil // evicted cues may be extracted again on a backward seek
		x.Revision++
	}
	if len(x.clusters) > 96 {
		dropped := false
		for _, at := range starts {
			c, ok := x.clusters[at]
			if ok && c.current == nil && !covered(ranges, c.pos, 1) && len(x.fragments.prefix(c.pos, 1)) == 0 {
				delete(x.clusters, at)
				dropped = true
			}
		}
		if dropped {
			x.discoveryCoverage = nil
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

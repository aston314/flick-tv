package passivesubs

import (
	"fmt"
	"strings"

	"tv.flick.local/core/internal/subtitlemeta"
)

// UID is returned as a decimal string to avoid JavaScript's 53-bit limit.
func languageKey(t Track) string {
	return fmt.Sprintf("%s:%d:%s", t.UID, t.ID, t.Codec)
}

func (x *Extractor) observeLanguage(c Cue) {
	t := x.all[c.Track]
	if !t.Supported || t.Language != "und" {
		return
	}
	if x.probes == nil {
		x.probes = map[uint64]*subtitlemeta.LanguageProbe{}
	}
	p := x.probes[c.Track]
	if p == nil {
		p = &subtitlemeta.LanguageProbe{Evidence: t.evidence}
		x.probes[c.Track] = p
	}
	if p.Add(c.Text) {
		x.Revision++
	}
}

// Hints are scoped by the server to torrent hash + file. A changed container
// track number, UID or codec cannot inherit a different track's detection.
func (x *Extractor) LanguageHints() map[string]subtitlemeta.LanguageEvidence {
	hints := map[string]subtitlemeta.LanguageEvidence{}
	for _, t := range x.Tracks {
		e := t.evidence
		if p := x.probes[t.ID]; p != nil {
			e = p.Evidence
		}
		if e.Preview != "" {
			hints[languageKey(t)] = e
		}
	}
	return hints
}

func (x *Extractor) RestoreLanguageHints(hints map[string]subtitlemeta.LanguageEvidence) {
	for i := range x.Tracks {
		t := &x.Tracks[i]
		e, ok := hints[languageKey(*t)]
		if !ok || !t.Supported || x.all[t.ID].Language != "und" || len(e.Preview) > 512 {
			continue
		}
		if e.BCP47 != "" && (e.Confidence < .9 || e.Confidence > 1 || subtitlemeta.Normalize(e.BCP47, "", "", "").BCP47 == "und") {
			continue
		}
		if p := x.probes[t.ID]; p != nil {
			if !p.Evidence.CanRefine() || p.Evidence.BCP47 == "zh" && e.BCP47 == "zh" {
				continue
			}
			if e.BCP47 != "" {
				p.Evidence = e
				x.Revision++
			}
			continue
		}
		if t.evidence != e {
			t.evidence = e
			if x.probes == nil {
				x.probes = map[uint64]*subtitlemeta.LanguageProbe{}
			}
			x.probes[t.ID] = &subtitlemeta.LanguageProbe{Evidence: e}
			x.Revision++
		}
	}
}

// Script Info Title is explicit metadata; a font name cannot identify language.
func scriptTitle(private, title string) string {
	if title != "" {
		return title
	}
	inInfo := false
	for _, line := range strings.Split(private, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "[") {
			inInfo = strings.EqualFold(line, "[Script Info]")
			continue
		}
		if inInfo {
			key, value, ok := strings.Cut(line, ":")
			if ok && strings.EqualFold(strings.TrimSpace(key), "Title") {
				return strings.TrimSpace(value)
			}
		}
	}
	return ""
}

type trackTags struct{ language, title string }

// Read only a SeekHead-referenced, fully cached Tags element. Never search or
// request the file tail, and do not pin missing Tags bytes in the fragment cache.
func (x *Extractor) cachedTags(s *snapshotReader) {
	if x.tagged != nil {
		return
	}
	at, ok := x.metaRefs[0x1254c367]
	if !ok {
		return
	}
	e, err := s.header(at, s.size)
	if err != nil || e.id != 0x1254c367 || e.end-e.data > 256<<10 || !covered(s.ranges, e.data, e.end-e.data) {
		return
	}
	b, err := s.read(e.data, e.end-e.data)
	if err != nil {
		return
	}
	tags := map[uint64]trackTags{}
	if each(b, func(id uint64, v []byte) error {
		if id != 0x7373 {
			return nil
		}
		var uids []uint64
		var hint trackTags
		err := each(v, func(id uint64, v []byte) error {
			if id == 0x63c0 {
				return each(v, func(id uint64, v []byte) error {
					if id == 0x63c5 && len(uids) < 64 {
						uids = append(uids, uintValue(v))
					}
					return nil
				})
			}
			if id == 0x67c8 {
				var name, value string
				if err := each(v, func(id uint64, v []byte) error {
					if id == 0x45a3 {
						name = strings.ToUpper(strings.TrimSpace(string(v)))
					}
					if id == 0x4487 && len(v) <= 2048 {
						value = strings.TrimSpace(string(v))
					}
					return nil
				}); err != nil {
					return err
				}
				switch name {
				case "LANGUAGE", "LANGUAGE_IETF", "LANGUAGE_BCP47":
					hint.language = value
				case "TITLE":
					hint.title = value
				}
			}
			return nil
		})
		for _, uid := range uids {
			for _, t := range x.Tracks {
				if t.UID == fmt.Sprint(uid) && uid != 0 {
					old := tags[t.ID]
					if hint.language != "" {
						old.language = hint.language
					}
					if hint.title != "" {
						old.title = hint.title
					}
					tags[t.ID] = old
				}
			}
		}
		return err
	}) == nil {
		x.tagged = tags
		x.Revision++
	}
}

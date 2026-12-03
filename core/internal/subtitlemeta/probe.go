package subtitlemeta

import (
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/abadojack/whatlanggo"
)

// LanguageEvidence is a hint, never a replacement for authored container tags.
// It contains only bounded subtitle text, not copied media bytes.
type LanguageEvidence struct {
	BCP47      string  `json:"bcp47,omitempty"`
	Confidence float64 `json:"confidence,omitempty"`
	Preview    string  `json:"preview,omitempty"`
	SDH        bool    `json:"sdh_suspected,omitempty"`
}

type LanguageProbe struct {
	Evidence LanguageEvidence
	lines    []string
	seen     map[string]bool
}

var probeMarkup = regexp.MustCompile(`\{[^}]*\}|<[^>]*>|https?://\S+`)
var soundDescription = regexp.MustCompile(`(?i)\[(?:music|laugh\w*|sigh\w*|gasp\w*|door\w*|phone\w*|ring\w*|scream\w*|sobb\w*|cry\w*|footstep\w*|applause|silence|inaudible|speaking [a-z]+)[^]]*\]|[♪♫]|[【\[][^】\]]*(?:音乐|音樂|笑声|笑聲|叹气|嘆氣|脚步|腳步|铃声|鈴聲)[^】\]]*[】\]]`)

// This is a candidate set, not a promise that every script denotes one language.
// Keep close neighbours (e.g. Hindi/Marathi, Arabic/Persian/Urdu) in competition.
var probeOptions = func() whatlanggo.Options {
	langs := []whatlanggo.Lang{
		whatlanggo.Eng, whatlanggo.Fra, whatlanggo.Deu, whatlanggo.Spa, whatlanggo.Por,
		whatlanggo.Ita, whatlanggo.Nld, whatlanggo.Dan, whatlanggo.Swe, whatlanggo.Fin,
		whatlanggo.Nob, whatlanggo.Nno, whatlanggo.Pol, whatlanggo.Ces, whatlanggo.Slv,
		whatlanggo.Hrv, whatlanggo.Srp, whatlanggo.Ron, whatlanggo.Hun, whatlanggo.Tur,
		whatlanggo.Rus, whatlanggo.Ukr, whatlanggo.Bul, whatlanggo.Mkd, whatlanggo.Bel,
		whatlanggo.Ell, whatlanggo.Arb, whatlanggo.Pes, whatlanggo.Urd, whatlanggo.Heb,
		whatlanggo.Ydd, whatlanggo.Hin, whatlanggo.Mar, whatlanggo.Nep, whatlanggo.Ben,
		whatlanggo.Tam, whatlanggo.Tel, whatlanggo.Mal, whatlanggo.Tha, whatlanggo.Vie,
		whatlanggo.Ind, whatlanggo.Tgl, whatlanggo.Cmn, whatlanggo.Jpn, whatlanggo.Kor,
		whatlanggo.Lit, whatlanggo.Lav, whatlanggo.Est, whatlanggo.Kat, whatlanggo.Amh,
	}
	whitelist := map[whatlanggo.Lang]bool{}
	for _, l := range langs {
		whitelist[l] = true
	}
	return whatlanggo.Options{Whitelist: whitelist}
}()

func boundedRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	return string([]rune(s)[:n])
}

// Add observes already-extracted cues only. At most eight 160-rune lines are
// retained per track, including unreliable tracks.
func (p *LanguageProbe) Add(text string) bool {
	if p.Evidence.BCP47 != "" || len(p.lines) >= 8 {
		return false
	}
	text = probeMarkup.ReplaceAllString(text, "")
	text = strings.NewReplacer(`\N`, " ", `\n`, " ", `\h`, " ").Replace(text)
	text = boundedRunes(strings.Join(strings.Fields(text), " "), 160)
	letters := 0
	for _, r := range text {
		if unicode.IsLetter(r) {
			letters++
		}
	}
	if letters < 4 {
		return false
	}
	if p.seen == nil {
		p.seen = map[string]bool{}
	}
	if p.seen[text] {
		return false
	}
	before := p.Evidence
	if p.Evidence.Preview == "" {
		p.Evidence.Preview = boundedRunes(text, 80)
	}
	p.seen[text] = true
	p.lines = append(p.lines, text)
	if len(p.lines) >= 5 {
		sdh := 0
		for _, line := range p.lines {
			if soundDescription.MatchString(line) {
				sdh++
			}
		}
		p.Evidence.SDH = sdh >= 2
	}
	if len(p.lines) == 5 || len(p.lines) == 8 {
		count := 0
		for _, r := range strings.Join(p.lines, " ") {
			if unicode.IsLetter(r) {
				count++
			}
		}
		if count >= 120 {
			p.Evidence.BCP47, p.Evidence.Confidence = probeLanguage(p.lines)
		}
	}
	if p.Evidence.BCP47 != "" {
		p.lines, p.seen = nil, nil
	}
	return before != p.Evidence
}

func probeLanguage(lines []string) (string, float64) {
	text := strings.Join(lines, " ")
	han, kana, hangul, total := 0, 0, 0, 0
	simplified, traditional := map[rune]bool{}, map[rune]bool{}
	// Deliberately omit ambiguous forms such as 后/後, 干/乾 and 里/裏.
	const hans = "这们国说没为时会来对个发过学经还让从当应现样见点动实间车边长东关门问听声无开尔"
	const hant = "這們國說沒為時會來對個發過學經還讓從當應現樣見點動實間車邊長東關門問聽聲無開爾"
	for _, r := range text {
		if unicode.IsLetter(r) {
			total++
		}
		if unicode.In(r, unicode.Hiragana, unicode.Katakana) {
			kana++
		}
		if unicode.In(r, unicode.Hangul) {
			hangul++
		}
		if unicode.In(r, unicode.Han) {
			han++
			if strings.ContainsRune(hans, r) {
				simplified[r] = true
			}
			if strings.ContainsRune(hant, r) {
				traditional[r] = true
			}
		}
	}
	if total < 120 {
		return "", 0
	}
	if kana >= 12 && (kana+han)*10 >= total*7 {
		return "ja", .98
	}
	if hangul >= 40 && hangul*10 >= total*7 {
		return "ko", .98
	}
	if han*10 >= total*8 && kana == 0 {
		switch {
		case len(simplified) >= 3 && len(traditional) == 0:
			return "zh-Hans", .97
		case len(traditional) >= 3 && len(simplified) == 0:
			return "zh-Hant", .97
		case len(simplified) >= 3 && len(traditional) >= 3:
			return "zh", .9 // mixed scripts must not imply a preferred script
		}
		return "", 0 // shared Han characters alone do not prove Chinese
	}
	info := whatlanggo.DetectWithOptions(text, probeOptions)
	// whatlanggo maps some scripts directly to one language (for example all
	// Han to Mandarin, or all Georgian script to Georgian). Those are script
	// guesses rather than language evidence, so leave them unnamed.
	switch info.Script {
	case unicode.Latin, unicode.Cyrillic, unicode.Arabic, unicode.Hebrew, unicode.Devanagari:
	default:
		return "", 0
	}
	if !info.IsReliable() || info.Confidence < .9 {
		return "", 0
	}
	code := info.Lang.Iso6391()
	if code == "" || code == "zh" || code == "ja" || code == "ko" {
		return "", 0
	}
	// A confident aggregate alone can hide multilingual or misleading samples.
	// Require independent halves to agree before naming a track.
	mid := len(lines) / 2
	for _, part := range [][]string{lines[:mid], lines[mid:]} {
		vote := whatlanggo.DetectWithOptions(strings.Join(part, " "), probeOptions)
		if vote.Lang != info.Lang || vote.Confidence < .65 {
			return "", 0
		}
	}
	return code, info.Confidence
}

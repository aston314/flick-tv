package subtitlemeta

import (
	"fmt"
	"regexp"
	"sort"
	"strings"
	"unicode"
)

type Input struct {
	ID                            uint64
	BCP47, Language, Title, Codec string
	Default, Forced, SDH          bool
	Evidence                      LanguageEvidence
}

// Metadata supplements the legacy id/language/title/codec fields. Playback
// always uses the original ID; presentation order never changes that identity.
type Metadata struct {
	TrackID            uint64  `json:"track_id"`
	LangBCP47          string  `json:"lang_bcp47"`
	LangName           string  `json:"lang_name"`
	LangNative         string  `json:"lang_native"`
	LangEnglish        string  `json:"lang_english"`
	LangRaw            string  `json:"lang_raw,omitempty"`
	DisplayTitle       string  `json:"display_title"`
	CodecName          string  `json:"codec_name"`
	IsDefault          bool    `json:"is_default"`
	IsForced           bool    `json:"is_forced"`
	IsSDH              bool    `json:"is_sdh"`
	DisplayLabel       string  `json:"display_label"`
	LabelLocale        string  `json:"label_locale"`
	DuplicateIndex     int     `json:"duplicate_index"`
	SortPriority       int     `json:"sort_priority"`
	LanguageSource     string  `json:"language_source,omitempty"`
	LanguageConfidence float64 `json:"language_confidence,omitempty"`
	SampleLine         string  `json:"sample_line,omitempty"`
	SDHSuspected       bool    `json:"sdh_suspected,omitempty"`
}

var (
	sdhMarker     = regexp.MustCompile(`(?i)\bSDH\b|\bhearing[ _-]*impaired\b|\bclosed[ _-]*captions?\b|\bCC\b|听障|聽障`)
	forcedMarker  = regexp.MustCompile(`(?i)\bforced\b|强制|強制`)
	defaultMarker = regexp.MustCompile(`(?i)\bdefault\b|默认|默認`)
)

func CodecName(codec string) string {
	switch strings.ToUpper(strings.TrimSpace(codec)) {
	case "S_TEXT/UTF8", "SUBRIP", "SRT":
		return "SRT"
	case "S_TEXT/ASS", "ASS":
		return "ASS"
	case "S_TEXT/SSA", "SSA":
		return "SSA"
	case "S_HDMV/PGS", "HDMV_PGS_SUBTITLE", "PGS":
		return "PGS"
	case "S_VOBSUB", "DVD_SUBTITLE", "VOBSUB":
		return "VobSub"
	case "DVB_SUBTITLE":
		return "DVB"
	case "S_TEXT/WEBVTT", "WEBVTT", "VTT":
		return "WebVTT"
	case "MOV_TEXT", "TX3G":
		return "mov_text"
	case "":
		return ""
	default:
		return strings.ToUpper(strings.TrimSpace(codec))
	}
}

func titleKey(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsDigit(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, s)
}

func describe(input Input, locale string) Metadata {
	lang := Normalize(input.BCP47, input.Language, input.Title, locale)
	raw := lang.Raw
	inferred := false
	if lang.BCP47 == "und" && input.Evidence.BCP47 != "" && input.Evidence.Confidence >= .9 {
		lang = Normalize(input.Evidence.BCP47, "", "", locale)
		inferred = lang.BCP47 != "und"
	}
	_, labelLocale := Dictionary(locale)
	m := Metadata{TrackID: input.ID, LangBCP47: lang.BCP47, LangName: lang.Name, LangNative: lang.Native, LangEnglish: lang.English, LangRaw: lang.Raw, CodecName: CodecName(input.Codec), IsDefault: input.Default, IsForced: input.Forced || forcedMarker.MatchString(input.Title), IsSDH: input.SDH || sdhMarker.MatchString(input.Title), LabelLocale: labelLocale}
	m.LangRaw = raw
	m.SampleLine = input.Evidence.Preview
	m.SDHSuspected = input.Evidence.SDH && !m.IsSDH
	if inferred {
		m.LanguageSource, m.LanguageConfidence = "content", input.Evidence.Confidence
	}
	title := input.Title
	if m.IsSDH {
		title = sdhMarker.ReplaceAllString(title, "")
	}
	if m.IsForced {
		title = forcedMarker.ReplaceAllString(title, "")
	}
	if m.IsDefault {
		title = defaultMarker.ReplaceAllString(title, "")
	}
	title = strings.Trim(title, " \t\r\n[]()（）【】·-_|/:")
	key := titleKey(title)
	names := []string{lang.Name, lang.Native, lang.English, Normalize(input.BCP47, input.Language, "", "zh-Hans").Name, Normalize(input.BCP47, input.Language, "", "zh-Hant").Name, lang.BCP47, lang.Raw}
	if strings.Contains(lang.BCP47, "Hans") {
		names = append(names, "简体中文", "簡體中文")
	}
	if strings.Contains(lang.BCP47, "Hant") {
		names = append(names, "繁体中文", "繁體中文")
	}
	for _, name := range names {
		if key != "" && key == titleKey(name) {
			title = ""
			break
		}
	}
	if title != "" {
		if titleTag, ok := parse(title); ok && titleTag.String() == lang.BCP47 {
			title = ""
		}
	}
	m.DisplayTitle = title
	tag, _ := parse(lang.BCP47)
	base, _, region := tag.Raw()
	script, confidence := tag.Script()
	switch {
	case base.String() == "zh" && (strings.Contains(lang.BCP47, "Hans") || region.String() != "ZZ") && confidence != 0 && script.String() == "Hans":
		m.SortPriority = 0
	case base.String() == "zh" && (strings.Contains(lang.BCP47, "Hant") || region.String() != "ZZ") && confidence != 0 && script.String() == "Hant":
		m.SortPriority = 1
	case base.String() == "en":
		m.SortPriority = 2
	case m.IsDefault:
		m.SortPriority = 3
	default:
		m.SortPriority = 4
	}
	return m
}

func format(m Metadata) string {
	label := m.LangName
	sourceLabel := m.LangBCP47 == "und" || strings.TrimSpace(label) == ""
	if sourceLabel {
		label = strings.TrimSpace(m.DisplayTitle)
		if label == "" {
			label = strings.TrimSpace(m.LangRaw)
		}
		if label == "" {
			label = trackName(m.LabelLocale, m.TrackID)
		}
	}
	if m.DisplayTitle != "" && !sourceLabel {
		label += " · " + m.DisplayTitle
	}
	if m.LanguageSource == "content" {
		switch m.LabelLocale {
		case "zh-Hans", "zh-Hant":
			label += "（识别）"
		default:
			label += " (detected)"
		}
	}
	if m.DuplicateIndex > 0 {
		label += fmt.Sprintf(" #%d", m.DuplicateIndex)
	}
	defaultName, forcedName := "Default", "Forced"
	switch m.LabelLocale {
	case "zh-Hans":
		defaultName, forcedName = "默认", "强制"
	case "zh-Hant":
		defaultName, forcedName = "默認", "強制"
	case "ja":
		defaultName, forcedName = "既定", "強制"
	case "ko":
		defaultName, forcedName = "기본", "강제"
	case "fr":
		defaultName, forcedName = "Par défaut", "Forcés"
	case "de":
		defaultName, forcedName = "Standard", "Erzwungen"
	case "es":
		defaultName, forcedName = "Predeterminado", "Forzados"
	case "pt":
		defaultName, forcedName = "Padrão", "Forçadas"
	case "ru":
		defaultName, forcedName = "По умолчанию", "Принудительные"
	}
	if m.IsDefault {
		label += " [" + defaultName + "]"
	}
	if m.IsForced {
		label += " [" + forcedName + "]"
	}
	if m.IsSDH {
		label += " [SDH]"
	}
	if m.CodecName != "" {
		label += " [" + m.CodecName + "]"
	}
	return label
}

func trackName(locale string, id uint64) string {
	name := "Subtitle track"
	switch locale {
	case "zh-Hans":
		name = "字幕轨道"
	case "zh-Hant":
		name = "字幕軌道"
	case "ja":
		name = "字幕トラック"
	case "ko":
		name = "자막 트랙"
	case "fr":
		name = "Piste de sous-titres"
	case "de":
		name = "Untertitelspur"
	case "es":
		name = "Pista de subtítulos"
	case "pt":
		name = "Faixa de legendas"
	case "ru":
		name = "Дорожка субтитров"
	}
	return fmt.Sprintf("%s %d", name, id)
}

func List(inputs []Input, locale string) []Metadata {
	items := make([]Metadata, len(inputs))
	counts := map[string]int{}
	for i, input := range inputs {
		items[i] = describe(input, locale)
		items[i].DisplayLabel = format(items[i])
		counts[items[i].DisplayLabel]++
	}
	// Track number is stable even if a player sends its metadata in a new order.
	sort.SliceStable(items, func(i, j int) bool {
		if items[i].SortPriority != items[j].SortPriority {
			return items[i].SortPriority < items[j].SortPriority
		}
		return items[i].TrackID < items[j].TrackID
	})
	indices := map[string]int{}
	for i := range items {
		key := items[i].DisplayLabel
		if counts[key] > 1 {
			indices[key]++
			items[i].DuplicateIndex = indices[key]
		}
		items[i].DisplayLabel = format(items[i])
	}
	return items
}

func Describe(input Input, locale string) Metadata {
	m := describe(input, locale)
	m.DisplayLabel = format(m)
	return m
}

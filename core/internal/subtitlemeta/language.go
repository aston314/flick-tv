// Package subtitlemeta owns player-independent language and track presentation.
package subtitlemeta

import (
	"regexp"
	"strings"

	"golang.org/x/text/language"
	"golang.org/x/text/language/display"
)

// ISO 639-2 bibliographic codes are normalized to BCP 47, not the reverse.
// Valid unrelated languages such as sc (Sardinian) and kr (Kanuri) stay intact.
var aliases = map[string]string{
	"alb": "sq", "arm": "hy", "baq": "eu", "bur": "my", "chi": "zh",
	"cze": "cs", "dut": "nl", "fre": "fr", "geo": "ka", "ger": "de",
	"gre": "el", "ice": "is", "mac": "mk", "mao": "mi", "may": "ms",
	"per": "fa", "rum": "ro", "slo": "sk", "tib": "bo", "wel": "cy",
	"scr": "hr", "scc": "sr", "chs": "zh-Hans", "cht": "zh-Hant",
	"zht": "zh-Hant", "tc": "zh-Hant", "big5": "zh-Hant", "gb": "zh-Hans", "jp": "ja",
}

var (
	simplified  = regexp.MustCompile(`(?i)(^|[^a-z])chs([^a-z]|$)|simplified`)
	traditional = regexp.MustCompile(`(?i)(^|[^a-z])cht([^a-z]|$)|traditional|big5`)
	chinese     = regexp.MustCompile(`(?i)(^|[^a-z])chinese([^a-z]|$)`)
)

type Language struct {
	BCP47   string
	Raw     string
	Name    string
	Native  string
	English string
}

func parse(raw string) (language.Tag, bool) {
	value := strings.ToLower(strings.ReplaceAll(strings.TrimSpace(raw), "_", "-"))
	if value == "" {
		return language.Und, false
	}
	parts := strings.SplitN(value, "-", 2)
	if mapped, ok := aliases[parts[0]]; ok {
		value = mapped
		if len(parts) > 1 {
			value += "-" + parts[1]
		}
	}
	tag, err := language.Parse(value)
	return tag, err == nil
}

func chineseHint(title string) string {
	s := strings.Contains(title, "简") || strings.Contains(title, "簡") || simplified.MatchString(title)
	t := strings.Contains(title, "繁") || strings.Contains(title, "正體") || strings.Contains(title, "正体") || traditional.MatchString(title)
	if s && t {
		return "zh"
	}
	if s {
		return "zh-Hans"
	}
	if t {
		return "zh-Hant"
	}
	if strings.Contains(title, "中文") || strings.Contains(title, "国语") || strings.Contains(title, "國語") || chinese.MatchString(title) {
		return "zh"
	}
	return ""
}

// Dictionary chooses concrete CLDR tables so linking does not pull in the
// generic display.Tags factory. Other UI locales fall back to English; modern
// WebViews can localize any canonical BCP 47 tag using Intl.DisplayNames.
func Dictionary(locale string) (*display.Dictionary, string) {
	tag, ok := parse(locale)
	if !ok {
		return display.SimplifiedChinese, "zh-Hans"
	}
	base, _ := tag.Base()
	script, _ := tag.Script()
	switch base.String() {
	case "zh":
		if script.String() == "Hant" {
			return display.TraditionalChinese, "zh-Hant"
		}
		return display.SimplifiedChinese, "zh-Hans"
	case "en":
		return display.English, "en"
	case "ja":
		return display.Japanese, "ja"
	case "ko":
		return display.Korean, "ko"
	case "fr":
		return display.French, "fr"
	case "de":
		return display.German, "de"
	case "es":
		return display.Spanish, "es"
	case "pt":
		return display.Portuguese, "pt"
	case "ru":
		return display.Russian, "ru"
	default:
		return display.English, "en"
	}
}

func unknown(locale string) string {
	dict, code := Dictionary(locale)
	if code == "zh-Hans" {
		return "未知语言"
	}
	if code == "zh-Hant" {
		return "未知語言"
	}
	return dict.Tags().Name(language.Und)
}

func Normalize(bcp47Raw, isoRaw, title, locale string) Language {
	raw := strings.TrimSpace(bcp47Raw)
	var tag language.Tag
	var ok bool
	if raw != "" {
		tag, ok = parse(raw)
	}
	if !ok {
		raw = strings.TrimSpace(isoRaw)
		tag, ok = parse(raw)
	}
	if !ok {
		tag = language.Und
	}
	base, script, region := tag.Raw()
	if (tag == language.Und) || (base.String() == "zh" && script.String() == "Zzzz" && region.String() == "ZZ") {
		if hint := chineseHint(title); hint != "" {
			tag = language.MustParse(hint)
		}
	}
	result := Language{BCP47: tag.String(), Raw: raw}
	if tag == language.Und {
		result.Name = unknown(locale)
		return result
	}
	dict, code := Dictionary(locale)
	result.Name = dict.Tags().Name(tag)
	result.Native = display.Self.Name(tag)
	result.English = display.English.Tags().Name(tag)
	if code == "zh-Hans" || code == "zh-Hant" {
		base, script, _ := tag.Raw()
		if base.String() == "zh" {
			if script.String() == "Hans" {
				result.Name = "简体中文"
				if code == "zh-Hant" {
					result.Name = "簡體中文"
				}
			}
			if script.String() == "Hant" {
				result.Name = "繁体中文"
				if code == "zh-Hant" {
					result.Name = "繁體中文"
				}
			}
		}
	}
	if result.Name == "" || result.Name == tag.String() {
		result.Name = unknown(locale)
	}
	return result
}

func SameLanguage(a, b string) bool {
	x, ok := parse(a)
	if !ok {
		return false
	}
	y, ok := parse(b)
	if !ok {
		return false
	}
	xb, _, _ := x.Raw()
	yb, _, _ := y.Raw()
	return xb.String() != "und" && xb == yb
}

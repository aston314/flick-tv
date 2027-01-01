package server

import (
	"encoding/json"
	"strings"
	"tv.flick.local/ui"
)

func phonePageLanguage(header string) string {
	code := strings.ToLower(strings.TrimSpace(strings.Split(strings.Split(header, ",")[0], ";")[0]))
	if code == "" {
		return "zh-CN"
	}
	if strings.HasPrefix(code, "zh") {
		for _, part := range []string{"hant", "-tw", "-hk", "-mo"} {
			if strings.Contains(code, part) {
				return "zh-TW"
			}
		}
		return "zh-CN"
	}
	return "en-US"
}

func phonePageTranslator(locale string) func(string) string {
	pack := map[string]string{}
	if locale != "zh-CN" && validUILanguage(locale) && locale != "system" {
		if asset, ok := ui.Asset("locales/" + locale + ".js"); ok {
			source := string(asset.Data)
			start := strings.Index(source, "]={")
			end := strings.LastIndex(source, ";}(typeof")
			if start >= 0 && end > start+2 {
				_ = json.Unmarshal([]byte(source[start+2:end]), &pack)
			}
		}
	}
	return func(text string) string {
		if translated, ok := pack[text]; ok {
			return translated
		}
		return text
	}
}

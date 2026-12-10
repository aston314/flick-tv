package server

func validSubtitleTranslationMode(value string) bool {
	return value == "off" || value == "bilingual" || value == "translated"
}

// Keep this set aligned with the playback UI's existing translation targets.
func validSubtitleTranslationTarget(value string) bool {
	for _, target := range []string{"zh", "zh-TW", "en", "ja", "ko", "fr", "de", "es"} {
		if value == target {
			return true
		}
	}
	return false
}

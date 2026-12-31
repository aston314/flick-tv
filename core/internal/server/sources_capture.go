package server

import (
	"regexp"
	"sort"
	"strings"
)

// These are display-only release-source hints. They must never change the
// release filter, resolution, seed counts, rank, identity matching or playback.
var captureContainer = regexp.MustCompile(`(?i)\.(?:mkv|mp4|avi|m4v|ts|m2ts|mts|webm|mov|mpg|mpeg|wmv)$`)
var captureGroup = regexp.MustCompile(`(?i)-[a-z0-9]{2,24}$`)
var captureYear = regexp.MustCompile(`(?i)\b(?:19|20)[0-9]{2}\b`)
var captureEpisode = regexp.MustCompile(`(?i)\b(?:s[0-9]{1,2}(?:[ ._-]*e[0-9]{1,3})?|[0-9]{1,2}x[0-9]{2,3})\b`)
var captureQuality = regexp.MustCompile(`(?i)^(?:[1-9][0-9]{2,3}p|4k|uhd)$`)
var captureEpisodeWord = regexp.MustCompile(`(?i)^(?:s[0-9]{1,2}(?:e[0-9]{1,3})?|e[0-9]{1,3}|[0-9]{1,2}x[0-9]{2,3})$`)

func captureType(value string) string {
	value = strings.ToUpper(strings.TrimSpace(value))
	value = strings.NewReplacer("-", "", "_", "", ".", "", " ", "").Replace(value)
	switch value {
	case "CAM", "CAMRIP":
		return "CAM"
	case "HDCAM", "HDCAMRIP":
		return "HDCAM"
	case "HDTS":
		return "HDTS"
	case "TELESYNC":
		return "TELESYNC"
	case "TC", "TELECINE":
		return "TC"
	case "HDTC":
		return "HDTC"
	case "SCR", "SCREENER":
		return "SCR"
	case "DVDSCR", "DVDSCREENER":
		return "DVDSCR"
	}
	return ""
}

// A terminal .ts is a transport stream container, not evidence of a cam.
// A terminal "-CAM" could also be a release group. Neither is a vote.
func cleanCaptureName(name string) string {
	name = strings.TrimSpace(name)
	name = captureContainer.ReplaceAllString(name, "")
	if suffix := captureGroup.FindStringIndex(name); suffix != nil {
		prefix := name[:suffix[0]]
		words := sourceTitleWords.FindAllString(strings.ToUpper(prefix), -1)
		if len(words) > 0 {
			last := words[len(words)-1]
			ending := strings.ToUpper(name[suffix[0]+1:])
			// Keep known hyphenated release tags intact, including digital
			// conflicts: Blu-Ray and DVD-Rip must not be mistaken for groups.
			if (last == "HD" || last == "DVD" || last == "TELE") && captureType(last+ending) != "" ||
				last == "BLU" && ending == "RAY" || last == "DVD" && ending == "RIP" || last == "WEB" && (ending == "DL" || ending == "RIP") {
				return name
			}
		}
		return prefix
	}
	return name
}

func captureFromTail(tail, kind string, titleConfirmed bool) string {
	tokens := sourceTitleWords.FindAllString(strings.ToUpper(tail), -1)
	if len(tokens) == 0 {
		return ""
	}
	// A genuine digital release tag conflicts with a camera claim; omit rather
	// than arbitrarily deciding which version label is true.
	for i, word := range tokens {
		if i+1 < len(tokens) && ((word == "BLU" && tokens[i+1] == "RAY") || (word == "DVD" && tokens[i+1] == "RIP")) {
			return ""
		}
		switch word {
		case "WEB", "WEBDL", "WEBRIP", "BLURAY", "BDRIP", "BRRIP", "REMUX", "HDTV", "DVDRIP", "HDRIP":
			return ""
		}
	}
	var detected string
	qualitySeen, yearSeen := false, false
	for i := 0; i < len(tokens); i++ {
		word := tokens[i]
		if captureQuality.MatchString(word) {
			qualitySeen = true
			continue
		}
		if sourceTitleYear.MatchString(word) {
			yearSeen = true
			continue
		}
		if captureEpisodeWord.MatchString(word) {
			continue
		}
		capture := captureType(word)
		if i+1 < len(tokens) && (word == "HD" || word == "DVD" || word == "TELE") {
			if pair := captureType(word + tokens[i+1]); pair != "" {
				capture = pair
				i++
			}
		}
		if capture != "" {
			// A standalone CAM/TS/TC/SCR could be part of a title, episode title,
			// or ambiguous release-group name. Require a confirmed movie-name
			// boundary or an explicit preceding resolution for these short tokens.
			short := word == "CAM" || word == "TC" || word == "SCR"
			if short && !qualitySeen && !(titleConfirmed && kind == "movie" && yearSeen) {
				continue
			}
			if detected != "" && capture != detected {
				return ""
			}
			detected = capture
			continue
		}
		// Before a capture tag, only recognize standard release descriptors;
		// unknown title words cannot establish a reliable metadata boundary.
		if detected == "" {
			if i+1 < len(tokens) && (word == "H" || word == "X") && (tokens[i+1] == "264" || tokens[i+1] == "265") {
				i++
				continue
			}
			switch word {
			case "HD", "DVD", "SEASON", "COMPLETE", "PACK", "SERIES", "ALL", "SEASONS", "MULTI", "DUAL", "PROPER", "REPACK", "EXTENDED", "UNRATED", "UNCUT", "DIRECTORS", "CUT", "X264", "X265", "H264", "H265", "HEVC", "AV1", "AAC", "AC3", "DTS", "HDR", "HDR10", "DV", "10BIT", "8BIT":
				continue
			}
			if captureQuality.MatchString(word) {
				continue
			}
			return ""
		}
	}
	return detected
}

func captureByName(name, kind string, aliases []string) string {
	name = cleanCaptureName(name)
	if len(aliases) > 0 {
		if tail, ok := sourceReleaseTail(name, aliases); ok {
			return captureFromTail(tail, kind, true)
		}
		// A trusted title was available but the filename cannot be matched; don't
		// guess that a token belongs to release information rather than title text.
		return ""
	}
	// Without title context, recognize only an explicit year/episode boundary
	// followed by standard release descriptors. Short terms additionally need
	// a preceding numerical resolution.
	anchor := captureYear
	if kind == "tv" {
		anchor = captureEpisode
	}
	matches := anchor.FindAllStringIndex(strings.ReplaceAll(name, "_", " "), -1)
	if len(matches) == 0 {
		return ""
	}
	// The last anchor is generally the edition/episode; don't use text before it.
	return captureFromTail(name[matches[len(matches)-1][1]:], kind, false)
}

// Reuse already-cached TMDB aliases when available. No additional lookups,
// and never mutate shared provider cache slices.
func captureHints(items []magnetChoice, kind string, detail sourceTitleMetadata, confirmed bool) []magnetChoice {
	if len(items) == 0 {
		return items
	}
	var aliases []string
	if confirmed {
		aliases = detail.knownNames(kind)
		sort.SliceStable(aliases, func(i, j int) bool { return len(sourceTitleKey(aliases[i])) > len(sourceTitleKey(aliases[j])) })
	}
	out := append([]magnetChoice(nil), items...)
	for i := range out {
		item := &out[i]
		if item.sourceCaptureConflict {
			continue
		}
		item.SourceCapture = captureType(item.SourceCapture)
		if item.SourceCapture == "" {
			item.SourceCapture = captureType(item.Release)
		}
		if item.SourceCapture != "" {
			if ordinaryCaptureRelease(item.Release) {
				item.SourceCapture = ""
				item.sourceCaptureConflict = true
			}
			continue
		}
		name := item.Filename
		if name == "" {
			name = item.Title
		}
		if !ordinaryCaptureRelease(item.Release) {
			item.SourceCapture = captureByName(name, kind, aliases)
		}
	}
	return out
}

func ordinaryCaptureRelease(value string) bool {
	switch releaseType(value) {
	case "WEB-DL", "WEBRip", "REMUX", "BluRay", "HDTV":
		return true
	}
	switch strings.ToUpper(strings.TrimSpace(value)) {
	case "WEB", "BDRIP", "BRRIP", "HDRIP", "DVDRIP":
		return true
	}
	return false
}
func captureFamily(value string) string {
	switch captureType(value) {
	case "CAM", "HDCAM", "HDTS", "TELESYNC":
		return "cam"
	case "TC", "HDTC":
		return "tc"
	case "SCR", "DVDSCR":
		return "scr"
	}
	return ""
}
func mergeCaptureHint(current *magnetChoice, incoming magnetChoice) {
	if current.sourceCaptureConflict {
		return
	}
	a, b := captureFamily(current.SourceCapture), captureFamily(incoming.SourceCapture)
	if incoming.sourceCaptureConflict || a != "" && ordinaryCaptureRelease(incoming.Release) || b != "" && ordinaryCaptureRelease(current.Release) || a != "" && b != "" && a != b {
		current.SourceCapture = ""
		current.sourceCaptureConflict = true
		return
	}
	if a == "" && b != "" {
		current.SourceCapture = incoming.SourceCapture
	}
}

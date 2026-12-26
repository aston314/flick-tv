package server

import (
	"regexp"
	"strconv"
	"strings"
)

// Parse only explicit release markers. A year, movie sequel, resolution,
// ambiguous episode range, or unmarked row is never assigned a requested episode.
var tvEpisodeS = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])s([0-9]{1,2})[ ._-]*e([0-9]{1,3})`)
var tvEpisodeWords = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])season[ ._-]+([0-9]{1,2})[ ._-]+(?:episode|ep)[ ._-]*([0-9]{1,3})`)
var tvExplicitEpisodeWord = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])(?:episode|ep)[ ._-]*[0-9]{1,3}(?:$|[^a-z0-9])`)
var tvEpisodeX = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])([0-9]{1,2})x([0-9]{2,3})`)
var tvEpisodeRange = regexp.MustCompile(`(?i)^[ ._-]*e[0-9]{1,3}|^[ ._]*-[ ._]*(?:e[ ._-]*)?[0-9]{1,3}(?:$|[^a-z0-9])`)
var tvSeasonMarker = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])(?:s|season[ ._-]*)([0-9]{1,2})`)
var tvSeasonPack = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])(?:complete|pack|season)(?:$|[^a-z0-9])`)
var tvSeriesPack = regexp.MustCompile(`(?i)(?:^|[^a-z0-9])(?:complete[ ._-]+series|all[ ._-]+seasons|complete[ ._-]+seasons|seasons?[ ._-]+[0-9]{1,2}[ ._-]*-[ ._-]*[0-9]{1,2})(?:$|[^a-z0-9])`)

func releaseBoundary(s string, end int) bool {
	if end >= len(s) {
		return true
	}
	c := strings.ToLower(s[end : end+1])[0]
	return !(c >= 'a' && c <= 'z') && !(c >= '0' && c <= '9')
}

func classifyTVRelease(title string) (season, episode int, pack, seriesPack, ok bool) {
	count := 0
	for _, pattern := range []*regexp.Regexp{tvEpisodeS, tvEpisodeX, tvEpisodeWords} {
		for _, match := range pattern.FindAllStringSubmatchIndex(title, -1) {
			end := match[1]
			// S01E01E02, S01E01-E02, S01E01-02, and malformed tokens.
			if !releaseBoundary(title, end) || tvEpisodeRange.MatchString(title[end:]) {
				return 0, 0, false, false, false
			}
			season, _ = strconv.Atoi(title[match[2]:match[3]])
			episode, _ = strconv.Atoi(title[match[4]:match[5]])
			count++
		}
	}
	if count > 0 {
		if count != 1 || season < 1 || episode < 1 {
			return 0, 0, false, false, false
		}
		// A token for a second season makes a single-episode claim ambiguous.
		for _, m := range tvSeasonMarker.FindAllStringSubmatchIndex(title, -1) {
			n, _ := strconv.Atoi(title[m[2]:m[3]])
			if releaseBoundary(title, m[1]) && n != season {
				return 0, 0, false, false, false
			}
		}
		return season, episode, false, false, true
	}
	if tvExplicitEpisodeWord.MatchString(title) {
		return 0, 0, false, false, false
	}
	seasons := map[int]bool{}
	for _, match := range tvSeasonMarker.FindAllStringSubmatchIndex(title, -1) {
		if !releaseBoundary(title, match[1]) {
			continue
		}
		n, _ := strconv.Atoi(title[match[2]:match[3]])
		if n > 0 {
			seasons[n] = true
			season = n
		}
	}
	if len(seasons) > 1 || tvSeriesPack.MatchString(title) {
		return 0, 0, true, true, true
	}
	if len(seasons) == 1 && tvSeasonPack.MatchString(title) {
		return season, 0, true, false, true
	}
	return 0, 0, false, false, false
}

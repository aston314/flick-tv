// SPDX-License-Identifier: GPL-3.0-only
package main

import (
	"fmt"
	"path"
	"regexp"
	"strconv"
	"strings"
	"unicode"
)

var (
	yearRE           = regexp.MustCompile(`\((?:19|20)\d{2}\)`)
	releaseRE        = regexp.MustCompile(`(?i)[\s\[(\-](?:2160p|1080p|720p|576p|480p|imax|uhd|4k|8k|h\s?26[45]|x26[45]|hevc|av1|10bit|8bit|hdr|sdr|web[ -]?dl|webrip|bluray|brrip|bdrip|rifeai|ddp|eac3|dts|atmos|engsubs|proper|repack|hdrip|hdtv|pdtv|amzn|dsnp|hmax|dual audio|multi audio)(?:\s|$|[-\])])`)
	trailingYearRE   = regexp.MustCompile(`\s((?:19|20)\d{2})$`)
	episodeRE        = regexp.MustCompile(`(?i)(?:^|[^\pL\pN])(?:s(\d{1,2})[._ -]?e(\d{1,3})|(\d{1,2})x(\d{2,3}))(?:$|[^0-9])`)
	seasonRE         = regexp.MustCompile(`(?i)^(?:season|s)[ ._-]*(\d{1,3})$`)
	leadingEpisodeRE = regexp.MustCompile(`(?i)^(?:episode|ep|e)?[ ._-]*(\d{1,3})(?:$|[^0-9])`)
)

func normalize(s string) string {
	return strings.Join(strings.Fields(strings.NewReplacer(".", " ", "_", " ").Replace(s)), " ")
}
func cleanRelease(s string) string {
	s = normalize(s)
	if s == "" {
		return "Untitled"
	}
	if p := yearRE.FindStringIndex(s); p != nil {
		return strings.TrimSpace(s[:p[1]])
	}
	if p := releaseRE.FindStringIndex(s); p != nil {
		s = strings.Trim(s[:p[0]], " -_.[(")
		s = trailingYearRE.ReplaceAllString(s, " ($1)")
	}
	if s == "" {
		return "Untitled"
	}
	return s
}

func episode(p string) (show string, season, number int) {
	stem := strings.TrimSuffix(path.Base(p), path.Ext(p))
	parent := path.Base(path.Dir(p))
	folderSeason := seasonRE.FindStringSubmatch(parent)
	if m := episodeRE.FindStringSubmatchIndex(stem); m != nil {
		start := m[0]
		show = strings.Trim(normalize(stem[:start]), " -[(")
		part := stem[m[0]:m[1]]
		values := episodeRE.FindStringSubmatch(part)
		a, b := values[1], values[2]
		if a == "" {
			a, b = values[3], values[4]
		}
		season, _ = strconv.Atoi(a)
		number, _ = strconv.Atoi(b)
	} else if folderSeason != nil {
		m := leadingEpisodeRE.FindStringSubmatch(stem)
		if m == nil {
			return "", 0, 0
		}
		season, _ = strconv.Atoi(folderSeason[1])
		number, _ = strconv.Atoi(m[1])
	} else {
		return "", 0, 0
	}
	if show == "" {
		if folderSeason != nil {
			parent = path.Base(path.Dir(path.Dir(p)))
		}
		show = normalize(parent)
	}
	if show == "." || show == "/" {
		show = ""
	}
	return
}
func displayTitle(p string) string {
	if show, s, e := episode(p); show != "" {
		return fmt.Sprintf("%s · S%02dE%02d", show, s, e)
	}
	return cleanRelease(strings.TrimSuffix(path.Base(p), path.Ext(p)))
}
func addEpisode(item map[string]any, p string) {
	if show, s, e := episode(p); show != "" {
		key := strings.Map(func(r rune) rune {
			if unicode.IsLetter(r) || unicode.IsDigit(r) {
				return unicode.ToLower(r)
			}
			return -1
		}, show)
		item["series"], item["seriesKey"], item["season"], item["episode"] = show, key, s, e
	}
}
func isVideo(p string) bool {
	switch strings.ToLower(path.Ext(p)) {
	case ".mp4", ".mkv", ".mov", ".m4v", ".avi", ".webm", ".mpeg", ".mpg", ".ts", ".m2ts", ".mts", ".wmv", ".flv", ".ogv", ".3gp", ".vob":
		return true
	}
	return false
}

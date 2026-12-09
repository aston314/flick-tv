package server

import "strings"

// A display snapshot only: never persist media URLs, headers or magnet links.
type playbackSource struct {
	Type      string `json:"type"`
	Quality   string `json:"quality,omitempty"`
	SizeBytes int64  `json:"sizeBytes,omitempty"`
	Release   string `json:"release,omitempty"`
	Group     string `json:"group,omitempty"`
	Provider  string `json:"provider,omitempty"`
	Line      string `json:"line,omitempty"`
}

func validPlaybackSource(source *playbackSource) bool {
	if source == nil {
		return true
	}
	if (source.Type != "torrent" && source.Type != "online") || source.SizeBytes < 0 || source.SizeBytes > 1<<53-1 {
		return false
	}
	for _, value := range []string{source.Quality, source.Release, source.Group, source.Provider, source.Line} {
		if len(value) > 120 || strings.ContainsAny(value, "\r\n\x00") {
			return false
		}
	}
	return true
}

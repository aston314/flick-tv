package server

import (
	"encoding/json"
	"net/http"

	"tv.flick.local/core/internal/subtitlemeta"
)

// Player adapters report raw track identity/flags. One shared Go formatter is
// used by native, desktop and web clients, including native-only bitmap tracks.
func (s *Server) subtitleTracks(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST required", 405)
		return
	}
	type track struct {
		subtitlemeta.Metadata
		ID       uint64 `json:"id"`
		SourceID uint64 `json:"sourceId,omitempty"`
		Type     string `json:"type"`
		Language string `json:"language"`
		BCP47    string `json:"language_bcp47"`
		Title    string `json:"title"`
		Codec    string `json:"codec"`
		Image    bool   `json:"image"`
		Default  bool   `json:"default"`
		Forced   bool   `json:"forced"`
		SDH      bool   `json:"hearingImpaired"`
		Selected bool   `json:"selected"`
	}
	var body struct {
		Locale string  `json:"locale"`
		Tracks []track `json:"tracks"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10)).Decode(&body) != nil || len(body.Tracks) > 128 || len(body.Locale) > 100 {
		http.Error(w, "invalid subtitle tracks", 400)
		return
	}
	inputs := []subtitlemeta.Input{}
	byID := map[uint64]track{}
	for _, t := range body.Tracks {
		if len(t.Title) > 2048 || len(t.Language) > 100 || len(t.BCP47) > 100 || len(t.Codec) > 100 {
			http.Error(w, "invalid track metadata", 400)
			return
		}
		if _, exists := byID[t.ID]; exists {
			http.Error(w, "duplicate track id", 400)
			return
		}
		inputs = append(inputs, subtitlemeta.Input{ID: t.ID, BCP47: t.BCP47, Language: t.Language, Title: t.Title, Codec: t.Codec, Default: t.Default, Forced: t.Forced, SDH: t.SDH})
		byID[t.ID] = t
	}
	out := make([]track, 0, len(inputs))
	for _, meta := range subtitlemeta.List(inputs, body.Locale) {
		t := byID[meta.TrackID]
		t.Metadata = meta
		t.Language = meta.LangBCP47
		out = append(out, t)
	}
	writeJSON(w, 200, map[string]any{"tracks": out})
}

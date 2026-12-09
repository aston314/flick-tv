package server

import (
	"bytes"
	"context"
	"encoding/hex"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

const subtitleFingerprintTimeout = 35 * time.Second

// addTorrentSubtitleFingerprint identifies the selected local torrent file.
// The fingerprint is never sent to the subtitle provider; it is used locally
// to filter returned rows and remember the user's choice for this exact file.
func (s *Server) addTorrentSubtitleFingerprint(r *http.Request, body map[string]interface{}) string {
	torrentID, _ := body["torrentId"].(string)
	if !validTorrentInfoHash(torrentID) {
		return ""
	}
	if s.transfer == "" {
		return "sidecar-unavailable"
	}
	payload, err := json.Marshal(map[string]interface{}{
		"torrentId": torrentID,
		"index":     subtitleRequestIndex(body["index"]),
	})
	if err != nil {
		return "sidecar-unavailable"
	}
	started := time.Now()
	data, status, err := s.postSubtitleSidecar(r, "/v1/subtitles/fingerprint", payload)
	if err != nil || status != http.StatusOK {
		logSubtitleFingerprint("unavailable", started)
		return "sidecar-unavailable"
	}
	var result struct {
		Hash      string `json:"hash"`
		Size      uint64 `json:"size"`
		MatchMode string `json:"matchMode"`
	}
	if json.Unmarshal(data, &result) != nil || result.MatchMode != "local-file" || !validSubtitleFileHash(result.Hash) || result.Size < 65_536 {
		logSubtitleFingerprint("unavailable", started)
		return "hash-unavailable"
	}
	body["torrentFingerprint"] = strings.ToLower(result.Hash)
	logSubtitleFingerprint("ready", started)
	return ""
}

func (s *Server) postSubtitleSidecar(r *http.Request, path string, data []byte) ([]byte, int, error) {
	ctx, cancel := context.WithTimeout(r.Context(), subtitleFingerprintTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.transfer+path, bytes.NewReader(data))
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := s.client.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()
	response, err := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	return response, resp.StatusCode, err
}

func validSubtitleFileHash(value string) bool {
	if len(value) != 16 {
		return false
	}
	decoded, err := hex.DecodeString(value)
	return err == nil && len(decoded) == 8
}

func subtitleHashMatches(candidate, fingerprint string) bool {
	return validSubtitleFileHash(candidate) &&
		validSubtitleFileHash(fingerprint) &&
		strings.EqualFold(candidate, fingerprint)
}

func validTorrentInfoHash(value string) bool {
	if len(value) != 40 {
		return false
	}
	decoded, err := hex.DecodeString(value)
	return err == nil && len(decoded) == 20
}

func subtitleFileChoiceKey(fingerprint, language string) string {
	languages := publicLanguages(language)
	if len(languages) > 0 {
		language = languages[0]
	}
	return strings.ToLower(fingerprint) + ":" + strings.ToLower(language)
}

func (s *Server) rememberSubtitleFileChoice(fingerprint string, choice SubtitleFileChoice) {
	if !validSubtitleFileHash(fingerprint) || choice.FileID == 0 || len(choice.FileName) > 512 || len(choice.Release) > 1024 {
		return
	}
	key := subtitleFileChoiceKey(fingerprint, choice.Language)
	s.mu.Lock()
	if s.state.SubtitleFileChoices == nil {
		s.state.SubtitleFileChoices = make(map[string]SubtitleFileChoice)
	}
	choice.UpdatedAt = time.Now().Unix()
	s.state.SubtitleFileChoices[key] = choice
	if len(s.state.SubtitleFileChoices) > 2048 {
		var oldestKey string
		oldest := int64(1<<63 - 1)
		for candidate, choice := range s.state.SubtitleFileChoices {
			if choice.UpdatedAt < oldest {
				oldestKey, oldest = candidate, choice.UpdatedAt
			}
		}
		delete(s.state.SubtitleFileChoices, oldestKey)
	}
	if err := s.saveStateLocked(); err != nil {
		log.Printf("subtitle_file_choice status=save_failed")
	}
	s.mu.Unlock()
}

func (s *Server) previousSubtitleFileChoices(fingerprint string) map[string]SubtitleFileChoice {
	choices := make(map[string]SubtitleFileChoice)
	if !validSubtitleFileHash(fingerprint) {
		return choices
	}
	prefix := strings.ToLower(fingerprint) + ":"
	s.mu.RLock()
	for key, choice := range s.state.SubtitleFileChoices {
		if strings.HasPrefix(key, prefix) {
			choices[strings.TrimPrefix(key, prefix)] = choice
		}
	}
	s.mu.RUnlock()
	return choices
}

func (s *Server) isPreviousSubtitleChoice(fingerprint string, row publicSubtitle) bool {
	if !validSubtitleFileHash(fingerprint) || row.FileID <= 0 {
		return false
	}
	key := subtitleFileChoiceKey(fingerprint, subtitleLanguage(row.Language))
	s.mu.RLock()
	choice := s.state.SubtitleFileChoices[key]
	s.mu.RUnlock()
	return choice.FileID == uint64(row.FileID) && subtitleProvider(choice.Provider) == subtitleProvider(row.Provider)
}

func logSubtitleFingerprint(status string, started time.Time) {
	log.Printf("subtitle_file_fingerprint status=%s elapsed_ms=%d", status, time.Since(started).Milliseconds())
}

func subtitleRequestIndex(value interface{}) int {
	switch index := value.(type) {
	case float64:
		if index >= 0 && index <= 100_000 {
			return int(index)
		}
	case int:
		if index >= 0 && index <= 100_000 {
			return index
		}
	case json.Number:
		if parsed, err := index.Int64(); err == nil && parsed >= 0 && parsed <= 100_000 {
			return int(parsed)
		}
	}
	return 0
}

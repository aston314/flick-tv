package server

// HY's wire protocol is adapted from cdredfox/magpie-hy-translate, MIT,
// pinned at 29b4438b19321e9b71266e109171cdfb8321b56f. See docs/subtitle-translation.md.
import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

type translationCue struct {
	ID       string  `json:"id"`
	Text     string  `json:"text"`
	Start    float64 `json:"start,omitempty"`
	End      float64 `json:"end,omitempty"`
	ASS      string  `json:"ass,omitempty"`
	Fallback bool    `json:"fallback,omitempty"`
}
type translationRequest struct {
	DocumentID string               `json:"documentId"`
	Source     string               `json:"sourceLanguage"`
	Target     string               `json:"targetLanguage"`
	Cues       []translationCue     `json:"cues"`
	Cache      *subtitleCacheSource `json:"cache,omitempty"`
	Position   float64              `json:"position,omitempty"`
}
type translationResponse struct {
	Cues       []translationCue `json:"cues"`
	Cached     bool             `json:"cached"`
	Persistent bool             `json:"persistent,omitempty"`
}
type translationError struct {
	status int
	code   string
	wait   int
}

func (e *translationError) Error() string { return e.code }

type translationService struct {
	gate                chan struct{} // one request, including auth and cache, at a time
	client              *http.Client
	base                string
	device, user, token string
	expires, cooldown   time.Time
	journal             cueJournal
}

func newTranslationService() *translationService {
	return &translationService{gate: make(chan struct{}, 1), client: &http.Client{Timeout: 30 * time.Second}, base: "https://translate.hunyuan.tencent.com"}
}

func translationLanguage(value string, source bool) (string, bool) {
	v := strings.ToLower(strings.TrimSpace(value))
	aliases := map[string]string{"chi": "zh", "zho": "zh", "zh-cn": "zh", "zht": "zh-TW", "zh-tw": "zh-TW", "zh-tr": "zh-TW", "zh-hant": "zh-TW", "eng": "en", "jpn": "ja", "kor": "ko", "fre": "fr", "fra": "fr", "ger": "de", "deu": "de", "spa": "es", "rus": "ru", "ita": "it", "por": "pt", "pob": "pt", "pt-br": "pt", "dut": "nl", "nld": "nl", "ara": "ar", "tur": "tr", "vie": "vi", "pol": "pl", "cze": "cs", "ces": "cs", "tha": "th", "hin": "hi", "ind": "id", "heb": "he", "ukr": "uk"}
	if alias, ok := aliases[v]; ok {
		v = alias
	}
	if v == "zh-hans" {
		v = "zh"
	}
	if source && (v == "" || v == "auto" || v == "und") {
		return "auto", true
	}
	for _, supported := range strings.Fields("zh zh-TW yue en ja ko fr de es pt ru ar it th tr vi ms id fil hi pl cs nl km my fa gu ur te mr he bn ta uk bo kk mn ug") {
		if v == supported {
			return v, true
		}
	}
	if source {
		return "auto", true
	}
	return "", false
}

func validateTranslation(q *translationRequest) error {
	var ok bool
	q.Source, ok = translationLanguage(q.Source, true)
	if !ok {
		return errors.New("unsupported source language")
	}
	q.Target, ok = translationLanguage(q.Target, false)
	if !ok {
		return errors.New("unsupported target language")
	}
	if len(q.DocumentID) > 256 || len(q.Cues) == 0 || len(q.Cues) > 12 {
		return errors.New("invalid batch")
	}
	if q.Cache != nil && !validCacheSource(q.Cache, false) {
		return errors.New("invalid cache identity")
	}
	if math.IsNaN(q.Position) || math.IsInf(q.Position, 0) {
		return errors.New("invalid position")
	}
	seen, size := map[string]bool{}, 0
	for i := range q.Cues {
		cue := &q.Cues[i]
		cue.Text = strings.TrimSpace(cue.Text)
		if cue.ID == "" || len(cue.ID) > 128 || seen[cue.ID] || cue.Text == "" || strings.Contains(cue.Text, "[cue_") {
			return errors.New("invalid cue")
		}
		seen[cue.ID] = true
		if q.Cache != nil && !validSavedCue(savedTranslationCue{Start: cue.Start, End: cue.End, Text: cue.Text, ASS: cue.ASS, Translated: "validation"}) {
			return errors.New("invalid cue timing")
		}
		size += utf8.RuneCountInString(cue.Text)
	}
	if size > 2400 {
		return errors.New("batch too large")
	}
	return nil
}

func (s *Server) translateSubtitles(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		w.WriteHeader(http.StatusMethodNotAllowed)
		return
	}
	var q translationRequest
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 512<<10)).Decode(&q) != nil || validateTranslation(&q) != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "字幕翻译参数无效", "code": "invalid_batch"})
		return
	}
	s.mu.RLock()
	dir := s.stateDir
	s.mu.RUnlock()
	ctx, cancel := context.WithTimeout(r.Context(), 65*time.Second)
	defer cancel()
	result, err := s.translation.translate(ctx, dir, q)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		status, code, wait := http.StatusBadGateway, "unavailable", 0
		var failure *translationError
		if errors.As(err, &failure) {
			status, code, wait = failure.status, failure.code, failure.wait
		}
		messages := map[string]string{"rate_limited": "翻译服务繁忙，稍后自动重试", "mapping": "译文条目不完整，请重试", "filtered": "翻译服务无法处理这组字幕", "unavailable": "暂时无法连接翻译服务", "auth": "翻译服务登录失败，请重试", "incomplete": "翻译连接中断，请重试"}
		if wait > 0 {
			w.Header().Set("Retry-After", strconv.Itoa(wait))
		}
		writeJSON(w, status, map[string]interface{}{"error": messages[code], "code": code, "retryAfter": wait})
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (t *translationService) translate(ctx context.Context, stateDir string, q translationRequest) (translationResponse, error) {
	select {
	case t.gate <- struct{}{}:
		defer func() { <-t.gate }()
	case <-ctx.Done():
		return translationResponse{}, ctx.Err()
	}
	if q.Cache != nil {
		return t.translateCachedCues(ctx, stateDir, q)
	}
	encoded, _ := json.Marshal(q)
	key := fmt.Sprintf("%x", sha256.Sum256(append([]byte("hy-cues-v1:"), encoded...)))
	dir := ""
	if stateDir != "" {
		dir = filepath.Join(stateDir, "subtitles", "translation-cache")
	}
	if dir != "" {
		pruneTranslations(dir)
		path := filepath.Join(dir, key+".json")
		if info, err := os.Stat(path); err == nil && info.Size() < 256<<10 {
			var cached translationResponse
			data, _ := os.ReadFile(path)
			if json.Unmarshal(data, &cached) == nil && sameTranslationIDs(q.Cues, cached.Cues) {
				cached.Cached = true
				touchTranslation(path)
				return cached, nil
			}
		}
	}
	if time.Now().Before(t.cooldown) {
		return translationResponse{}, &translationError{429, "rate_limited", int(time.Until(t.cooldown).Seconds()) + 1}
	}
	if err := t.identity(stateDir); err != nil {
		return translationResponse{}, err
	}
	cues, err := t.batch(ctx, q.Cues, q.Source, q.Target, 0)
	if err != nil {
		return translationResponse{}, err
	}
	result := translationResponse{Cues: cues}
	if dir != "" && os.MkdirAll(dir, 0700) == nil {
		data, _ := json.Marshal(result)
		path := filepath.Join(dir, key+".json")
		if os.WriteFile(path+".tmp", data, 0600) == nil {
			_ = os.Rename(path+".tmp", path)
		}
		pruneTranslations(dir)
		t.journal.mu.Lock()
		t.journal.pruneLocked(stateDir, true)
		t.journal.mu.Unlock()
	}
	return result, nil
}

func sameTranslationIDs(a, b []translationCue) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i].ID != b[i].ID || strings.TrimSpace(b[i].Text) == "" {
			return false
		}
	}
	return true
}

func (t *translationService) identity(dir string) error {
	if t.device != "" {
		return nil
	}
	path := filepath.Join(dir, "subtitles", "hy-device")
	if dir != "" {
		if data, err := os.ReadFile(path); err == nil && uuidPattern.Match(data) {
			t.device = string(data)
			return nil
		}
	}
	var id [16]byte
	if _, err := rand.Read(id[:]); err != nil {
		return err
	}
	id[6] = id[6]&0x0f | 0x40
	id[8] = id[8]&0x3f | 0x80
	t.device = fmt.Sprintf("%x-%x-%x-%x-%x", id[0:4], id[4:6], id[6:8], id[8:10], id[10:16])
	if dir != "" {
		if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
			return err
		}
		if err := os.WriteFile(path, []byte(t.device), 0600); err != nil {
			return err
		}
	}
	return nil
}

var uuidPattern = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

func (t *translationService) post(ctx context.Context, path string, payload interface{}, auth bool) (*http.Response, error) {
	data, _ := json.Marshal(payload)
	r, err := http.NewRequestWithContext(ctx, http.MethodPost, t.base+path, bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("Accept", "text/event-stream, application/json")
	r.Header.Set("Cache-Control", "no-cache")
	r.Header.Set("X-Source", "pc_plugin")
	r.Header.Set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	if auth {
		r.Header.Set("X-ID", t.user)
		r.Header.Set("X-Token", t.token)
	}
	return t.client.Do(r)
}

func (t *translationService) httpError(r *http.Response) error {
	if r.StatusCode == 429 {
		wait, err := strconv.Atoi(r.Header.Get("Retry-After"))
		if err != nil {
			if date, e := http.ParseTime(r.Header.Get("Retry-After")); e == nil {
				wait = int(time.Until(date).Seconds()) + 1
			}
		}
		if wait < 1 {
			wait = 15
		}
		if wait > 3600 {
			wait = 3600
		}
		t.cooldown = time.Now().Add(time.Duration(wait) * time.Second)
		return &translationError{429, "rate_limited", wait}
	}
	return &translationError{502, "unavailable", 0}
}

func (t *translationService) authorize(ctx context.Context) error {
	if t.token != "" && (t.expires.IsZero() || time.Now().Before(t.expires.Add(-time.Minute))) {
		return nil
	}
	r, err := t.post(ctx, "/api/login/anon", map[string]string{"deviceId": t.device}, false)
	if err != nil {
		return err
	}
	defer r.Body.Close()
	if r.StatusCode != 200 {
		return t.httpError(r)
	}
	var auth struct {
		User       string  `json:"userId"`
		LegacyUser string  `json:"user_id"`
		Token      string  `json:"token"`
		MaxAge     float64 `json:"maxAge"`
		LegacyAge  float64 `json:"max_age"`
	}
	if json.NewDecoder(io.LimitReader(r.Body, 64<<10)).Decode(&auth) != nil {
		return &translationError{502, "auth", 0}
	}
	if auth.User == "" {
		auth.User = auth.LegacyUser
	}
	if auth.User == "" || auth.Token == "" {
		return &translationError{502, "auth", 0}
	}
	t.user, t.token, t.expires = auth.User, auth.Token, time.Time{}
	if auth.MaxAge <= 0 {
		auth.MaxAge = auth.LegacyAge
	}
	if auth.MaxAge > 0 {
		t.expires = time.Now().Add(time.Duration(auth.MaxAge) * time.Second)
	}
	return nil
}

var cueMarker = regexp.MustCompile(`\[cue_(\d+)\]`)

func mapTranslation(text string, cues []translationCue) ([]translationCue, error) {
	positions := cueMarker.FindAllStringSubmatchIndex(text, -1)
	if len(positions) != len(cues) || len(positions) == 0 || strings.TrimSpace(text[:positions[0][0]]) != "" {
		return nil, &translationError{502, "mapping", 0}
	}
	result := make([]translationCue, len(cues))
	for i, p := range positions {
		id, _ := strconv.Atoi(text[p[2]:p[3]])
		end := len(text)
		if i+1 < len(positions) {
			end = positions[i+1][0]
		}
		value := strings.TrimSpace(text[p[1]:end])
		if id != i+1 || value == "" {
			return nil, &translationError{502, "mapping", 0}
		}
		result[i] = translationCue{ID: cues[i].ID, Text: value}
	}
	return result, nil
}

func (t *translationService) batch(ctx context.Context, cues []translationCue, source, target string, depth int) ([]translationCue, error) {
	var lines []string
	for i, cue := range cues {
		lines = append(lines, fmt.Sprintf("[cue_%d] %s", i+1, strings.Join(strings.Fields(cue.Text), " ")))
	}
	text, err := t.segment(ctx, strings.Join(lines, "\n"), source, target)
	if err != nil {
		return nil, err
	}
	result, err := mapTranslation(text, cues)
	if err == nil {
		return result, nil
	}
	if len(cues) <= 1 || depth >= 2 {
		return nil, err
	}
	// Only a mapping error can fan out, to at most seven total requests.
	mid := len(cues) / 2
	a, err := t.batch(ctx, cues[:mid], source, target, depth+1)
	if err != nil {
		return a, err
	}
	b, err := t.batch(ctx, cues[mid:], source, target, depth+1)
	return append(a, b...), err
}

func (t *translationService) segment(ctx context.Context, text, source, target string) (string, error) {
	for attempt := 0; attempt < 2; attempt++ {
		if err := t.authorize(ctx); err != nil {
			return "", err
		}
		r, err := t.post(ctx, "/api/v1/translate", map[string]string{"source_text": text, "source_language": source, "target_language": target, "scene": "web_selection", "style": "daily_spoken"}, true)
		if err != nil {
			return "", err
		}
		if (r.StatusCode == 401 || r.StatusCode == 403) && attempt == 0 {
			r.Body.Close()
			t.token = ""
			continue
		}
		if r.StatusCode != 200 {
			err = t.httpError(r)
			r.Body.Close()
			return "", err
		}
		result, err := readHYTranslation(r.Body, r.Header.Get("Content-Type"))
		r.Body.Close()
		return result, err
	}
	return "", &translationError{502, "auth", 0}
}

func readHYTranslation(body io.Reader, contentType string) (string, error) {
	reader := io.LimitReader(body, 128<<10)
	if strings.Contains(contentType, "application/json") {
		var data struct {
			Text        string          `json:"translated_text"`
			Translation string          `json:"translation"`
			Error       json.RawMessage `json:"error"`
		}
		if json.NewDecoder(reader).Decode(&data) != nil || (len(data.Error) > 0 && string(data.Error) != "null") {
			return "", &translationError{502, "incomplete", 0}
		}
		if data.Text == "" {
			data.Text = data.Translation
		}
		if strings.TrimSpace(data.Text) == "" {
			return "", &translationError{502, "incomplete", 0}
		}
		return data.Text, nil
	}
	var result strings.Builder
	var lines []string
	done := false
	consume := func() error {
		data := strings.Join(lines, "\n")
		lines = nil
		if data == "" {
			return nil
		}
		if strings.TrimSpace(data) == "[DONE]" {
			done = true
			return nil
		}
		var frame struct {
			Error   json.RawMessage `json:"error"`
			Choices []struct {
				Delta struct {
					Content string `json:"content"`
				} `json:"delta"`
				Finish string `json:"finish_reason"`
			} `json:"choices"`
		}
		if json.Unmarshal([]byte(data), &frame) != nil {
			return &translationError{502, "incomplete", 0}
		}
		if len(frame.Error) > 0 && string(frame.Error) != "null" {
			return &translationError{502, "incomplete", 0}
		}
		if len(frame.Choices) > 0 {
			c := frame.Choices[0]
			if c.Finish == "content_filter" {
				return &translationError{422, "filtered", 0}
			}
			if c.Finish != "" && c.Finish != "stop" {
				return &translationError{502, "incomplete", 0}
			}
			result.WriteString(c.Delta.Content)
			if c.Finish == "stop" {
				done = true
			}
		}
		return nil
	}
	scanner := bufio.NewScanner(reader)
	scanner.Buffer(make([]byte, 4096), 128<<10)
	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			if err := consume(); err != nil {
				return "", err
			}
			if done {
				break
			}
		} else if strings.HasPrefix(line, "data:") {
			lines = append(lines, strings.TrimPrefix(strings.TrimPrefix(line, "data:"), " "))
		}
	}
	if err := scanner.Err(); err != nil {
		return "", err
	}
	if len(lines) > 0 {
		if err := consume(); err != nil {
			return "", err
		}
	}
	if !done || strings.TrimSpace(result.String()) == "" {
		return "", &translationError{502, "incomplete", 0}
	}
	return result.String(), nil
}

func pruneTranslations(dir string) {
	entries, _ := os.ReadDir(dir)
	type file struct {
		name string
		size int64
		at   time.Time
	}
	var files []file
	var total int64
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		if time.Since(info.ModTime()) > 30*24*time.Hour {
			_ = os.Remove(filepath.Join(dir, entry.Name()))
			continue
		}
		files = append(files, file{entry.Name(), info.Size(), info.ModTime()})
		total += info.Size()
	}
	sort.Slice(files, func(i, j int) bool { return files[i].at.Before(files[j].at) })
	for len(files) > 256 || total > 8<<20 {
		f := files[0]
		files = files[1:]
		total -= f.size
		_ = os.Remove(filepath.Join(dir, f.name))
	}
}

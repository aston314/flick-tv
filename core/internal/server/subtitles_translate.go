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
	"log"
	"math"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode"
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
	Priority   string               `json:"priority,omitempty"`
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
	urgentSem, bgSem    chan struct{}
	authMu              sync.Mutex
	flightsMu           sync.Mutex
	flights             map[string]*translationFlight
	subscribers         int
	cooldownUntil       atomic.Int64
	identityReady       atomic.Bool
	client              *http.Client
	base                string
	device, user, token string
	expires             time.Time
	journal             cueJournal
}

func newTranslationService() *translationService {
	return &translationService{urgentSem: make(chan struct{}, 1), bgSem: make(chan struct{}, 1), flights: map[string]*translationFlight{}, client: &http.Client{Timeout: 30 * time.Second}, base: "https://translate.hunyuan.tencent.com"}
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
	if q.Priority != "" && q.Priority != "urgent" && q.Priority != "background" {
		return errors.New("invalid priority")
	}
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
	if strings.Contains(r.Header.Get("Accept"), "application/x-ndjson") {
		s.streamTranslation(w, r, ctx, dir, q)
		return
	}
	result, err := s.translation.translate(ctx, dir, q)
	if err != nil {
		if r.Context().Err() != nil {
			return
		}
		status, code, wait, message := translationFailure(err)
		if wait > 0 {
			w.Header().Set("Retry-After", strconv.Itoa(wait))
		}
		writeJSON(w, status, map[string]interface{}{"error": message, "code": code, "retryAfter": wait})
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func translationFailure(err error) (status int, code string, wait int, message string) {
	status, code = http.StatusBadGateway, "unavailable"
	var failure *translationError
	if errors.As(err, &failure) {
		status, code, wait = failure.status, failure.code, failure.wait
	}
	messages := map[string]string{"rate_limited": "翻译服务繁忙，稍后自动重试", "mapping": "译文条目不完整，请重试", "filtered": "翻译服务无法处理这组字幕", "unavailable": "暂时无法连接翻译服务", "auth": "翻译服务登录失败，请重试", "incomplete": "翻译连接中断，请重试", "busy": "翻译任务较多，请稍后重试"}
	return status, code, wait, messages[code]
}

func (t *translationService) translate(ctx context.Context, stateDir string, q translationRequest) (translationResponse, error) {
	return t.translateUpdates(ctx, stateDir, q, nil)
}

// Cache/journal reads never wait behind a provider request. The only global
// serialization left is short state protection and single-flight auth refresh.
func (t *translationService) translateUpdates(ctx context.Context, stateDir string, q translationRequest, emit func(translationCue) error) (translationResponse, error) {
	if err := ctx.Err(); err != nil {
		return translationResponse{}, err
	}
	if q.Cache != nil {
		return t.translateCachedUpdates(ctx, stateDir, q, emit)
	}
	cacheQ := q
	cacheQ.Priority = "" // scheduling policy is not translation identity
	encoded, _ := json.Marshal(cacheQ)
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
				for _, c := range cached.Cues {
					if emit != nil {
						if err := emit(c); err != nil {
							return cached, err
						}
					}
				}
				return cached, nil
			}
		}
	}
	if err := t.identity(stateDir); err != nil {
		return translationResponse{}, err
	}
	cues, err := t.scheduled(ctx, q, q.Cues, emit)
	if err != nil {
		return translationResponse{Cues: cues}, err
	}
	if !sameTranslationIDs(q.Cues, cues) {
		logSubtitleMappingFailure(q.Cues, translationInput(q.Cues), hyResponseMeta{FailureReason: "scheduler_result_ids_mismatch"}, "", 0, "scheduler_result_ids_mismatch")
		return translationResponse{Cues: cues}, &translationError{502, "mapping", 0}
	}
	result := translationResponse{Cues: cues}
	if dir != "" && os.MkdirAll(dir, 0700) == nil {
		// Concurrent requests for the same exact batch use unique temporary files.
		if f, e := os.CreateTemp(dir, ".batch-*.tmp"); e == nil {
			data, _ := json.Marshal(result)
			name := f.Name()
			e = f.Chmod(0600)
			if e == nil {
				_, e = f.Write(data)
			}
			closeErr := f.Close()
			if e == nil && closeErr == nil {
				_ = os.Rename(name, filepath.Join(dir, key+".json"))
			}
			_ = os.Remove(name)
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
	if t.identityReady.Load() {
		return nil
	}
	t.authMu.Lock()
	defer t.authMu.Unlock()
	if t.device != "" {
		t.identityReady.Store(true)
		return nil
	}
	path := filepath.Join(dir, "subtitles", "hy-device")
	if dir != "" {
		if data, err := os.ReadFile(path); err == nil && uuidPattern.Match(data) {
			t.device = string(data)
			t.identityReady.Store(true)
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
	t.identityReady.Store(true)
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
		t.authMu.Lock()
		r.Header.Set("X-ID", t.user)
		r.Header.Set("X-Token", t.token)
		t.authMu.Unlock()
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
		until := time.Now().Add(time.Duration(wait) * time.Second).UnixNano()
		for previous := t.cooldownUntil.Load(); previous < until; previous = t.cooldownUntil.Load() {
			if t.cooldownUntil.CompareAndSwap(previous, until) {
				break
			}
		}
		return &translationError{429, "rate_limited", wait}
	}
	return &translationError{502, "unavailable", 0}
}

func (t *translationService) authorize(ctx context.Context) error {
	t.authMu.Lock()
	defer t.authMu.Unlock()
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := t.checkCooldown(); err != nil {
		return err
	}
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

var cueMarker = regexp.MustCompile(`(?m)^[\t ]*\[cue_(\d+)\][\t ]*`)
var assOverrideBlock = regexp.MustCompile(`\{\\[^}]*\}`)
var htmlSubtitleTag = regexp.MustCompile(`(?i)</?[a-z][^>]*>`)

type hyResponseMeta struct {
	FinishReason  string
	GotDoneMarker bool
	FailureReason string
}

type subtitleMappingDiagnostic struct {
	ErrorCode     string `json:"error_code"`
	BatchSize     int    `json:"batch_size"`
	CueIDs        []int  `json:"cue_ids"`
	InputPreview  string `json:"input_preview,omitempty"`
	InputChars    []int  `json:"input_chars"`
	FinishReason  string `json:"finish_reason,omitempty"`
	GotDoneMarker bool   `json:"got_done_marker"`
	Confirmed     int    `json:"confirmed_count"`
	Expected      int    `json:"expected_count"`
	MissingIDs    []int  `json:"missing_ids"`
	RawOutput     string `json:"raw_output,omitempty"`
	Reason        string `json:"reason"`
}

func truncateUTF8(value string, limit int) string {
	if limit <= 0 || len(value) <= limit {
		return value
	}
	value = value[:limit]
	for !utf8.ValidString(value) && len(value) > 0 {
		value = value[:len(value)-1]
	}
	return value
}

func logSubtitleMappingFailure(cues []translationCue, input string, meta hyResponseMeta, raw string, missingFrom int, reason string) {
	logSubtitleFailure("mapping", cues, input, meta, raw, missingFrom, reason)
}

func logSubtitleFailure(code string, cues []translationCue, input string, meta hyResponseMeta, raw string, missingFrom int, reason string) {
	diagnostic := subtitleMappingDiagnostic{
		ErrorCode:     code,
		BatchSize:     len(cues),
		InputPreview:  truncateUTF8(input, 160),
		FinishReason:  meta.FinishReason,
		GotDoneMarker: meta.GotDoneMarker,
		Expected:      len(cues),
		Reason:        reason,
	}
	diagnostic.RawOutput = truncateHeadTail(raw, 400, 1024)
	if diagnostic.Reason == "" {
		diagnostic.Reason = meta.FailureReason
	}
	if diagnostic.Reason == "" {
		diagnostic.Reason = "invalid_mapping"
	}
	if missingFrom < 0 {
		missingFrom = 0
	}
	if missingFrom > len(cues) {
		missingFrom = len(cues)
	}
	for i, cue := range cues {
		diagnostic.CueIDs = append(diagnostic.CueIDs, i+1)
		diagnostic.InputChars = append(diagnostic.InputChars, utf8.RuneCountInString(cue.Text))
		if i >= missingFrom {
			diagnostic.MissingIDs = append(diagnostic.MissingIDs, i+1)
		} else {
			diagnostic.Confirmed++
		}
	}
	encoded, err := json.Marshal(diagnostic)
	if err != nil {
		return
	}
	log.Printf("subtitle_translation_%s %s", code, encoded)
}

func translationInput(cues []translationCue) string {
	if len(cues) == 1 {
		return strings.Join(strings.Fields(cues[0].Text), " ")
	}
	lines := make([]string, 0, len(cues))
	for i, cue := range cues {
		lines = append(lines, fmt.Sprintf("[cue_%d] %s", i+1, strings.Join(strings.Fields(cue.Text), " ")))
	}
	return strings.Join(lines, "\n")
}

func truncateHeadTail(value string, edge, limit int) string {
	if len(value) <= limit {
		return value
	}
	if edge*2 >= limit {
		edge = limit / 2
	}
	head := truncateUTF8(value, edge)
	tail := value[len(value)-edge:]
	for !utf8.ValidString(tail) && len(tail) > 0 {
		tail = tail[1:]
	}
	return head + "\n...[truncated]...\n" + tail
}

func mapTranslation(text string, cues []translationCue) ([]translationCue, error) {
	parser := cueStream{cues: cues}
	if err := parser.feed(text); err != nil {
		return nil, err
	}
	if err := parser.finish(); err != nil {
		return nil, err
	}
	return parser.complete, nil
}

func passThroughSubtitle(c translationCue) bool {
	plain := assOverrideBlock.ReplaceAllString(c.Text, "")
	plain = htmlSubtitleTag.ReplaceAllString(plain, "")
	for _, r := range plain {
		if unicode.IsLetter(r) {
			return false
		}
	}
	return true
}

func (t *translationService) batchStream(ctx context.Context, cues []translationCue, source, target string, depth int, emit func(translationCue) error) ([]translationCue, error) {
	work := make([]translationCue, 0, len(cues))
	translated := make(map[string]translationCue, len(cues))
	for _, cue := range cues {
		if !passThroughSubtitle(cue) {
			work = append(work, cue)
			continue
		}
		result := translationCue{ID: cue.ID, Text: cue.Text}
		translated[cue.ID] = result
		if emit != nil {
			if err := emit(result); err != nil {
				return []translationCue{result}, err
			}
		}
	}
	if len(work) > 0 {
		results, err := t.batchStreamMapped(ctx, work, source, target, depth, emit)
		for _, result := range results {
			translated[result.ID] = result
		}
		ordered := make([]translationCue, 0, len(translated))
		for _, cue := range cues {
			if result, ok := translated[cue.ID]; ok {
				ordered = append(ordered, result)
			}
		}
		return ordered, err
	}
	return cues, nil
}

func (t *translationService) batchStreamMapped(ctx context.Context, cues []translationCue, source, target string, depth int, emit func(translationCue) error) ([]translationCue, error) {
	if len(cues) == 1 {
		// One input has one unambiguous destination. Do not ask the translation
		// provider to preserve a synthetic marker merely to recover that same ID.
		input := strings.Join(strings.Fields(cues[0].Text), " ")
		text, meta, err := t.segmentStream(ctx, input, source, target, nil)
		if err != nil {
			var failure *translationError
			if errors.As(err, &failure) && (failure.code == "mapping" || failure.code == "incomplete" || failure.code == "filtered") {
				logSubtitleFailure(failure.code, cues, input, meta, text, 0, meta.FailureReason)
			}
			return nil, err
		}
		text = strings.TrimSpace(text)
		// Accept a correctly marked reply from compatible providers as well.
		if cueMarker.MatchString(text) {
			mapped, err := mapTranslation(text, cues)
			if err != nil {
				logSubtitleMappingFailure(cues, input, meta, text, 0, "single_invalid_marker")
				return nil, err
			}
			text = mapped[0].Text
		}
		if text == "" || len(text) > 64<<10 || strings.Contains(text, "[cue_") {
			reason := "single_empty_output"
			if len(text) > 64<<10 {
				reason = "single_output_too_large"
			} else if strings.Contains(text, "[cue_") {
				reason = "single_unmapped_marker"
			}
			logSubtitleMappingFailure(cues, input, meta, text, 0, reason)
			return nil, &translationError{502, "mapping", 0}
		}
		cue := translationCue{ID: cues[0].ID, Text: text}
		if emit != nil {
			if err := emit(cue); err != nil {
				return nil, err
			}
		}
		return []translationCue{cue}, nil
	}
	var lines []string
	for i, c := range cues {
		lines = append(lines, fmt.Sprintf("[cue_%d] %s", i+1, strings.Join(strings.Fields(c.Text), " ")))
	}
	parser := cueStream{cues: cues, emit: emit}
	input := strings.Join(lines, "\n")
	text, meta, err := t.segmentStream(ctx, input, source, target, parser.feed)
	if err == nil {
		err = parser.finish()
	}
	if err == nil {
		return parser.complete, nil
	}
	var failure *translationError
	missing := cues[len(parser.complete):]
	if errors.As(err, &failure) && (failure.code == "mapping" || failure.code == "incomplete" || failure.code == "filtered") {
		reason := parser.failureReason
		if reason == "" {
			reason = meta.FailureReason
		}
		logSubtitleFailure(failure.code, cues, input, meta, text, len(parser.complete), reason)
	}
	if !errors.As(err, &failure) || failure.code != "mapping" || len(missing) <= 1 || depth >= 2 {
		return parser.complete, err
	}
	// Confirmed prefixes are never requested again. Only malformed mapping can
	// split the remaining suffix, at most seven provider requests per batch.
	mid := len(missing) / 2
	a, e := t.batchStreamMapped(ctx, missing[:mid], source, target, depth+1, emit)
	result := append(parser.complete, a...)
	if e != nil {
		return result, e
	}
	b, e := t.batchStreamMapped(ctx, missing[mid:], source, target, depth+1, emit)
	return append(result, b...), e
}

func (t *translationService) segmentStream(ctx context.Context, text, source, target string, delta func(string) error) (string, hyResponseMeta, error) {
	meta := hyResponseMeta{}
	for attempt := 0; attempt < 2; attempt++ {
		if err := t.authorize(ctx); err != nil {
			return "", meta, err
		}
		if err := t.checkCooldown(); err != nil {
			return "", meta, err
		}
		r, err := t.post(ctx, "/api/v1/translate", map[string]string{"source_text": text, "source_language": source, "target_language": target, "scene": "web_selection", "style": "daily_spoken"}, true)
		if err != nil {
			return "", meta, err
		}
		if (r.StatusCode == 401 || r.StatusCode == 403) && attempt == 0 {
			r.Body.Close()
			t.authMu.Lock()
			// A late 401 must not invalidate the newer token another lane refreshed.
			if t.token == r.Request.Header.Get("X-Token") {
				t.token = ""
			}
			t.authMu.Unlock()
			continue
		}
		if r.StatusCode != 200 {
			err = t.httpError(r)
			r.Body.Close()
			return "", meta, err
		}
		text, meta, err := readHYTranslationDetailed(r.Body, r.Header.Get("Content-Type"), delta)
		r.Body.Close()
		return text, meta, err
	}
	return "", meta, &translationError{502, "auth", 0}
}

func readHYTranslation(body io.Reader, contentType string) (string, error) {
	return readHYTranslationDelta(body, contentType, nil)
}
func readHYTranslationDelta(body io.Reader, contentType string, delta func(string) error) (string, error) {
	text, _, err := readHYTranslationDetailed(body, contentType, delta)
	return text, err
}

func readHYTranslationDetailed(body io.Reader, contentType string, delta func(string) error) (string, hyResponseMeta, error) {
	meta := hyResponseMeta{}
	reader := io.LimitReader(body, 128<<10)
	if strings.Contains(contentType, "application/json") {
		var data struct {
			Text        string          `json:"translated_text"`
			Translation string          `json:"translation"`
			Error       json.RawMessage `json:"error"`
		}
		if json.NewDecoder(reader).Decode(&data) != nil || (len(data.Error) > 0 && string(data.Error) != "null") {
			meta.FailureReason = "invalid_json_or_provider_error"
			return "", meta, &translationError{502, "incomplete", 0}
		}
		meta.FinishReason = "json_response"
		if data.Text == "" {
			data.Text = data.Translation
		}
		if strings.TrimSpace(data.Text) == "" {
			meta.FailureReason = "empty_json_translation"
			return "", meta, &translationError{502, "incomplete", 0}
		}
		if delta != nil {
			if err := delta(data.Text); err != nil {
				return data.Text, meta, err
			}
		}
		return data.Text, meta, nil
	}
	var result strings.Builder
	var lines []string
	done := false
	var deltaErr error
	consume := func() error {
		data := strings.Join(lines, "\n")
		lines = nil
		if data == "" {
			return nil
		}
		if strings.TrimSpace(data) == "[DONE]" {
			done = true
			meta.GotDoneMarker = true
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
			meta.FailureReason = "invalid_sse_json"
			return &translationError{502, "incomplete", 0}
		}
		if len(frame.Error) > 0 && string(frame.Error) != "null" {
			meta.FailureReason = "provider_error_event"
			return &translationError{502, "incomplete", 0}
		}
		if len(frame.Choices) > 0 {
			c := frame.Choices[0]
			if c.Finish != "" {
				meta.FinishReason = c.Finish
			}
			result.WriteString(c.Delta.Content)
			if delta != nil && c.Delta.Content != "" && deltaErr == nil {
				if err := delta(c.Delta.Content); err != nil {
					if errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
						return err
					}
					// A bad cue mapping should be diagnosed from the full bounded
					// provider result, not just the first offending chunk.
					deltaErr = err
				}
			}
			if c.Finish == "content_filter" {
				meta.FailureReason = "finish_reason_content_filter"
				return &translationError{422, "filtered", 0}
			}
			if c.Finish != "" && c.Finish != "stop" {
				meta.FailureReason = "finish_reason_" + c.Finish
				return &translationError{502, "incomplete", 0}
			}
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
				return result.String(), meta, err
			}
			if done {
				break
			}
		} else if strings.HasPrefix(line, "data:") {
			lines = append(lines, strings.TrimPrefix(strings.TrimPrefix(line, "data:"), " "))
		}
	}
	if err := scanner.Err(); err != nil {
		meta.FailureReason = "sse_scanner_error"
		return result.String(), meta, err
	}
	if len(lines) > 0 {
		if err := consume(); err != nil {
			return result.String(), meta, err
		}
	}
	if !done || strings.TrimSpace(result.String()) == "" {
		if !done {
			meta.FailureReason = "unexpected_eof"
		} else {
			meta.FailureReason = "empty_sse_translation"
		}
		return result.String(), meta, &translationError{502, "incomplete", 0}
	}
	if deltaErr != nil {
		return result.String(), meta, deltaErr
	}
	return result.String(), meta, nil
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

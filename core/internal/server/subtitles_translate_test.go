package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	product "tv.flick.local"
)

func translationMock(t *testing.T, handler http.HandlerFunc) *translationService {
	t.Helper()
	upstream := httptest.NewServer(handler)
	t.Cleanup(upstream.Close)
	service := newTranslationService()
	service.base = upstream.URL
	return service
}

func TestMappingFailureDiagnosticIsBoundedAndContainsOnlyTheNeededFields(t *testing.T) {
	var output strings.Builder
	previous := log.Writer()
	previousFlags := log.Flags()
	log.SetOutput(&output)
	log.SetFlags(0)
	defer func() { log.SetOutput(previous); log.SetFlags(previousFlags) }()
	cues := []translationCue{{ID: "private-id-a", Text: "原文第一句"}, {ID: "private-id-b", Text: "原文第二句"}}
	logSubtitleMappingFailure(cues, "[cue_1] 原文第一句\n[cue_2] 原文第二句", hyResponseMeta{FinishReason: "length", GotDoneMarker: false}, strings.Repeat("译", 3000), 1, "missing_marker")
	line := output.String()
	if !strings.HasPrefix(line, "subtitle_translation_mapping ") {
		t.Fatal("missing structured mapping diagnostic", line)
	}
	var diagnostic subtitleMappingDiagnostic
	if err := json.Unmarshal([]byte(strings.TrimSpace(strings.TrimPrefix(line, "subtitle_translation_mapping "))), &diagnostic); err != nil {
		t.Fatal("invalid structured diagnostic", err, line)
	}
	if diagnostic.BatchSize != 2 || diagnostic.Expected != 2 || diagnostic.Confirmed != 1 || diagnostic.FinishReason != "length" || diagnostic.GotDoneMarker || diagnostic.Reason != "missing_marker" || len(diagnostic.MissingIDs) != 1 || diagnostic.MissingIDs[0] != 2 {
		t.Fatal("diagnostic omitted mapping state", diagnostic)
	}
	if len(diagnostic.RawOutput) > 1024 || !strings.Contains(diagnostic.RawOutput, "...[truncated]...") || !strings.Contains(diagnostic.InputPreview, "原文第一句") {
		t.Fatal("diagnostic preview was not bounded or useful", len(diagnostic.RawOutput), diagnostic)
	}
	if strings.Contains(line, "private-id-a") || strings.Contains(line, "private-id-b") {
		t.Fatal("diagnostic leaked frontend cue identities", line)
	}
}

func TestPassThroughCuesAreExcludedFromProviderInputAndRemainInOrder(t *testing.T) {
	var translatedInputs []string
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "anon") {
			fmt.Fprint(w, `{"userId":"u","token":"t"}`)
			return
		}
		var request map[string]string
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
		}
		translatedInputs = append(translatedInputs, request["source_text"])
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"translated_text":"你好"}`)
	})
	q := translationSample()
	q.Cues = []translationCue{
		{ID: "music", Text: `{\an8}♪`},
		{ID: "dialogue", Text: "Hello."},
		{ID: "year", Text: `<i>1998</i>`},
	}
	result, err := service.translate(context.Background(), "", q)
	if err != nil || len(result.Cues) != 3 {
		t.Fatal(result, err)
	}
	if len(translatedInputs) != 1 || translatedInputs[0] != "Hello." {
		t.Fatal("symbol/number cues were sent upstream", translatedInputs)
	}
	if result.Cues[0].ID != "music" || result.Cues[0].Text != q.Cues[0].Text || result.Cues[1].Text != "你好" || result.Cues[2].ID != "year" || result.Cues[2].Text != q.Cues[2].Text {
		t.Fatal("pass-through cues or original order were lost", result.Cues)
	}
}

func translationSample() translationRequest {
	return translationRequest{DocumentID: "film:en", Source: "eng", Target: "zh", Cues: []translationCue{{ID: "a", Text: "Hello there."}, {ID: "b", Text: "The door is open."}}}
}

func TestHYWireAuthCacheAndRenewal(t *testing.T) {
	var auth, calls int
	var ids []string
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/login/anon" {
			auth++
			var q map[string]string
			_ = json.NewDecoder(r.Body).Decode(&q)
			ids = append(ids, q["deviceId"])
			if !uuidPattern.MatchString(q["deviceId"]) {
				t.Error("missing UUID")
			}
			_ = json.NewEncoder(w).Encode(map[string]string{"user_id": "user", "token": fmt.Sprint(auth)})
			return
		}
		calls++
		if r.Header.Get("X-ID") != "user" || r.Header.Get("X-Source") != "pc_plugin" {
			t.Error("wire headers")
		}
		if calls == 1 {
			w.WriteHeader(401)
			return
		}
		var q map[string]string
		_ = json.NewDecoder(r.Body).Decode(&q)
		if q["source_language"] != "en" || q["scene"] != "web_selection" || q["style"] != "daily_spoken" || !strings.Contains(q["source_text"], "[cue_2]") {
			t.Errorf("wire body: %v", q)
		}
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"[cue_1] 你好。\\n[cue_2] 门开着。\"}}]}\r\n\r\ndata: [DONE]\r\n\r\n")
	})
	dir := t.TempDir()
	q := translationSample()
	if err := validateTranslation(&q); err != nil {
		t.Fatal(err)
	}
	result, err := service.translate(context.Background(), dir, q)
	if err != nil {
		t.Fatal(err)
	}
	if result.Cached || result.Cues[1].Text != "门开着。" || result.Cues[1].ID != "b" {
		t.Fatalf("%+v", result)
	}
	result, err = service.translate(context.Background(), dir, q)
	if err != nil || !result.Cached || auth != 2 || calls != 2 || ids[0] != ids[1] {
		t.Fatalf("cache/auth: %+v %v %v %d %d", result, err, ids, auth, calls)
	}
	info, _ := os.Stat(filepath.Join(dir, "subtitles", "hy-device"))
	if info.Mode().Perm() != 0600 {
		t.Fatal(info.Mode())
	}
	// A new process reuses identity and cached results without logging in.
	other := newTranslationService()
	other.base = "http://127.0.0.1:1"
	result, err = other.translate(context.Background(), dir, q)
	if err != nil || !result.Cached {
		t.Fatalf("restart: %+v %v", result, err)
	}
}

func TestHYStreamRejectsPartialAndFilteredAnswers(t *testing.T) {
	cases := []struct {
		body, kind string
		ok         bool
	}{
		{"data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n", "text/event-stream", false},
		{"data: {\"choices\":[{\"delta\":{\"content\":\"hi\"},\"finish_reason\":\"content_filter\"}]}\n\n", "text/event-stream", false},
		{"data: {\"error\":{\"message\":\"private detail\"}}\n\ndata: [DONE]\n\n", "text/event-stream", false},
		{"data: malformed\n\ndata: [DONE]\n\n", "text/event-stream", false},
		{"data: {\"choices\":[{\"delta\":{\"content\":\"你好\"},\"finish_reason\":\"stop\"}]}", "text/event-stream", true},
		{"{\"translated_text\":\"你好\"}", "application/json", true},
		{"{\"translated_text\":\"hi\",\"error\":{}}", "application/json", false},
	}
	for _, c := range cases {
		_, err := readHYTranslation(strings.NewReader(c.body), c.kind)
		if (err == nil) != c.ok {
			t.Errorf("%s: %v", c.body, err)
		}
	}
}

func TestTranslationMappingNeverShiftsCueTimes(t *testing.T) {
	cues := translationSample().Cues
	for _, text := range []string{"[cue_2] second\n[cue_1] first", "[cue_1] first", "[cue_1] first\n[cue_1] duplicate", "preface\n[cue_1] first\n[cue_2] second", "[cue_1]\n[cue_2] second"} {
		if _, err := mapTranslation(text, cues); err == nil {
			t.Fatalf("accepted %q", text)
		}
	}
	result, err := mapTranslation("[cue_1] first\ncontinued\n[cue_2] second", cues)
	if err != nil || result[0].Text != "first\ncontinued" {
		t.Fatal(result, err)
	}
}

func TestTranslationSplitOnlyForMapping(t *testing.T) {
	calls := 0
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "anon") {
			fmt.Fprint(w, `{"userId":"u","token":"t"}`)
			return
		}
		calls++
		var q map[string]string
		_ = json.NewDecoder(r.Body).Decode(&q)
		text := "[cue_1] 单条译文"
		if strings.Contains(q["source_text"], "[cue_2]") {
			text = "lost markers"
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]string{"translated_text": text})
	})
	q := translationSample()
	result, err := service.translate(context.Background(), "", q)
	if err != nil || len(result.Cues) != 2 || calls != 3 {
		t.Fatal(result, err, calls)
	}
	calls = 0
	limited := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.Header().Set("Retry-After", "45")
		w.WriteHeader(429)
	})
	for i := 0; i < 2; i++ {
		_, err = limited.translate(context.Background(), "", q)
		failure, ok := err.(*translationError)
		if !ok || failure.status != 429 || failure.wait < 44 {
			t.Fatal(err)
		}
	}
	if calls != 1 {
		t.Fatalf("rate-limit fanout: %d", calls)
	}
}

func TestTranslationCancellationAndGate(t *testing.T) {
	var calls atomic.Int32
	started := make(chan struct{})
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.Copy(io.Discard, r.Body)
		calls.Add(1)
		close(started)
		<-r.Context().Done()
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error)
	go func() { _, err := service.translate(ctx, "", translationSample()); done <- err }()
	<-started
	ctx2, cancel2 := context.WithCancel(context.Background())
	cancel2()
	if _, err := service.translate(ctx2, "", translationSample()); err == nil {
		t.Fatal("queued cancellation ignored")
	}
	cancel()
	if err := <-done; err == nil {
		t.Fatal("active cancellation ignored")
	}
	if calls.Load() != 1 {
		t.Fatal("concurrent requests escaped gate")
	}
}

func TestTranslationEndpointValidationAndPrivateErrors(t *testing.T) {
	s := New(product.Config{}, "test", false, "")
	s.translation = translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Retry-After", "17")
		w.WriteHeader(429)
		fmt.Fprint(w, "private token detail")
	})
	payload, _ := json.Marshal(translationSample())
	w := httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("POST", "/api/subtitles/translate", strings.NewReader(string(payload))))
	if w.Code != 429 || w.Header().Get("Retry-After") != "17" || strings.Contains(w.Body.String(), "private") {
		t.Fatal(w.Code, w.Body.String())
	}
	invalid := translationSample()
	invalid.Target = "not-a-language"
	payload, _ = json.Marshal(invalid)
	w = httptest.NewRecorder()
	s.ServeHTTP(w, httptest.NewRequest("POST", "/api/subtitles/translate", strings.NewReader(string(payload))))
	if w.Code != 400 {
		t.Fatal(w.Code)
	}
	for _, source := range []string{"nor", "swe", "und"} {
		if v, ok := translationLanguage(source, true); !ok || v != "auto" {
			t.Fatal(source, v, ok)
		}
	}
	if v, ok := translationLanguage("no", false); ok || v == "nl" {
		t.Fatal("Norwegian must not become Dutch")
	}
	for _, alias := range []string{"zht", "zh-TW", "zh-TR", "zh-Hant"} {
		if v, ok := translationLanguage(alias, false); !ok || v != "zh-TW" {
			t.Fatal("HY requires zh-TW", alias, v, ok)
		}
	}
}

func TestTranslationCacheBoundedAndExpired(t *testing.T) {
	dir := t.TempDir()
	for i := 0; i < 260; i++ {
		path := filepath.Join(dir, fmt.Sprintf("%03d.json", i))
		_ = os.WriteFile(path, []byte(`{}`), 0600)
	}
	old := filepath.Join(dir, "old.json")
	_ = os.WriteFile(old, []byte(`{}`), 0600)
	_ = os.Chtimes(old, time.Now().Add(-31*24*time.Hour), time.Now().Add(-31*24*time.Hour))
	pruneTranslations(dir)
	entries, _ := os.ReadDir(dir)
	if len(entries) != 256 {
		t.Fatal(len(entries))
	}
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal("old translation survived")
	}
	// Byte budget is independent of entry count.
	path := filepath.Join(dir, "large.json")
	f, _ := os.Create(path)
	_, _ = io.CopyN(f, strings.NewReader(strings.Repeat("x", 9<<20)), 9<<20)
	_ = f.Close()
	pruneTranslations(dir)
	entries, _ = os.ReadDir(dir)
	var size int64
	for _, e := range entries {
		info, _ := e.Info()
		size += info.Size()
	}
	if size > 8<<20 {
		t.Fatal(size)
	}
}

func TestSingleSubtitleUsesPlainProviderInputAndStableLocalID(t *testing.T) {
	for _, reply := range []string{"我们一起走吧。", "[cue_1] 我们一起走吧。"} {
		t.Run(reply, func(t *testing.T) {
			q := translationSample()
			q.Cues = q.Cues[:1]
			service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, "anon") {
					fmt.Fprint(w, `{"userId":"u","token":"t"}`)
					return
				}
				var body map[string]string
				json.NewDecoder(r.Body).Decode(&body)
				if body["source_text"] != q.Cues[0].Text {
					t.Error("single cue still depends on a synthetic marker", body["source_text"])
				}
				w.Header().Set("Content-Type", "application/json")
				json.NewEncoder(w).Encode(map[string]string{"translated_text": reply})
			})
			result, err := service.translate(context.Background(), "", q)
			if err != nil || len(result.Cues) != 1 || result.Cues[0].ID != q.Cues[0].ID || result.Cues[0].Text != "我们一起走吧。" {
				t.Fatal(result, err)
			}
		})
	}
}
func TestSingleSubtitleStreamNeedsNormalCompletion(t *testing.T) {
	for _, complete := range []bool{false, true} {
		t.Run(fmt.Sprint(complete), func(t *testing.T) {
			service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, "anon") {
					fmt.Fprint(w, `{"userId":"u","token":"t"}`)
					return
				}
				w.Header().Set("Content-Type", "text/event-stream")
				frame(w, "未闭合")
				if complete {
					fmt.Fprint(w, "data: [DONE]\n\n")
				}
			})
			q := translationSample()
			q.Cues = q.Cues[:1]
			var delivered []translationCue
			_, err := service.translateUpdates(context.Background(), "", q, func(c translationCue) error { delivered = append(delivered, c); return nil })
			if complete {
				if err != nil || len(delivered) != 1 {
					t.Fatal(delivered, err)
				}
			} else if err == nil || len(delivered) != 0 {
				t.Fatal("unfinished single subtitle was delivered", delivered, err)
			}
		})
	}
}

package server

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	product "tv.flick.local"
)

func frame(w http.ResponseWriter, text string) {
	b, _ := json.Marshal(map[string]any{"choices": []any{map[string]any{"delta": map[string]string{"content": text}}}})
	fmt.Fprintf(w, "data: %s\n\n", b)
	w.(http.Flusher).Flush()
}
func waitSignal(t *testing.T, ch <-chan struct{}) {
	t.Helper()
	select {
	case <-ch:
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for event")
	}
}
func TestCueStreamEveryBoundaryMultilineAndUnclosedTail(t *testing.T) {
	text := "[cue_1] 你好\n第二行的正文提到 [cue_2] 仍是正文\n[cue_2] 最后一条"
	for step := 1; step <= len(text); step++ {
		var output []translationCue
		p := cueStream{cues: translationSample().Cues, emit: func(c translationCue) error { output = append(output, c); return nil }}
		for at := 0; at < len(text); at += step {
			if err := p.feed(text[at:min(at+step, len(text))]); err != nil {
				t.Fatal(step, err)
			}
		}
		if len(output) != 1 || !strings.Contains(output[0].Text, "仍是正文") {
			t.Fatal("chunk boundary corrupted a multiline caption", step, output)
		}
		if err := p.finish(); err != nil || len(output) != 2 {
			t.Fatal(step, output, err)
		}
	}
	for _, text := range []string{"[cue_1] 前缀\n[cue_3] 错号", "[cue_1] 前缀\n[cue_1] 重复", "[cue_1] 前缀\n[cue_99] 越界", "前言\n[cue_1] 正文"} {
		p := cueStream{cues: translationSample().Cues}
		err := p.feed(text)
		if err == nil {
			err = p.finish()
		}
		if err == nil {
			t.Fatal("bad mapping accepted", text)
		}
	}
}
func TestUrgentLaneBypassesBackgroundAndSharesAuth(t *testing.T) {
	bgStarted := make(chan struct{})
	release := make(chan struct{})
	defer close(release)
	var auth, calls atomic.Int32
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "anon") {
			auth.Add(1)
			fmt.Fprint(w, `{"userId":"u","token":"t"}`)
			return
		}
		var q map[string]string
		json.NewDecoder(r.Body).Decode(&q)
		calls.Add(1)
		if strings.Contains(q["source_text"], "background") {
			close(bgStarted)
			select {
			case <-release:
			case <-r.Context().Done():
				return
			}
		}
		w.Header().Set("Content-Type", "text/event-stream")
		frame(w, "[cue_1] 已完成")
		fmt.Fprint(w, "data: [DONE]\n\n")
	})
	bg := translationSample()
	bg.Cues = []translationCue{{ID: "bg", Text: "background"}}
	bg.Priority = "background"
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	bgDone := make(chan error, 1)
	go func() { _, err := service.translate(ctx, "", bg); bgDone <- err }()
	waitSignal(t, bgStarted)
	urgent := bg
	urgent.Priority = "urgent"
	urgent.Cues = []translationCue{{ID: "now", Text: "urgent"}}
	urgentCtx, stop := context.WithTimeout(context.Background(), time.Second)
	defer stop()
	res, err := service.translate(urgentCtx, "", urgent)
	if err != nil || len(res.Cues) != 1 || res.Cues[0].Text != "已完成" {
		t.Fatal("urgent waited behind background", res, err)
	}
	if auth.Load() != 1 || calls.Load() != 2 {
		t.Fatal("auth or lanes duplicated", auth.Load(), calls.Load())
	}
	cancel()
	select {
	case <-bgDone:
	case <-time.After(time.Second):
		t.Fatal("background cancellation stuck")
	}
}
func TestInFlightSubscriptionDoesNotDuplicateAndOneCancelDoesNotKillOther(t *testing.T) {
	started := make(chan struct{})
	release := make(chan struct{})
	var calls atomic.Int32
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "anon") {
			fmt.Fprint(w, `{"userId":"u","token":"t"}`)
			return
		}
		calls.Add(1)
		close(started)
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		frame(w, "[cue_1] 共用结果")
		fmt.Fprint(w, "data: [DONE]\n\n")
	})
	q := cueCacheSample(t)
	q.Cues = q.Cues[:1]
	q.Priority = "background"
	ctx, cancel := context.WithCancel(context.Background())
	first := make(chan error, 1)
	go func() { _, e := service.translate(ctx, "", q); first <- e }()
	waitSignal(t, started)
	secondQ := q
	secondQ.Priority = "urgent"
	secondQ.DocumentID = "other-session"
	secondQ.Cues = append([]translationCue{}, q.Cues...)
	secondQ.Cues[0].ID = "subscriber-id"
	second := make(chan translationResponse, 1)
	errCh := make(chan error, 1)
	go func() { res, e := service.translate(context.Background(), "", secondQ); second <- res; errCh <- e }()
	deadline := time.Now().Add(time.Second)
	for {
		service.flightsMu.Lock()
		f := service.flights[translationFlightKey(q, q.Cues[0])]
		joined := f != nil && len(f.watchers) == 2
		service.flightsMu.Unlock()
		if joined {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("subscriber did not join")
		}
		time.Sleep(time.Millisecond)
	}
	cancel()
	<-first
	close(release)
	res := <-second
	if err := <-errCh; err != nil || len(res.Cues) != 1 || res.Cues[0].ID != "subscriber-id" || calls.Load() != 1 {
		t.Fatal(res, err, calls.Load())
	}
}
func TestQueuedCuePromotesBeforeBackgroundSlotOpens(t *testing.T) {
	service, requests := successfulCueTranslator(t)
	service.bgSem <- struct{}{}
	q := cueCacheSample(t)
	q.Cues = q.Cues[:1]
	q.Priority = "background"
	done := make(chan error, 1)
	go func() { _, err := service.translate(context.Background(), "", q); done <- err }()
	deadline := time.Now().Add(time.Second)
	for {
		service.flightsMu.Lock()
		f := service.flights[translationFlightKey(q, q.Cues[0])]
		queued := f != nil && !f.job.started
		service.flightsMu.Unlock()
		if queued {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("background did not queue")
		}
		time.Sleep(time.Millisecond)
	}
	urgent := q
	urgent.Priority = "urgent"
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	res, err := service.translate(ctx, "", urgent)
	if err != nil || len(res.Cues) != 1 {
		t.Fatal("queued cue could not promote", err, res)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	<-service.bgSem
	if len(*requests) != 1 {
		t.Fatal("promoted cue translated twice", *requests)
	}
}
func TestStreamClosedPrefixArrivesAndPersistsBeforeProviderEOF(t *testing.T) {
	ready := make(chan struct{})
	release := make(chan struct{})
	defer close(release)
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "anon") {
			fmt.Fprint(w, `{"userId":"u","token":"t"}`)
			return
		}
		w.Header().Set("Content-Type", "text/event-stream")
		frame(w, "[cue_1] 完整的第一句\n[cue_2] 尚未完成")
		close(ready)
		select {
		case <-release:
		case <-r.Context().Done():
			return
		}
		// Real EOF without stop/DONE must not complete the second caption.
	})
	s := New(product.Load(), "stream", false, "")
	s.translation = service
	dir := t.TempDir()
	s.OpenState(dir)
	host := httptest.NewServer(s)
	defer host.Close()
	q := cueCacheSample(t)
	body, _ := json.Marshal(q)
	req, _ := http.NewRequest("POST", host.URL+"/api/subtitles/translate", strings.NewReader(string(body)))
	req.Header.Set("Accept", "application/x-ndjson")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	scan := bufio.NewScanner(res.Body)
	var cue translationCue
	waitSignal(t, ready)
	for scan.Scan() {
		var e struct {
			Type string
			Cue  translationCue
		}
		json.Unmarshal(scan.Bytes(), &e)
		if e.Type == "cue" {
			cue = e.Cue
			break
		}
	}
	if cue.ID != q.Cues[0].ID || cue.Text != "完整的第一句" {
		t.Fatal("first cue held until EOF", cue)
	}
	// A second request can read the journal while the provider lane is still busy.
	deadline := time.Now().Add(time.Second)
	for {
		doc := service.journal.load(dir, *q.Cache, q.Target)
		if len(doc.Entries) == 1 {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("closed prefix not persisted")
		}
		time.Sleep(time.Millisecond)
	}
	cached := q
	cached.Cues = cached.Cues[:1]
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	hit, err := service.translate(ctx, dir, cached)
	if err != nil || !hit.Cached {
		t.Fatal("cache blocked on provider", hit, err)
	}
	res.Body.Close()
	doc := service.journal.load(dir, *q.Cache, q.Target)
	if len(doc.Entries) != 1 {
		t.Fatal("unfinished tail was persisted", doc)
	}
}
func TestStreamEOFReportsFailureAndRetainsOnlyClosedPrefix(t *testing.T) {
	var output []translationCue
	reader := strings.NewReader("data: {\"choices\":[{\"delta\":{\"content\":\"[cue_1] 完整\\n[cue_2] 半句\"}}]}\n\n")
	p := cueStream{cues: translationSample().Cues, emit: func(c translationCue) error { output = append(output, c); return nil }}
	_, err := readHYTranslationDelta(reader, "text/event-stream", p.feed)
	if err == nil || len(output) != 1 || output[0].Text != "完整" {
		t.Fatal(output, err)
	}
}

func TestSSEStopFrameWithContentAndUnterminatedEOFConfirmsLastCue(t *testing.T) {
	input := `data: {"choices":[{"delta":{"content":"[cue_1] 第一条\n[cue_2] 最后一条"},"finish_reason":"stop"}]}`
	p := cueStream{cues: translationSample().Cues}
	text, meta, err := readHYTranslationDetailed(strings.NewReader(input), "text/event-stream", p.feed)
	if err != nil || meta.FinishReason != "stop" || meta.GotDoneMarker || text == "" {
		t.Fatal("正常 stop 帧内容或无换行 EOF 丢失", text, meta, err)
	}
	if err := p.finish(); err != nil || len(p.complete) != 2 || p.complete[1].Text != "最后一条" {
		t.Fatal("正常 stop 未确认最后一条", p.complete, err)
	}
}

func TestSSELengthFinishRetainsOnlyConfirmedPrefix(t *testing.T) {
	input := `data: {"choices":[{"delta":{"content":"[cue_1] 已闭合\n[cue_2] 未完成"},"finish_reason":"length"}]}`
	p := cueStream{cues: translationSample().Cues}
	text, meta, err := readHYTranslationDetailed(strings.NewReader(input), "text/event-stream", p.feed)
	var failure *translationError
	if !errors.As(err, &failure) || failure.code != "incomplete" || meta.FinishReason != "length" || meta.GotDoneMarker {
		t.Fatal("length finish 被当成正常结束", text, meta, err)
	}
	if len(p.complete) != 1 || p.complete[0].Text != "已闭合" {
		t.Fatal("确认前缀未保留，或未闭合末句被确认", p.complete)
	}
}

func TestSSEContentFilterDoesNotConfirmTheFinalCue(t *testing.T) {
	input := `data: {"choices":[{"delta":{"content":"[cue_1] 未完成"},"finish_reason":"content_filter"}]}`
	p := cueStream{cues: translationSample().Cues[:1]}
	_, meta, err := readHYTranslationDetailed(strings.NewReader(input), "text/event-stream", p.feed)
	var failure *translationError
	if !errors.As(err, &failure) || failure.code != "filtered" || meta.FinishReason != "content_filter" || meta.FailureReason != "finish_reason_content_filter" || len(p.complete) != 0 {
		t.Fatal("过滤帧被错误地确认为完整字幕", meta, p.complete, err)
	}
}

func TestMappingErrorCaptureReadsTheBoundedProviderTail(t *testing.T) {
	input := "data: {\"choices\":[{\"delta\":{\"content\":\"[cue_2] 错号\"}}]}\n\n" +
		"data: {\"choices\":[{\"delta\":{\"content\":\" 后续原始输出\"}}]}\n\n" +
		"data: [DONE]\n\n"
	p := cueStream{cues: translationSample().Cues}
	text, meta, err := readHYTranslationDetailed(strings.NewReader(input), "text/event-stream", p.feed)
	var failure *translationError
	if !errors.As(err, &failure) || failure.code != "mapping" || !meta.GotDoneMarker || !strings.Contains(text, "后续原始输出") {
		t.Fatal("映射失败时未收齐有界诊断尾部", text, meta, err)
	}
}

func TestSSEDoneMarkerAtUnterminatedEOFIsRecognized(t *testing.T) {
	input := "data: {\"choices\":[{\"delta\":{\"content\":\"完成\"}}]}\n\ndata: [DONE]"
	text, meta, err := readHYTranslationDetailed(strings.NewReader(input), "text/event-stream", nil)
	if err != nil || text != "完成" || !meta.GotDoneMarker {
		t.Fatal("EOF 尾部无换行的 DONE 未识别", text, meta, err)
	}
}

func TestPureSymbolSubtitlesBypassTheTranslationSchedulerAndKeepOriginalMarkup(t *testing.T) {
	service := newTranslationService()
	cues := []translationCue{
		{ID: "music", Text: `{\an8}♪`},
		{ID: "year", Text: `<i>1998</i>`},
		{ID: "punctuation", Text: "... —"},
	}
	var emitted []translationCue
	got, err := service.scheduled(context.Background(), translationRequest{DocumentID: "test", Source: "en", Target: "zh"}, cues, func(c translationCue) error {
		emitted = append(emitted, c)
		return nil
	})
	if err != nil || len(got) != len(cues) || len(emitted) != len(cues) {
		t.Fatal(got, emitted, err)
	}
	for i := range cues {
		if got[i] != cues[i] || emitted[i] != cues[i] {
			t.Fatalf("passthrough altered cue %d: got=%+v emitted=%+v", i, got[i], emitted[i])
		}
	}
	if len(service.flights) != 0 || service.subscribers != 0 {
		t.Fatal("纯符号字幕占用了翻译调度器", len(service.flights), service.subscribers)
	}
	if passThroughSubtitle(translationCue{Text: "♪ Hello"}) || passThroughSubtitle(translationCue{Text: "[sighs]"}) {
		t.Fatal("包含文字的字幕被错误地直通")
	}
}
func TestSharedCooldownDoesNotShortenAcrossLanes(t *testing.T) {
	service := newTranslationService()
	r := &http.Response{StatusCode: 429, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(""))}
	r.Header.Set("Retry-After", "30")
	service.httpError(r)
	old := service.cooldownUntil.Load()
	r.Header.Set("Retry-After", "1")
	service.httpError(r)
	if service.cooldownUntil.Load() < old || service.checkCooldown() == nil {
		t.Fatal("shared cooldown waterline decreased")
	}
}

func TestSimultaneousLaneAuthRefreshIsSingleFlight(t *testing.T) {
	authStarted := make(chan struct{})
	releaseAuth := make(chan struct{})
	var auth, calls atomic.Int32
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "anon") {
			if auth.Add(1) == 1 {
				close(authStarted)
			}
			<-releaseAuth
			fmt.Fprint(w, `{"userId":"u","token":"t"}`)
			return
		}
		calls.Add(1)
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"translated_text":"[cue_1] 结果"}`)
	})
	results := make(chan error, 2)
	for _, lane := range []string{"urgent", "background"} {
		q := translationSample()
		q.Priority = lane
		q.Cues = []translationCue{{ID: lane, Text: "Different " + lane}}
		go func() { _, err := service.translate(context.Background(), "", q); results <- err }()
	}
	waitSignal(t, authStarted)
	close(releaseAuth)
	for i := 0; i < 2; i++ {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	if auth.Load() != 1 || calls.Load() != 2 {
		t.Fatal(auth.Load(), calls.Load())
	}
}

func TestLastSubscriberCancellationReleasesQueuedState(t *testing.T) {
	service := newTranslationService()
	service.bgSem <- struct{}{}
	defer func() { <-service.bgSem }()
	q := translationSample()
	q.Cues = q.Cues[:1]
	for i := 0; i < 25; i++ {
		ctx, cancel := context.WithCancel(context.Background())
		done := make(chan error, 1)
		go func() { _, err := service.translate(ctx, "", q); done <- err }()
		deadline := time.Now().Add(time.Second)
		for {
			service.flightsMu.Lock()
			queued := service.subscribers == 1
			service.flightsMu.Unlock()
			if queued {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("request did not register")
			}
			time.Sleep(time.Millisecond)
		}
		cancel()
		if err := <-done; err == nil {
			t.Fatal("cancelled request succeeded")
		}
		service.flightsMu.Lock()
		flights, subscribers := len(service.flights), service.subscribers
		service.flightsMu.Unlock()
		if flights != 0 || subscribers != 0 {
			t.Fatal("cancelled cue retained state", flights, subscribers)
		}
	}
}
func TestLate401CannotInvalidateOtherLanesRefreshedToken(t *testing.T) {
	secondOld := make(chan struct{})
	refreshed := make(chan struct{})
	var refresh atomic.Int32
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "anon") {
			refresh.Add(1)
			fmt.Fprint(w, `{"userId":"u","token":"new"}`)
			close(refreshed)
			return
		}
		var body map[string]string
		json.NewDecoder(r.Body).Decode(&body)
		if r.Header.Get("X-Token") == "old" {
			if strings.Contains(body["source_text"], "first") {
				select {
				case <-secondOld:
				case <-r.Context().Done():
					return
				}
			} else {
				close(secondOld)
				select {
				case <-refreshed:
				case <-r.Context().Done():
					return
				}
			}
			w.WriteHeader(401)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"translated_text":"[cue_1] 完成"}`)
	})
	service.token = "old"
	service.user = "u"
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	results := make(chan error, 2)
	for i, lane := range []string{"urgent", "background"} {
		q := translationSample()
		q.Priority = lane
		text := "first"
		if i == 1 {
			text = "second"
		}
		q.Cues = []translationCue{{ID: text, Text: text}}
		go func() { _, err := service.translate(ctx, "", q); results <- err }()
	}
	for i := 0; i < 2; i++ {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	if refresh.Load() != 1 {
		t.Fatal("late 401 caused a second login", refresh.Load())
	}
}

func TestQueuedCueCanPromoteDuringSharedAuthentication(t *testing.T) {
	authStarted := make(chan struct{})
	releaseAuth := make(chan struct{})
	urgentStarted := make(chan struct{})
	var auth atomic.Int32
	service := translationMock(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "anon") {
			if auth.Add(1) == 1 {
				close(authStarted)
			}
			select {
			case <-releaseAuth:
			case <-r.Context().Done():
				return
			}
			fmt.Fprint(w, `{"userId":"u","token":"t"}`)
			return
		}
		close(urgentStarted)
		w.Header().Set("Content-Type", "application/json")
		fmt.Fprint(w, `{"translated_text":"[cue_1] 已提升"}`)
	})
	q := cueCacheSample(t)
	q.Cues = q.Cues[:1]
	q.Priority = "background"
	results := make(chan error, 2)
	go func() { _, err := service.translate(context.Background(), "", q); results <- err }()
	waitSignal(t, authStarted)
	urgent := q
	urgent.Priority = "urgent"
	go func() { _, err := service.translate(context.Background(), "", urgent); results <- err }()
	deadline := time.Now().Add(time.Second)
	for {
		service.flightsMu.Lock()
		f := service.flights[translationFlightKey(q, q.Cues[0])]
		promoted := f != nil && f.job.lane == "urgent"
		service.flightsMu.Unlock()
		if promoted {
			break
		}
		if time.Now().After(deadline) {
			close(releaseAuth)
			t.Fatal("identity lookup blocked queued-cue promotion behind auth")
		}
		time.Sleep(time.Millisecond)
	}
	close(releaseAuth)
	waitSignal(t, urgentStarted)
	for i := 0; i < 2; i++ {
		if err := <-results; err != nil {
			t.Fatal(err)
		}
	}
	if auth.Load() != 1 {
		t.Fatal("promotion cancelled a shared auth refresh", auth.Load())
	}
}

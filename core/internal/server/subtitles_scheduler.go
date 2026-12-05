package server

import (
	"context"
	"crypto/sha256"
	"fmt"
	"time"
)

const maxTranslationFlights = 192

type translationFlight struct {
	key      string
	cue      translationCue
	job      *translationJob
	watchers map[chan struct{}]bool
	done     bool
	result   string
	err      error
}
type translationJob struct {
	lane           string
	source, target string
	ctx            context.Context
	cancel         context.CancelFunc
	flights        []*translationFlight
	started        bool
	preparing      bool
}

func (t *translationService) checkCooldown() error {
	remaining := time.Until(time.Unix(0, t.cooldownUntil.Load()))
	if remaining > 0 {
		return &translationError{429, "rate_limited", int(remaining.Seconds()) + 1}
	}
	return nil
}
func translationFlightKey(q translationRequest, c translationCue) string {
	scope := q.DocumentID + ":" + q.Source
	if q.Cache != nil {
		scope = fmt.Sprintf("%s:%d:%d:%s", q.Cache.Hash, q.Cache.FileID, q.Cache.Track.ID, q.Cache.Track.Codec)
	}
	return fmt.Sprintf("%x", sha256.Sum256([]byte(scope+":"+q.Target+":"+savedCueKey(c))))
}
func signalFlight(f *translationFlight) {
	for ch := range f.watchers {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}
func (t *translationService) finishFlight(f *translationFlight, text string, err error) {
	if f.done {
		return
	}
	f.done = true
	f.result = text
	f.err = err
	signalFlight(f)
	if len(f.watchers) == 0 && t.flights[f.key] == f {
		delete(t.flights, f.key)
	}
}

// Stable cue keys deduplicate both lanes. A queued background cue can move to
// urgent; once its provider request starts, later consumers only subscribe.
func (t *translationService) scheduled(ctx context.Context, q translationRequest, cues []translationCue, emit func(translationCue) error) ([]translationCue, error) {
	work := make([]translationCue, 0, len(cues))
	ready := make(map[string]translationCue, len(cues))
	for _, cue := range cues {
		if !passThroughSubtitle(cue) {
			work = append(work, cue)
			continue
		}
		result := translationCue{ID: cue.ID, Text: cue.Text}
		ready[cue.ID] = result
		if emit != nil {
			if err := emit(result); err != nil {
				return compactTranslations(mapTranslations(cues, ready)), err
			}
		}
	}
	if len(work) == 0 {
		return mapTranslations(cues, ready), nil
	}
	translated, err := t.scheduledProvider(ctx, q, work, emit)
	for _, cue := range translated {
		ready[cue.ID] = cue
	}
	return mapTranslations(cues, ready), err
}

func mapTranslations(cues []translationCue, values map[string]translationCue) []translationCue {
	result := make([]translationCue, 0, len(values))
	for _, cue := range cues {
		if translated, ok := values[cue.ID]; ok {
			result = append(result, translated)
		}
	}
	return result
}

func (t *translationService) scheduledProvider(ctx context.Context, q translationRequest, cues []translationCue, emit func(translationCue) error) ([]translationCue, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	notify := make(chan struct{}, 1)
	lane := q.Priority
	if lane == "" {
		lane = "background"
	}
	t.flightsMu.Lock()
	newCount := 0
	for _, c := range cues {
		if t.flights[translationFlightKey(q, c)] == nil {
			newCount++
		}
	}
	if t.subscribers >= 64 || len(t.flights)+newCount > maxTranslationFlights {
		t.flightsMu.Unlock()
		return nil, &translationError{503, "busy", 1}
	}
	t.subscribers++
	jobCtx, cancel := context.WithTimeout(context.Background(), 65*time.Second)
	job := &translationJob{lane: lane, source: q.Source, target: q.Target, ctx: jobCtx, cancel: cancel}
	subscribed := make([]*translationFlight, 0, len(cues))
	for _, c := range cues {
		key := translationFlightKey(q, c)
		f := t.flights[key]
		if f == nil {
			f = &translationFlight{key: key, cue: c, job: job, watchers: map[chan struct{}]bool{}}
			t.flights[key] = f
			job.flights = append(job.flights, f)
		} else if !f.done && lane == "urgent" && f.job.lane == "background" && !f.job.started {
			previous := f.job
			f.job = job
			job.flights = append(job.flights, f)
			empty := true
			for _, other := range previous.flights {
				if other.job == previous && !other.done && len(other.watchers) > 0 {
					empty = false
					break
				}
			}
			if empty && !previous.preparing {
				previous.cancel()
			}
		}
		f.watchers[notify] = true
		subscribed = append(subscribed, f)
	}
	t.flightsMu.Unlock()
	if len(job.flights) > 0 {
		go t.runTranslationJob(job)
	} else {
		cancel()
	}
	defer func() {
		t.flightsMu.Lock()
		defer t.flightsMu.Unlock()
		t.subscribers--
		jobs := map[*translationJob]bool{}
		for _, f := range subscribed {
			delete(f.watchers, notify)
			jobs[f.job] = true
			if len(f.watchers) == 0 {
				if !f.done {
					t.finishFlight(f, "", context.Canceled)
				}
				if t.flights[f.key] == f {
					delete(t.flights, f.key)
				}
			}
		}
		for job := range jobs {
			live := false
			for _, f := range job.flights {
				if f.job == job && !f.done && len(f.watchers) > 0 {
					live = true
					break
				}
			}
			if !live {
				job.cancel()
			}
		}
	}()
	delivered := make([]bool, len(cues))
	values := make([]translationCue, len(cues))
	count := 0
	for {
		if err := ctx.Err(); err != nil {
			return compactTranslations(values), err
		}
		t.flightsMu.Lock()
		ready := []int{}
		var failure error
		for i, f := range subscribed {
			if delivered[i] || !f.done {
				continue
			}
			if f.err != nil {
				if failure == nil {
					failure = f.err
				}
				continue
			}
			values[i] = translationCue{ID: cues[i].ID, Text: f.result}
			delivered[i] = true
			ready = append(ready, i)
			count++
		}
		t.flightsMu.Unlock()
		for _, i := range ready {
			if emit != nil {
				if err := emit(values[i]); err != nil {
					return compactTranslations(values), err
				}
			}
		}
		if failure != nil {
			return compactTranslations(values), failure
		}
		if count == len(cues) {
			return values, nil
		}
		select {
		case <-notify:
		case <-ctx.Done():
			return compactTranslations(values), ctx.Err()
		}
	}
}
func compactTranslations(values []translationCue) []translationCue {
	out := []translationCue{}
	for _, c := range values {
		if c.Text != "" {
			out = append(out, c)
		}
	}
	return out
}
func (t *translationService) runTranslationJob(job *translationJob) {
	defer job.cancel()
	sem := t.bgSem
	if job.lane == "urgent" {
		sem = t.urgentSem
	}
	select {
	case sem <- struct{}{}:
		defer func() { <-sem }()
	case <-job.ctx.Done():
		t.failJob(job, job.ctx.Err())
		return
	}
	if err := job.ctx.Err(); err != nil {
		t.failJob(job, err)
		return
	}
	// Authentication is a shared preparation step, not provider dispatch. A
	// waiting cue can still be promoted while this lane refreshes credentials.
	t.flightsMu.Lock()
	job.preparing = true
	t.flightsMu.Unlock()
	if err := t.authorize(job.ctx); err != nil {
		t.failJob(job, err)
		return
	}
	t.flightsMu.Lock()
	active := []*translationFlight{}
	cues := []translationCue{}
	for _, f := range job.flights {
		if f.job != job || f.done {
			continue
		}
		if len(f.watchers) == 0 {
			t.finishFlight(f, "", context.Canceled)
			continue
		}
		active = append(active, f)
		cues = append(cues, f.cue)
	}
	job.started = true
	t.flightsMu.Unlock()
	if len(cues) == 0 {
		return
	}
	if err := t.checkCooldown(); err != nil {
		t.failJob(job, err)
		return
	}
	byID := map[string]*translationFlight{}
	for _, f := range active {
		byID[f.cue.ID] = f
	}
	_, err := t.batchStream(job.ctx, cues, job.source, job.target, 0, func(c translationCue) error {
		t.flightsMu.Lock()
		defer t.flightsMu.Unlock()
		t.finishFlight(byID[c.ID], c.Text, nil)
		return nil
	})
	if err == nil {
		err = &translationError{502, "incomplete", 0}
	}
	t.failJob(job, err)
}
func (t *translationService) failJob(job *translationJob, err error) {
	t.flightsMu.Lock()
	defer t.flightsMu.Unlock()
	for _, f := range job.flights {
		if f.job == job && !f.done {
			t.finishFlight(f, "", err)
		}
	}
}

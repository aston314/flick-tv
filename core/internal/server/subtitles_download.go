package server

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"time"
)

// Only identical files share a write lock. Other downloads may proceed in two
// bounded slots, and a cancelled request never waits on a network-held mutex.
func (p *publicSubtitleService) lockDownload(ctx context.Context, id uint64) (func(), error) {
	return p.lockDownloadKey(ctx, strconv.FormatUint(id, 10))
}

func (p *publicSubtitleService) lockDownloadKey(ctx context.Context, key string) (func(), error) {
	for {
		p.mu.Lock()
		if p.downloads == nil {
			p.downloads = make(map[string]chan struct{})
		}
		if done := p.downloads[key]; done != nil {
			p.mu.Unlock()
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-done:
				continue
			}
		}
		done := make(chan struct{})
		p.downloads[key] = done
		p.mu.Unlock()
		return func() { p.mu.Lock(); delete(p.downloads, key); close(done); p.mu.Unlock() }, nil
	}
}

func (p *publicSubtitleService) fetchDownload(ctx context.Context, id uint64) ([]byte, int, error) {
	return p.fetchDownloadFrom(ctx, p.download+strconv.FormatUint(id, 10)+".srt")
}

func (p *publicSubtitleService) fetchDownloadFrom(ctx context.Context, target string) ([]byte, int, error) {
	return p.fetchDownloadFromHost(ctx, target, "")
}

func (p *publicSubtitleService) fetchDownloadFromHost(ctx context.Context, target, allowedHost string) ([]byte, int, error) {
	p.mu.Lock()
	if p.slots == nil {
		p.slots = make(chan struct{}, 2)
	}
	slots := p.slots
	p.mu.Unlock()
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	case <-ctx.Done():
		return nil, 0, subtitleNetworkError(ctx.Err())
	}
	client := *p.client
	client.Timeout = 20 * time.Second
	if allowedHost != "" {
		allowedHost = strings.ToLower(allowedHost)
		client.CheckRedirect = func(req *http.Request, via []*http.Request) error {
			port := req.URL.Port()
			if req.URL.Scheme != "https" || strings.ToLower(req.URL.Hostname()) != allowedHost ||
				(port != "" && port != "443") || len(via) >= 5 {
				return http.ErrUseLastResponse
			}
			return nil
		}
	}
	downloadLimit := int64(maxSubtitleBytes)
	if allowedHost != "" {
		downloadLimit = maxSupplementalDownload
	}
	for attempt := 1; attempt <= 2; attempt++ {
		started := time.Now()
		data, err := p.fetchWithLimit(ctx, target, &client, downloadLimit)
		if err == nil {
			return data, attempt, nil
		}
		var failure *subtitleFetchError
		if errors.As(err, &failure) {
			log.Printf("subtitle_download_attempt code=%s upstream_status=%d attempt=%d elapsed_ms=%d", failure.Code, failure.Status, attempt, time.Since(started).Milliseconds())
		}
		if attempt == 2 || ctx.Err() != nil || !errors.As(err, &failure) {
			return nil, attempt, err
		}
		retry := failure.Code == "network" || failure.Code == "timeout" || failure.Status == 408 || failure.Status == 429 || failure.Status >= 500
		// Respect long cooldowns rather than holding the user's request open or
		// immediately repeating a rate-limited request.
		if !retry || failure.RetryAfter > 2 {
			return nil, attempt, err
		}
		delay := 350 * time.Millisecond
		if failure.RetryAfter > 0 {
			delay = time.Duration(failure.RetryAfter) * time.Second
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return nil, attempt, subtitleNetworkError(ctx.Err())
		case <-timer.C:
		}
	}
	panic("unreachable subtitle retry")
}

func subtitleDownloadError(w http.ResponseWriter, err error, attempts int) {
	status, code, upstream, wait := http.StatusBadGateway, "invalid_subtitle", 0, 0
	var failure *subtitleFetchError
	if errors.As(err, &failure) {
		code, upstream, wait = failure.Code, failure.Status, failure.RetryAfter
		if code == "timeout" {
			status = http.StatusGatewayTimeout
		}
		if upstream == 429 {
			status = http.StatusTooManyRequests
		}
	}
	if wait > 0 {
		w.Header().Set("Retry-After", strconv.Itoa(wait))
	}
	writeJSON(w, status, map[string]interface{}{"error": err.Error(), "code": "subtitle_" + code, "upstreamStatus": upstream, "retryAfter": wait, "attempts": attempts})
}

func logSubtitleDownload(start time.Time, attempts int, cached bool, err error) {
	code, status := "ok", 0
	if err != nil {
		code = "invalid_subtitle"
		var failure *subtitleFetchError
		if errors.As(err, &failure) {
			code, status = failure.Code, failure.Status
		}
	}
	// No subtitle content, file URL, cookies or upstream response body.
	log.Printf("subtitle_download code=%s upstream_status=%d attempts=%d cached=%t elapsed_ms=%d", code, status, attempts, cached, time.Since(start).Milliseconds())
}

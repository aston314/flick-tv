package server

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptrace"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type onlineUpstreamFailure struct {
	provider   string
	status     int
	retryAfter int
	kind       string
}

func (e *onlineUpstreamFailure) Error() string {
	if e.kind == "no_resource" {
		return "当前视频源暂无对应资源"
	}
	if e.kind == "endpoint_unavailable" {
		return "当前视频源接口不可用，请切换视频源"
	}
	return fmt.Sprintf("%s 取源接口返回 HTTP %d，请稍后重试或切换视频源", e.provider, e.status)
}

type onlinePayloadFailure struct {
	provider string
	message  string
}

func (e *onlinePayloadFailure) Error() string { return e.provider + " " + e.message }

func onlineErrorCode(err error) string {
	var upstream *onlineUpstreamFailure
	var connection *onlineConnectionFailure
	var payload *onlinePayloadFailure
	switch {
	case err == nil:
		return "none"
	case errors.Is(err, context.Canceled):
		return "cancelled"
	case onlineRequestTimedOut(err):
		return "timeout"
	case errors.As(err, &upstream):
		if upstream.kind != "" {
			return upstream.kind
		}
		return "upstream_http"
	case errors.As(err, &connection):
		return "connection"
	case errors.As(err, &payload):
		return "invalid_response"
	default:
		return "upstream"
	}
}

// Fixed MacCMS search/detail endpoints do not encode a movie in the path:
// their 404 is an endpoint failure. ID-scoped lookup 404s mean no resource,
// except for explicit router errors or an HTML error page instead of JSON.
// Never log or return the response snippet used to distinguish those cases.
func onlineNotFoundKind(stage, contentType string, snippet []byte) string {
	if stage != "resolve" {
		return "endpoint_unavailable"
	}
	text := strings.ToLower(strings.TrimSpace(string(snippet)))
	if strings.HasPrefix(text, "<!doctype html") || strings.HasPrefix(text, "<html") || text == "404 page not found" || strings.HasPrefix(text, "cannot get ") || strings.HasPrefix(text, "cannot post ") {
		return "endpoint_unavailable"
	}
	var payload map[string]json.RawMessage
	if json.Unmarshal(snippet, &payload) == nil {
		payloads := []map[string]json.RawMessage{payload}
		var nested map[string]json.RawMessage
		if json.Unmarshal(payload["error"], &nested) == nil && nested != nil {
			payloads = append(payloads, nested)
		}
		for _, fields := range payloads {
			for _, key := range []string{"code", "error", "message"} {
				var value string
				if json.Unmarshal(fields[key], &value) == nil {
					value = strings.ToLower(strings.TrimSpace(value))
					if strings.HasPrefix(value, "cannot get ") || strings.HasPrefix(value, "cannot post ") || (strings.HasPrefix(value, "route ") || strings.HasPrefix(value, "endpoint ")) && strings.Contains(value, "not found") {
						return "endpoint_unavailable"
					}
					switch value {
					case "route_not_found", "endpoint_not_found", "unsupported_provider", "unknown_provider", "unsupported_source", "unknown_source", "route not found", "endpoint not found", "source not found", "provider not found", "not implemented":
						return "endpoint_unavailable"
					}
				}
			}
		}
		return "no_resource"
	}
	if strings.Contains(strings.ToLower(contentType), "text/html") {
		return "endpoint_unavailable"
	}
	return "no_resource"
}

func writeOnlineError(w http.ResponseWriter, err error) {
	body := map[string]interface{}{"error": err.Error(), "code": onlineErrorCode(err)}
	var upstream *onlineUpstreamFailure
	var connection *onlineConnectionFailure
	if errors.As(err, &upstream) {
		body["upstreamStatus"] = upstream.status
		if upstream.retryAfter > 0 {
			body["retryAfter"] = upstream.retryAfter
			w.Header().Set("Retry-After", strconv.Itoa(upstream.retryAfter))
		}
	}
	if errors.As(err, &connection) && connection.attempts > 0 {
		body["attempts"] = connection.attempts
	}
	writeJSON(w, http.StatusBadGateway, body)
}

type onlineNetworkEvent struct {
	RequestID   uint64    `json:"requestId"`
	At          time.Time `json:"at"`
	Provider    string    `json:"provider"`
	Stage       string    `json:"stage"`
	Attempts    int       `json:"attempts,omitempty"`
	Host        string    `json:"host"`
	Status      int       `json:"httpStatus"`
	Protocol    string    `json:"protocol,omitempty"`
	CacheHit    bool      `json:"cacheHit"`
	Reused      bool      `json:"connectionReused"`
	DNSMS       int64     `json:"dnsMs"`
	ConnectMS   int64     `json:"connectMs"`
	TLSMS       int64     `json:"tlsMs"`
	FirstByteMS int64     `json:"firstByteMs"`
	BodyMS      int64     `json:"bodyMs"`
	TotalMS     int64     `json:"totalMs"`
	ErrorCode   string    `json:"errorCode"`
	ErrorStage  string    `json:"errorStage,omitempty"`
}

// A small RAM-only journal survives logcat rollover. Never include request
// paths, search terms, media URLs, response bodies or authentication headers.
type onlineNetworkJournal struct {
	mu          sync.Mutex
	sequence    atomic.Uint64
	events      [128]onlineNetworkEvent
	next, count int
}

func (j *onlineNetworkJournal) record(e onlineNetworkEvent) {
	if j == nil {
		return
	}
	j.mu.Lock()
	j.events[j.next] = e
	j.next = (j.next + 1) % len(j.events)
	if j.count < len(j.events) {
		j.count++
	}
	j.mu.Unlock()
	log.Printf("online_network request=%d provider=%q stage=%s attempts=%d host=%s http_status=%d protocol=%s cache_hit=%t reused=%t dns_ms=%d connect_ms=%d tls_ms=%d first_byte_ms=%d body_ms=%d total_ms=%d code=%s error_stage=%s", e.RequestID, e.Provider, e.Stage, e.Attempts, e.Host, e.Status, e.Protocol, e.CacheHit, e.Reused, e.DNSMS, e.ConnectMS, e.TLSMS, e.FirstByteMS, e.BodyMS, e.TotalMS, e.ErrorCode, e.ErrorStage)
}

func (j *onlineNetworkJournal) snapshot() []onlineNetworkEvent {
	if j == nil {
		return []onlineNetworkEvent{}
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	result := make([]onlineNetworkEvent, j.count)
	for i := range result {
		result[i] = j.events[(j.next-j.count+i+len(j.events))%len(j.events)]
	}
	return result
}

func (s *Server) onlineDiagnostics(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		catalogError(w, 405, "GET required")
		return
	}
	writeJSON(w, 200, map[string]interface{}{"events": s.online.network.snapshot(), "cache": s.online.lookups.stats()})
}

func (s *onlineService) beginLookup(ctx context.Context) context.Context {
	if s.network == nil {
		return ctx
	}
	return context.WithValue(ctx, onlineRequestKey, s.network.sequence.Add(1))
}

// The network can succeed while decoding or line validation fails. Keep that
// outcome beside the HTTP timing instead of reporting HTTP 200 as full success.
func (s *onlineService) recordLookupResult(ctx context.Context, provider string, started time.Time, err error) {
	id, _ := ctx.Value(onlineRequestKey).(uint64)
	s.network.record(onlineNetworkEvent{RequestID: id, At: time.Now().UTC(), Provider: provider, Stage: "result", TotalMS: time.Since(started).Milliseconds(), ErrorCode: onlineErrorCode(err)})
}

func retryAfterSeconds(raw string) int {
	n, err := strconv.Atoi(raw)
	if err != nil {
		if t, e := http.ParseTime(raw); e == nil {
			n = int(time.Until(t).Seconds())
		}
	}
	if n < 0 {
		return 0
	}
	if n > 3600 {
		return 3600
	}
	return n
}

// Fetch bounded JSON metadata with phase timing; source parsers decide whether
// the successful response is worth caching after validating its contents.
func (s *onlineService) onlineMetadata(ctx context.Context, client *http.Client, provider, stage string, req *http.Request, maxBytes int64) (data []byte, hit bool, err error) {
	id, _ := ctx.Value(onlineRequestKey).(uint64)
	event := onlineNetworkEvent{RequestID: id, At: time.Now().UTC(), Provider: provider, Stage: stage, Host: req.URL.Hostname(), ErrorCode: "none"}
	if cached, ok := s.lookups.get(ctx, req.URL.String()); ok {
		event.CacheHit = true
		event.Status = 200
		s.network.record(event)
		return cached, true, nil
	}
	if ctx.Err() != nil {
		return nil, false, onlineConnectionError(provider, ctx.Err())
	}
	started := time.Now()
	phase := "request"
	var mu sync.Mutex
	var dns, tlsStart time.Time
	var bodyStarted time.Time
	connections := make(map[string]time.Time)
	trace := &httptrace.ClientTrace{
		DNSStart: func(httptrace.DNSStartInfo) { mu.Lock(); dns = time.Now(); phase = "dns"; mu.Unlock() },
		DNSDone: func(info httptrace.DNSDoneInfo) {
			mu.Lock()
			if !dns.IsZero() {
				event.DNSMS += time.Since(dns).Milliseconds()
			}
			if info.Err == nil {
				phase = "connect"
			}
			mu.Unlock()
		},
		ConnectStart: func(network, addr string) {
			mu.Lock()
			connections[network+addr] = time.Now()
			phase = "connect"
			mu.Unlock()
		},
		ConnectDone: func(network, addr string, _ error) {
			mu.Lock()
			if t, ok := connections[network+addr]; ok {
				if ms := time.Since(t).Milliseconds(); ms > event.ConnectMS {
					event.ConnectMS = ms
				}
			}
			mu.Unlock()
		},
		TLSHandshakeStart: func() { mu.Lock(); tlsStart = time.Now(); phase = "tls"; mu.Unlock() },
		TLSHandshakeDone: func(tls.ConnectionState, error) {
			mu.Lock()
			if !tlsStart.IsZero() {
				event.TLSMS = time.Since(tlsStart).Milliseconds()
			}
			mu.Unlock()
		},
		GotConn: func(info httptrace.GotConnInfo) {
			mu.Lock()
			event.Reused = info.Reused
			phase = "headers"
			mu.Unlock()
		},
		GotFirstResponseByte: func() { mu.Lock(); event.FirstByteMS = time.Since(started).Milliseconds(); mu.Unlock() },
	}
	defer func() {
		mu.Lock()
		event.TotalMS = time.Since(started).Milliseconds()
		if !bodyStarted.IsZero() {
			event.BodyMS = time.Since(bodyStarted).Milliseconds()
		}
		event.ErrorCode = onlineErrorCode(err)
		if err != nil {
			event.ErrorStage = phase
		}
		copy := event
		mu.Unlock()
		s.network.record(copy)
	}()
	requestTraceCtx := httptrace.WithClientTrace(ctx, trace)
	budgetCtx, cancelBudget := upstreamRequestBudget(requestTraceCtx, client)
	defer cancelBudget()
	response, cancelRequest, attempts, requestErr := doGETWithRetry(budgetCtx, client, req)
	defer func() { cancelRequest() }()
	event.Attempts = attempts
	if requestErr != nil {
		return nil, false, onlineConnectionError(provider, requestErr, attempts)
	}
	mu.Lock()
	event.Status = response.StatusCode
	event.Protocol = response.Proto
	phase = "body"
	mu.Unlock()
	if response.StatusCode != http.StatusOK {
		defer response.Body.Close()
		mu.Lock()
		phase = "http_status"
		mu.Unlock()
		failure := &onlineUpstreamFailure{provider: provider, status: response.StatusCode, retryAfter: retryAfterSeconds(response.Header.Get("Retry-After"))}
		if response.StatusCode == http.StatusNotFound {
			var snippet []byte
			if stage == "resolve" {
				// A slow error body must not turn a known 404 into another long wait.
				timer := time.AfterFunc(200*time.Millisecond, cancelRequest)
				snippet, _ = io.ReadAll(io.LimitReader(response.Body, 4096))
				timer.Stop()
			}
			if errors.Is(ctx.Err(), context.Canceled) {
				return nil, false, onlineConnectionError(provider, ctx.Err(), attempts)
			}
			failure.kind = onlineNotFoundKind(stage, response.Header.Get("Content-Type"), snippet)
			failure.retryAfter = 0
		}
		return nil, false, failure
	}
	bodyStarted = time.Now()
	data, response, cancelRequest, attempts, err = readResponseBodyWithRetry(budgetCtx, client, req, response, cancelRequest, attempts, maxBytes)
	event.Attempts = attempts
	if response != nil {
		mu.Lock()
		event.Status = response.StatusCode
		event.Protocol = response.Proto
		mu.Unlock()
		defer response.Body.Close()
	}
	if err != nil {
		return nil, false, onlineConnectionError(provider, err, attempts)
	}
	if response == nil {
		return nil, false, onlineConnectionError(provider, errors.New("empty upstream response"), attempts)
	}
	if response.StatusCode != http.StatusOK {
		mu.Lock()
		phase = "http_status"
		mu.Unlock()
		failure := &onlineUpstreamFailure{provider: provider, status: response.StatusCode, retryAfter: retryAfterSeconds(response.Header.Get("Retry-After"))}
		if response.StatusCode == http.StatusNotFound {
			var snippet []byte
			if stage == "resolve" {
				timer := time.AfterFunc(200*time.Millisecond, cancelRequest)
				snippet, _ = io.ReadAll(io.LimitReader(response.Body, 4096))
				timer.Stop()
			}
			if errors.Is(ctx.Err(), context.Canceled) {
				return nil, false, onlineConnectionError(provider, ctx.Err(), attempts)
			}
			failure.kind = onlineNotFoundKind(stage, response.Header.Get("Content-Type"), snippet)
			failure.retryAfter = 0
		}
		return nil, false, failure
	}
	if int64(len(data)) > maxBytes {
		return nil, false, &onlinePayloadFailure{provider: provider, message: "返回的数据过大，请重试"}
	}
	return data, false, nil
}

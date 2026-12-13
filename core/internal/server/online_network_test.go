package server

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"strings"
	"testing"
	"time"

	product "tv.flick.local"
)

func TestOnlineUpstreamHTTPStatusAndRetryAfterSurviveAPI(t *testing.T) {
	for _, status := range []int{429, 502, 503} {
		s := New(product.Load(), "test", false, "")
		calls := 0
		s.online.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
			calls++
			return &http.Response{StatusCode: status, Header: http.Header{"Retry-After": []string{"12"}}, Body: io.NopCloser(strings.NewReader("private error"))}, nil
		})
		for i := 0; i < 2; i++ {
			res := send(t, s, "POST", "/api/player/online", `{"provider":"cinejoy","kind":"movie","tmdbId":603}`)
			var body struct {
				Code                       string
				UpstreamStatus, RetryAfter int
			}
			if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
				t.Fatal(err)
			}
			if res.Code != 502 || body.Code != "upstream_http" || body.UpstreamStatus != status || body.RetryAfter != 12 || res.Header().Get("Retry-After") != "12" || strings.Contains(res.Body.String(), "private error") {
				t.Fatal(res.Code, res.Body.String())
			}
		}
		if calls != 2 {
			t.Fatal("HTTP failure was cached or automatically retried", calls)
		}
	}
}

func TestOnlineConnectionFailureReportsInternalAttemptsForUI(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	calls := 0
	s.online.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
		calls++
		return nil, &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("temporary connect failure")}
	})
	response := send(t, s, "POST", "/api/player/online", `{"provider":"hexa","kind":"movie","tmdbId":603}`)
	var body struct {
		Code     string `json:"code"`
		Attempts int    `json:"attempts"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if response.Code != http.StatusBadGateway || body.Code != "connection" || body.Attempts != upstreamMaxAutomaticGetAttempt || calls != upstreamMaxAutomaticGetAttempt {
		t.Fatalf("status=%d body=%+v calls=%d", response.Code, body, calls)
	}
}

func TestOnlineNetworkTraceAndJournalAreBoundedAndRedacted(t *testing.T) {
	s := newOnlineService()
	var logs bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(previous)
	s.client.Transport = onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		trace := httptrace.ContextClientTrace(r.Context())
		trace.DNSStart(httptrace.DNSStartInfo{})
		trace.DNSDone(httptrace.DNSDoneInfo{})
		trace.ConnectStart("tcp", "private-address")
		trace.ConnectDone("tcp", "private-address", nil)
		trace.TLSHandshakeStart()
		trace.TLSHandshakeDone(tls.ConnectionState{}, nil)
		trace.GotConn(httptrace.GotConnInfo{Reused: true})
		trace.GotFirstResponseByte()
		return &http.Response{StatusCode: 200, Proto: "HTTP/2.0", Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"secret":"private-response"}`))}, nil
	})
	ctx := s.beginLookup(context.Background())
	req, _ := http.NewRequest(http.MethodGet, "https://sdk.example/private-path?token=private-token", nil)
	req.Header.Set("Authorization", "private-auth")
	if _, _, err := s.onlineMetadata(ctx, s.client, "Cinejoy", "resolve", req, 1024); err != nil {
		t.Fatal(err)
	}
	events := s.network.snapshot()
	if len(events) != 1 || events[0].RequestID == 0 || !events[0].Reused || events[0].Protocol != "HTTP/2.0" || events[0].Status != 200 || events[0].ErrorCode != "none" {
		t.Fatal(events)
	}
	s.recordLookupResult(ctx, "cinejoy", time.Now(), &onlinePayloadFailure{provider: "Cinejoy", message: "invalid"})
	if s.network.snapshot()[1].ErrorCode != "invalid_response" {
		t.Fatal("parse failure lost after HTTP 200")
	}
	for i := 0; i < 140; i++ {
		s.network.record(onlineNetworkEvent{RequestID: uint64(i + 10), Stage: "result"})
	}
	events = s.network.snapshot()
	if len(events) != 128 || events[0].RequestID != 22 || events[127].RequestID != 149 {
		t.Fatal("journal unbounded or unordered")
	}
	for _, secret := range []string{"private-path", "private-token", "private-auth", "private-response", "private-address"} {
		if strings.Contains(logs.String(), secret) {
			t.Fatal("private request data logged", secret)
		}
	}
}

func TestOnlineLookupBudgetCancelsBodyReadWithoutAnotherAttempt(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(200)
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer upstream.Close()
	s := New(product.Load(), "test", false, "")
	s.online.sdkBase = upstream.URL
	started := time.Now()
	res := send(t, s, "POST", "/api/player/online", `{"provider":"cinejoy","kind":"movie","tmdbId":603,"budgetMs":100}`)
	if res.Code != 502 || !strings.Contains(res.Body.String(), `"code":"timeout"`) || time.Since(started) > time.Second {
		t.Fatal(res.Code, res.Body.String(), time.Since(started))
	}
	events := s.online.network.snapshot()
	if len(events) != 2 || events[0].ErrorStage != "body" || events[0].Status != 200 || events[0].ErrorCode != "timeout" || events[0].BodyMS < 50 || events[1].Stage != "result" {
		t.Fatal(events)
	}
	diagnostics := send(t, s, "GET", "/api/player/online/diagnostics", "")
	if diagnostics.Code != 200 || !strings.Contains(diagnostics.Body.String(), `"firstByteMs"`) || strings.Contains(diagnostics.Body.String(), upstream.URL) {
		t.Fatal(diagnostics.Body.String())
	}
	for _, budget := range []string{"99", "30001", "-1"} {
		res = send(t, s, "POST", "/api/player/online", `{"provider":"cinejoy","kind":"movie","tmdbId":603,"budgetMs":`+budget+`}`)
		if res.Code != 400 {
			t.Fatal("invalid budget accepted", budget)
		}
	}
}

func TestOnlineCancelledAndOversizedMetadataAreNotUsable(t *testing.T) {
	s := newOnlineService()
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	req, _ := http.NewRequest(http.MethodGet, "https://sdk.example/api", nil)
	if _, _, err := s.onlineMetadata(ctx, s.client, "Hexa", "resolve", req, 10); onlineErrorCode(err) != "cancelled" {
		t.Fatal("cancel reported as network failure", err)
	}
	s.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(strings.Repeat("x", 11)))}, nil
	})
	if _, _, err := s.onlineMetadata(context.Background(), s.client, "Hexa", "resolve", req, 10); onlineErrorCode(err) != "invalid_response" {
		t.Fatal("oversized metadata accepted", err)
	}
	if s.lookups.stats()["entries"] != 0 {
		t.Fatal("cached unusable metadata")
	}
	if retryAfterSeconds("-1") != 0 || retryAfterSeconds("99999") != 3600 || retryAfterSeconds("nonsense") != 0 || retryAfterSeconds(time.Now().Add(30*time.Second).UTC().Format(http.TimeFormat)) < 28 {
		t.Fatal("invalid Retry-After handling")
	}
}

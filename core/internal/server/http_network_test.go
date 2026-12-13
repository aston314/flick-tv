package server

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func TestDoGETWithRetryRetriesTransientDialFailureOnce(t *testing.T) {
	var calls atomic.Int32
	client := &http.Client{
		Timeout: 3 * time.Second,
		Transport: onlineRoundTrip(func(*http.Request) (*http.Response, error) {
			if calls.Add(1) == 1 {
				return nil, &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("temporary connect failure")}
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     make(http.Header),
				Body:       io.NopCloser(strings.NewReader("ready")),
			}, nil
		}),
	}
	req, err := http.NewRequest(http.MethodGet, "https://source.example/api", nil)
	if err != nil {
		t.Fatal(err)
	}

	response, cancel, attempts, err := doGETWithRetry(context.Background(), client, req)
	if err != nil {
		cancel()
		t.Fatalf("attempts=%d calls=%d retryable=%t error=%T %v", attempts, calls.Load(), retryableUpstreamRequestError(context.Background(), http.MethodGet, err), err, err)
	}
	defer cancel()
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 2 || attempts != 2 || string(data) != "ready" {
		t.Fatalf("calls=%d attempts=%d body=%q", calls.Load(), attempts, data)
	}
}

func TestSourceJSONFetchUsesTransientGETRetry(t *testing.T) {
	var calls atomic.Int32
	sources := sourceService{client: &http.Client{
		Timeout: 3 * time.Second,
		Transport: onlineRoundTrip(func(*http.Request) (*http.Response, error) {
			if calls.Add(1) == 1 {
				return nil, &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("temporary connect failure")}
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     make(http.Header),
				Body:       io.NopCloser(strings.NewReader(`{"ok":true}`)),
			}, nil
		}),
	}}
	var body struct {
		OK bool `json:"ok"`
	}
	if err := sources.get(context.Background(), "https://source.example/api", &body); err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 2 || !body.OK {
		t.Fatalf("calls=%d body=%+v", calls.Load(), body)
	}
}

func TestDoGETWithRetryDoesNotRetryHTTPStatusOrUnsafeMethod(t *testing.T) {
	for _, method := range []string{http.MethodGet, http.MethodPost} {
		t.Run(method, func(t *testing.T) {
			var calls atomic.Int32
			client := &http.Client{Transport: onlineRoundTrip(func(*http.Request) (*http.Response, error) {
				calls.Add(1)
				return &http.Response{StatusCode: http.StatusServiceUnavailable, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("unavailable"))}, nil
			})}
			req, err := http.NewRequest(method, "https://source.example/api", nil)
			if err != nil {
				t.Fatal(err)
			}
			response, cancel, attempts, err := doGETWithRetry(context.Background(), client, req)
			if err != nil {
				cancel()
				t.Fatal(err)
			}
			defer cancel()
			defer response.Body.Close()
			if response.StatusCode != http.StatusServiceUnavailable || calls.Load() != 1 || attempts != 1 {
				t.Fatalf("status=%d calls=%d attempts=%d", response.StatusCode, calls.Load(), attempts)
			}
		})
	}
}

func TestDoGETWithRetryKeepsOneTotalClientTimeout(t *testing.T) {
	var calls atomic.Int32
	client := &http.Client{
		Timeout: 60 * time.Millisecond,
		Transport: onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
			calls.Add(1)
			<-r.Context().Done()
			return nil, r.Context().Err()
		}),
	}
	req, err := http.NewRequest(http.MethodGet, "https://source.example/api", nil)
	if err != nil {
		t.Fatal(err)
	}
	started := time.Now()
	response, cancel, attempts, err := doGETWithRetry(context.Background(), client, req)
	cancel()
	if response != nil || err == nil || !onlineRequestTimedOut(err) || attempts != 1 || calls.Load() != 1 {
		t.Fatalf("response=%v err=%v attempts=%d calls=%d", response, err, attempts, calls.Load())
	}
	if elapsed := time.Since(started); elapsed > 250*time.Millisecond {
		t.Fatalf("retry extended the original timeout: %s", elapsed)
	}
}

func TestDoGETWithRetryHonorsCancellationWithoutStartingAnotherAttempt(t *testing.T) {
	var calls atomic.Int32
	client := &http.Client{Transport: onlineRoundTrip(func(*http.Request) (*http.Response, error) {
		calls.Add(1)
		return nil, &net.OpError{Op: "dial", Net: "tcp", Err: errors.New("temporary connect failure")}
	})}
	ctx, cancelCtx := context.WithCancel(context.Background())
	cancelCtx()
	req, err := http.NewRequest(http.MethodGet, "https://source.example/api", nil)
	if err != nil {
		t.Fatal(err)
	}
	response, cancel, attempts, err := doGETWithRetry(ctx, client, req)
	cancel()
	if response != nil || !errors.Is(err, context.Canceled) || attempts != 0 || calls.Load() != 0 {
		t.Fatalf("response=%v err=%v attempts=%d calls=%d", response, err, attempts, calls.Load())
	}
}

func TestDoGETWithRetryHedgesSlowGETOnSecondAttempt(t *testing.T) {
	var calls atomic.Int32
	client := &http.Client{Transport: onlineRoundTrip(func(r *http.Request) (*http.Response, error) {
		if calls.Add(1) == 1 {
			<-r.Context().Done()
			return nil, r.Context().Err()
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       io.NopCloser(strings.NewReader("recovered")),
		}, nil
	})}
	req, err := http.NewRequest(http.MethodGet, "https://source.example/slow", nil)
	if err != nil {
		t.Fatal(err)
	}

	response, cancel, attempts, err := doGETWithRetry(context.Background(), client, req)
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	defer cancel()
	defer response.Body.Close()
	data, err := io.ReadAll(response.Body)
	if err != nil {
		t.Fatal(err)
	}
	if calls.Load() != 2 || attempts != 2 || string(data) != "recovered" {
		t.Fatalf("calls=%d attempts=%d body=%q", calls.Load(), attempts, data)
	}
}

type partialErrorBody struct {
	read bool
}

func (b *partialErrorBody) Read(p []byte) (int, error) {
	if b.read {
		return 0, io.ErrUnexpectedEOF
	}
	b.read = true
	return copy(p, []byte("partial")), nil
}

func (b *partialErrorBody) Close() error { return nil }

type blockingBody struct {
	closed chan struct{}
	once   sync.Once
}

func newBlockingBody() *blockingBody {
	return &blockingBody{closed: make(chan struct{})}
}

func (b *blockingBody) Read([]byte) (int, error) {
	<-b.closed
	return 0, io.ErrClosedPipe
}

func (b *blockingBody) Close() error {
	b.once.Do(func() { close(b.closed) })
	return nil
}

func TestReadResponseBodyWithRetryRefetchesCompleteJSONAfterInterruptedBody(t *testing.T) {
	var calls atomic.Int32
	client := &http.Client{Timeout: 3 * time.Second, Transport: onlineRoundTrip(func(*http.Request) (*http.Response, error) {
		if calls.Add(1) == 1 {
			return &http.Response{
				StatusCode: http.StatusOK,
				Header:     make(http.Header),
				Body:       &partialErrorBody{},
			}, nil
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       io.NopCloser(strings.NewReader(`{"complete":true}`)),
		}, nil
	})}
	req, err := http.NewRequest(http.MethodGet, "https://source.example/json", nil)
	if err != nil {
		t.Fatal(err)
	}
	budgetCtx, cancelBudget := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancelBudget()
	response, cancel, attempts, err := doGETWithRetry(budgetCtx, client, req)
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	data, response, cancel, attempts, err := readResponseBodyWithRetry(budgetCtx, client, req, response, cancel, attempts, 1024)
	defer cancel()
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if string(data) != `{"complete":true}` || calls.Load() != 2 || attempts != 2 {
		t.Fatalf("data=%q calls=%d attempts=%d", data, calls.Load(), attempts)
	}
}

func TestReadResponseBodyWithRetryClosesIdleBodyAndUsesRemainingBudget(t *testing.T) {
	var calls atomic.Int32
	blocked := newBlockingBody()
	client := &http.Client{Timeout: 8 * time.Second, Transport: onlineRoundTrip(func(*http.Request) (*http.Response, error) {
		if calls.Add(1) == 1 {
			return &http.Response{StatusCode: http.StatusOK, Header: make(http.Header), Body: blocked}, nil
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       io.NopCloser(strings.NewReader("complete")),
		}, nil
	})}
	req, err := http.NewRequest(http.MethodGet, "https://source.example/idle", nil)
	if err != nil {
		t.Fatal(err)
	}
	budgetCtx, cancelBudget := context.WithTimeout(context.Background(), 7*time.Second)
	defer cancelBudget()
	response, cancel, attempts, err := doGETWithRetry(budgetCtx, client, req)
	if err != nil {
		cancel()
		t.Fatal(err)
	}
	started := time.Now()
	data, response, cancel, attempts, err := readResponseBodyWithRetry(budgetCtx, client, req, response, cancel, attempts, 1024)
	defer cancel()
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if string(data) != "complete" || calls.Load() != 2 || attempts != 2 {
		t.Fatalf("data=%q calls=%d attempts=%d", data, calls.Load(), attempts)
	}
	if elapsed := time.Since(started); elapsed >= 7*time.Second {
		t.Fatalf("body recovery exceeded shared budget: %s", elapsed)
	}
}

func TestUpstreamTransportKeepsIdleConnectionsAndHTTP2Healthy(t *testing.T) {
	transport := newUpstreamTransport()
	if transport.IdleConnTimeout < 5*time.Minute {
		t.Fatalf("idle timeout=%s", transport.IdleConnTimeout)
	}
	if transport.TLSNextProto["h2"] == nil {
		t.Fatal("HTTP/2 transport not configured")
	}
	testTransport := http.DefaultTransport.(*http.Transport).Clone()
	h2 := configureUpstreamHTTP2(testTransport)
	if h2 == nil {
		t.Fatal("HTTP/2 transport configuration failed")
	}
	if h2.ReadIdleTimeout != 30*time.Second || h2.PingTimeout != 10*time.Second {
		t.Fatalf("HTTP/2 health pings not configured: read=%s ping=%s", h2.ReadIdleTimeout, h2.PingTimeout)
	}
	if spare, ok := upstreamHedgeTransport(transport).(*http.Transport); !ok || spare == transport {
		t.Fatalf("hedge pool must be a separate persistent transport: %T", upstreamHedgeTransport(transport))
	} else if upstreamHedgeTransport(transport) != spare {
		t.Fatal("hedge transport was not reused")
	}
}

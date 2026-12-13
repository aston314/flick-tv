package server

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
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

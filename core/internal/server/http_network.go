package server

import (
	"context"
	"errors"
	"net"
	"net/http"
	"time"
)

const (
	upstreamDialTimeout            = 5 * time.Second
	upstreamTLSHandshakeTimeout    = 6 * time.Second
	upstreamResponseHeaderTimeout  = 10 * time.Second
	upstreamRetryDelay             = 200 * time.Millisecond
	upstreamRetryMinRemaining      = time.Second
	upstreamMaxAutomaticGetAttempt = 2
)

// newUpstreamTransport keeps a shared idle pool while bounding the phases
// which otherwise make a TV source request wait until its full client timeout.
func newUpstreamTransport() *http.Transport {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ForceAttemptHTTP2 = true
	transport.DialContext = (&net.Dialer{
		Timeout:   upstreamDialTimeout,
		KeepAlive: 30 * time.Second,
	}).DialContext
	transport.TLSHandshakeTimeout = upstreamTLSHandshakeTimeout
	transport.ResponseHeaderTimeout = upstreamResponseHeaderTimeout
	return transport
}

// doGETWithRetry retries only transient network errors before an HTTP response
// exists. The client timeout remains the budget for the entire operation,
// including its retry and later response-body reads by the caller.
func doGETWithRetry(ctx context.Context, client *http.Client, req *http.Request) (response *http.Response, cancel context.CancelFunc, attempts int, err error) {
	if ctx == nil {
		ctx = context.Background()
	}
	if client == nil {
		client = http.DefaultClient
	}
	if req == nil {
		return nil, func() {}, 0, errors.New("nil request")
	}

	requestCtx := ctx
	cancelRequest := func() {}
	if client.Timeout > 0 {
		requestCtx, cancelRequest = context.WithTimeout(ctx, client.Timeout)
	} else {
		requestCtx, cancelRequest = context.WithCancel(ctx)
	}

	// Use the request context for one total budget. Leaving Client.Timeout set
	// would give each retry a fresh timeout and silently extend the user wait.
	requestClient := *client
	requestClient.Timeout = 0

	maxAttempts := 1
	if req.Method == http.MethodGet || req.Method == http.MethodHead {
		maxAttempts = upstreamMaxAutomaticGetAttempt
	}
	for attempts < maxAttempts {
		attempts++
		if requestCtx.Err() != nil {
			err = requestCtx.Err()
			return nil, cancelRequest, attempts - 1, err
		}
		response, err = requestClient.Do(req.Clone(requestCtx))
		if err == nil {
			return response, cancelRequest, attempts, nil
		}
		if attempts >= maxAttempts || !retryableUpstreamRequestError(requestCtx, req.Method, err) {
			return nil, cancelRequest, attempts, err
		}
		if deadline, ok := requestCtx.Deadline(); ok && time.Until(deadline) < upstreamRetryDelay+upstreamRetryMinRemaining {
			return nil, cancelRequest, attempts, err
		}
		timer := time.NewTimer(upstreamRetryDelay)
		select {
		case <-requestCtx.Done():
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			return nil, cancelRequest, attempts, requestCtx.Err()
		case <-timer.C:
		}
	}
	return nil, cancelRequest, attempts, err
}

func retryableUpstreamRequestError(ctx context.Context, method string, err error) bool {
	if err == nil || ctx.Err() != nil || errors.Is(err, context.Canceled) {
		return false
	}
	if method != http.MethodGet && method != http.MethodHead {
		return false
	}

	var dnsError *net.DNSError
	if errors.As(err, &dnsError) {
		if dnsError.IsNotFound {
			return false
		}
		return dnsError.IsTimeout || dnsError.IsTemporary
	}

	// A failed TCP dial or a dropped socket can be transient. HTTP status
	// responses and TLS certificate/payload errors never reach this branch.
	var opError *net.OpError
	if errors.As(err, &opError) {
		switch opError.Op {
		case "dial", "read", "write":
			return true
		}
	}
	var networkError net.Error
	return errors.As(err, &networkError) && (networkError.Timeout() || networkError.Temporary())
}

func onlineRequestTimedOut(err error) bool {
	var networkError net.Error
	return errors.Is(err, context.DeadlineExceeded) || (errors.As(err, &networkError) && networkError.Timeout())
}

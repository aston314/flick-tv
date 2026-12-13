package server

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/net/http2"
)

const (
	upstreamDialTimeout            = 5 * time.Second
	upstreamTLSHandshakeTimeout    = 6 * time.Second
	upstreamResponseHeaderTimeout  = 10 * time.Second
	upstreamIdleConnTimeout        = 5 * time.Minute
	upstreamHedgeDelay             = 2500 * time.Millisecond
	upstreamBodyIdleTimeout        = 5 * time.Second
	upstreamRetryDelay             = 200 * time.Millisecond
	upstreamRetryMinRemaining      = time.Second
	upstreamMaxAutomaticGetAttempt = 2
)

var (
	upstreamHedgeTransportsMu sync.Mutex
	upstreamHedgeTransports   = map[*http.Transport]*http.Transport{}
	errUpstreamBodyIdle       = errors.New("upstream response body idle timeout")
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
	transport.MaxIdleConns = 64
	transport.MaxIdleConnsPerHost = 8
	transport.IdleConnTimeout = upstreamIdleConnTimeout
	configureUpstreamHTTP2(transport)
	return transport
}

func configureUpstreamHTTP2(transport *http.Transport) *http2.Transport {
	if transport == nil {
		return nil
	}
	transport.ForceAttemptHTTP2 = true
	h2, err := http2.ConfigureTransports(transport)
	if err != nil {
		return nil
	}
	h2.ReadIdleTimeout = 30 * time.Second
	h2.PingTimeout = 10 * time.Second
	return h2
}

func upstreamHedgeTransport(primary http.RoundTripper) http.RoundTripper {
	if primary == nil {
		primary = http.DefaultTransport
	}
	transport, ok := primary.(*http.Transport)
	if !ok || transport == nil {
		return primary
	}
	upstreamHedgeTransportsMu.Lock()
	defer upstreamHedgeTransportsMu.Unlock()
	if spare := upstreamHedgeTransports[transport]; spare != nil {
		return spare
	}
	spare := transport.Clone()
	// ConfigureTransports installs callbacks that close over its HTTP/2 pool.
	// Reset that map before configuring the spare so it owns a separate pool.
	spare.TLSNextProto = nil
	spare.ForceAttemptHTTP2 = true
	configureUpstreamHTTP2(spare)
	upstreamHedgeTransports[transport] = spare
	return spare
}

type upstreamAttemptResult struct {
	index int
	resp  *http.Response
	err   error
}

// doGETWithRetry retries transient request failures and hedges a still-pending
// metadata GET after a short delay using a separate persistent connection pool.
// All attempts share one request budget; response bodies remain caller-owned.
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
	if err := ctx.Err(); err != nil {
		return nil, func() {}, 0, err
	}

	requestCtx := ctx
	cancelRequest := func() {}
	if client.Timeout > 0 {
		requestCtx, cancelRequest = context.WithTimeout(ctx, client.Timeout)
	} else {
		requestCtx, cancelRequest = context.WithCancel(ctx)
	}

	requestClient := *client
	requestClient.Timeout = 0
	spareClient := requestClient
	spareClient.Transport = upstreamHedgeTransport(client.Transport)

	results := make(chan upstreamAttemptResult)
	attemptCancels := make([]context.CancelFunc, 0, upstreamMaxAutomaticGetAttempt)
	launch := func(index int, attemptClient *http.Client) {
		attemptCtx, attemptCancel := context.WithCancel(requestCtx)
		attemptCancels = append(attemptCancels, attemptCancel)
		attemptReq := req.Clone(attemptCtx)
		attempts++
		go func() {
			resp, requestErr := attemptClient.Do(attemptReq)
			select {
			case results <- upstreamAttemptResult{index: index, resp: resp, err: requestErr}:
			case <-attemptCtx.Done():
				if resp != nil && resp.Body != nil {
					_ = resp.Body.Close()
				}
			}
		}()
	}
	cancelAll := func() {
		for _, attemptCancel := range attemptCancels {
			attemptCancel()
		}
		cancelRequest()
	}
	cancelLosers := func(winner int) {
		for index, attemptCancel := range attemptCancels {
			if index+1 != winner {
				attemptCancel()
			}
		}
	}

	maxAttempts := 1
	if req.Method == http.MethodGet || req.Method == http.MethodHead {
		maxAttempts = upstreamMaxAutomaticGetAttempt
	}
	launch(1, &requestClient)

	var hedgeTimer *time.Timer
	var hedgeC <-chan time.Time
	if maxAttempts > 1 {
		hedgeTimer = time.NewTimer(upstreamHedgeDelay)
		hedgeC = hedgeTimer.C
		defer hedgeTimer.Stop()
	}

	var firstErr error
	secondStarted := false
	var secondErr error
	for {
		select {
		case result := <-results:
			if result.resp != nil {
				cancelLosers(result.index)
				return result.resp, cancelAll, attempts, nil
			}
			if result.err == nil {
				result.err = errors.New("upstream request returned no response")
			}
			if result.index == 1 {
				firstErr = result.err
				if !secondStarted {
					if maxAttempts < 2 || !retryableUpstreamRequestError(requestCtx, req.Method, result.err) {
						return nil, cancelAll, attempts, result.err
					}
					if deadline, ok := requestCtx.Deadline(); ok && time.Until(deadline) < upstreamRetryDelay+upstreamRetryMinRemaining {
						return nil, cancelAll, attempts, result.err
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
						return nil, cancelAll, attempts, requestCtx.Err()
					case <-timer.C:
					}
					secondStarted = true
					if hedgeTimer != nil {
						hedgeTimer.Stop()
						hedgeC = nil
					}
					launch(2, &spareClient)
					continue
				}
			} else {
				secondErr = result.err
			}
			if secondStarted && firstErr != nil && secondErr != nil {
				return nil, cancelAll, attempts, secondErr
			}
		case <-hedgeC:
			if !secondStarted && attempts < maxAttempts {
				secondStarted = true
				launch(2, &spareClient)
			}
			hedgeC = nil
		case <-requestCtx.Done():
			if requestCtx.Err() != nil {
				return nil, cancelAll, attempts, requestCtx.Err()
			}
		}
	}
}

// doGETOnce performs exactly one request using the caller's existing overall
// budget. It is used for a complete metadata-body refetch, never for media.
func doGETOnce(ctx context.Context, client *http.Client, req *http.Request) (*http.Response, context.CancelFunc, error) {
	if client == nil {
		client = http.DefaultClient
	}
	if req == nil {
		return nil, func() {}, errors.New("nil request")
	}
	attemptCtx, cancelAttempt := context.WithCancel(ctx)
	requestClient := *client
	requestClient.Timeout = 0
	response, err := requestClient.Do(req.Clone(attemptCtx))
	if err != nil {
		cancelAttempt()
		return nil, func() {}, err
	}
	return response, cancelAttempt, nil
}

type upstreamIdleReader struct {
	reader   io.Reader
	timer    *time.Timer
	timedOut atomic.Bool
}

func newUpstreamIdleReader(reader io.ReadCloser, cancel context.CancelFunc) *upstreamIdleReader {
	idle := &upstreamIdleReader{reader: reader}
	idle.timer = time.AfterFunc(upstreamBodyIdleTimeout, func() {
		idle.timedOut.Store(true)
		cancel()
		_ = reader.Close()
	})
	return idle
}

func (r *upstreamIdleReader) Read(p []byte) (int, error) {
	n, err := r.reader.Read(p)
	if n > 0 && !r.timedOut.Load() {
		if r.timer.Stop() {
			r.timer.Reset(upstreamBodyIdleTimeout)
		}
	}
	return n, err
}

func (r *upstreamIdleReader) stop() {
	r.timer.Stop()
}

// readResponseBodyWithRetry retries a complete GET once after an interrupted
// or idle response body. The caller supplies one shared budget context, so the
// refetch cannot extend the original user-visible wait.
func readResponseBodyWithRetry(ctx context.Context, client *http.Client, req *http.Request, response *http.Response, cancel context.CancelFunc, attempts int, maxBytes int64) (data []byte, finalResponse *http.Response, finalCancel context.CancelFunc, totalAttempts int, err error) {
	if client == nil {
		client = http.DefaultClient
	}
	if response == nil || response.Body == nil {
		return nil, response, cancel, attempts, errors.New("upstream returned an empty response")
	}
	read := func(resp *http.Response, requestCancel context.CancelFunc) ([]byte, bool, error) {
		idleReader := newUpstreamIdleReader(resp.Body, requestCancel)
		body, readErr := io.ReadAll(io.LimitReader(idleReader, maxBytes+1))
		idleReader.stop()
		return body, idleReader.timedOut.Load(), readErr
	}

	data, idleTimedOut, err := read(response, cancel)
	if err == nil {
		return data, response, cancel, attempts, nil
	}
	if req == nil || req.Method != http.MethodGet || !retryableUpstreamBodyError(err, idleTimedOut) {
		return nil, response, cancel, attempts, err
	}

	_ = response.Body.Close()
	cancel()
	refetchClient := *client
	refetchClient.Transport = upstreamHedgeTransport(client.Transport)
	refetchClient.Timeout = 0
	refetched, refetchCancel, refetchErr := doGETOnce(ctx, &refetchClient, req)
	if refetchErr != nil {
		return nil, nil, func() {}, attempts + 1, refetchErr
	}
	totalAttempts = attempts + 1
	if refetched.StatusCode != http.StatusOK {
		return nil, refetched, refetchCancel, totalAttempts, nil
	}
	data, idleTimedOut, err = read(refetched, refetchCancel)
	if err != nil {
		_ = refetched.Body.Close()
		refetchCancel()
		if idleTimedOut {
			err = errUpstreamBodyIdle
		}
		return nil, nil, func() {}, totalAttempts, err
	}
	return data, refetched, refetchCancel, totalAttempts, nil
}

func retryableUpstreamBodyError(err error, idleTimedOut bool) bool {
	if idleTimedOut {
		return true
	}
	if err == nil || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return false
	}
	// The request is a repeatable metadata GET. Once the response body fails,
	// refetching it once is safer than attempting to parse a partial document;
	// cancellation and the shared overall deadline remain terminal.
	return true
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
	return errors.Is(err, context.DeadlineExceeded) || errors.Is(err, errUpstreamBodyIdle) || (errors.As(err, &networkError) && networkError.Timeout())
}

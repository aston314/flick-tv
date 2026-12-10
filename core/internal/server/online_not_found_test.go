package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	product "tv.flick.local"
)

func TestLookup404IsNoResourceUnlessTheResponseIdentifiesAnInvalidEndpoint(t *testing.T) {
	for _, row := range []struct{ name, contentType, body, code string }{
		{"movie missing", "application/json", `{"ok":false,"error":"Movie not found","token":"private-response"}`, "no_resource"},
		{"episode missing", "application/json", `{"error":{"code":"episode_not_found"}}`, "no_resource"},
		{"empty body", "", "", "no_resource"},
		{"generic route", "text/plain", "404 page not found", "endpoint_unavailable"},
		{"HTML route", "text/html", "<!doctype html><html>Cannot GET /private</html>", "endpoint_unavailable"},
		{"JSON route", "application/json", `{"error":{"code":"route_not_found"}}`, "endpoint_unavailable"},
		{"Express route", "application/json", `{"message":"Cannot GET /api/private"}`, "endpoint_unavailable"},
		{"Fastify route", "application/json", `{"message":"Route GET:/api/private not found"}`, "endpoint_unavailable"},
	} {
		t.Run(row.name, func(t *testing.T) {
			s := New(product.Load(), "test", false, "")
			calls := 0
			s.online.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
				calls++
				return &http.Response{StatusCode: 404, Header: http.Header{"Content-Type": {row.contentType}, "Retry-After": {"5"}}, Body: io.NopCloser(strings.NewReader(row.body))}, nil
			})
			for i := 0; i < 2; i++ {
				res := send(t, s, "POST", "/api/player/online", `{"provider":"cinejoy","kind":"tv","tmdbId":42,"season":2,"episode":3}`)
				var response struct {
					Code, Error    string
					UpstreamStatus int
				}
				if json.Unmarshal(res.Body.Bytes(), &response) != nil || res.Code != 502 || response.Code != row.code || response.UpstreamStatus != 404 || res.Header().Get("Retry-After") != "" {
					t.Fatal(res.Code, res.Body.String())
				}
				if row.code == "no_resource" && response.Error != "当前视频源暂无对应资源" {
					t.Fatal(response)
				}
				if row.code == "endpoint_unavailable" && !strings.Contains(response.Error, "接口不可用") {
					t.Fatal(response)
				}
				if strings.Contains(res.Body.String(), "private") {
					t.Fatal("error body leaked")
				}
			}
			if calls != 2 {
				t.Fatal("404 was cached or automatically retried", calls)
			}
			if events := s.online.network.snapshot(); len(events) == 0 || events[len(events)-1].ErrorCode != row.code {
				t.Fatal(events)
			}
		})
	}
}

func TestFixedRegionalEndpoint404IsNotConfusedWithAnEmptySearch(t *testing.T) {
	s := newOnlineService()
	s.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: 404, Header: make(http.Header), Body: io.NopCloser(strings.NewReader(`{"error":"Not Found"}`))}, nil
	})
	for _, stage := range []string{"search", "detail"} {
		req, _ := http.NewRequest("GET", "https://api.example/vod?ac="+stage, nil)
		_, _, err := s.onlineMetadata(context.Background(), s.client, "测试", stage, req, 1024)
		if err == nil || onlineErrorCode(err) != "endpoint_unavailable" {
			t.Fatal(stage, err)
		}
	}
}

func TestLookup404DoesNotWaitForAHangingErrorBody(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(404)
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	}))
	defer upstream.Close()
	s := newOnlineService()
	req, _ := http.NewRequest("GET", upstream.URL+"/movie/42", nil)
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	start := time.Now()
	_, _, err := s.onlineMetadata(ctx, s.client, "Cinejoy", "resolve", req, 1024)
	if err == nil || onlineErrorCode(err) != "no_resource" || time.Since(start) > time.Second {
		t.Fatal(time.Since(start), err)
	}
	if errors.Is(err, context.Canceled) {
		t.Fatal("internal snippet deadline was exposed as cancellation")
	}
}

func TestPlayback404AndExpiredLeaseHaveTheirOwnFailureCode(t *testing.T) {
	s := New(product.Load(), "test", false, "")
	for _, status := range []int{404, 410} {
		s.online.client.Transport = onlineRoundTrip(func(*http.Request) (*http.Response, error) {
			return &http.Response{StatusCode: status, Header: make(http.Header), Body: io.NopCloser(strings.NewReader("private media error"))}, nil
		})
		route := s.online.manifests.register(onlinePlayback{Source: "https://media.example/playlist.m3u8", Format: "hls"})
		res := send(t, s, "GET", route, "")
		var response struct{ Code, Error string }
		if json.Unmarshal(res.Body.Bytes(), &response) != nil || res.Code != status || response.Code != "playback_link_unavailable" || strings.Contains(response.Error, "暂无对应资源") {
			t.Fatal(res.Code, res.Body.String())
		}
	}
	res := send(t, s, "GET", "/api/player/online/manifest/missing", "")
	if res.Code != 404 || !strings.Contains(res.Body.String(), "playback_link_unavailable") {
		t.Fatal(res.Code, res.Body.String())
	}
}

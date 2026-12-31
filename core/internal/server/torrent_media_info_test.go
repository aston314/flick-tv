package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/net/websocket"
	product "tv.flick.local"
)

func TestMediaInfoExactHashFileAndCache(t *testing.T) {
	hash := strings.Repeat("a", 40)
	var calls atomic.Int32
	remote := httptest.NewServer(websocket.Handler(func(conn *websocket.Conn) {
		calls.Add(1)
		if got := conn.Request().URL.RawQuery; got != hash+"&index=6" {
			t.Errorf("unexpected query: %q", got)
		}
		_ = websocket.Message.Send(conn, `{"streams":[{"codec_type":"video","codec_name":"h264","width":1920,"height":1080},{"codec_type":"audio","codec_name":"aac","channels":6,"tags":{"language":"eng"},"bit_rate":"448000"},{"codec_type":"subtitle","codec_name":"subrip","tags":{"language":"zho"}},{"codec_type":"video","codec_name":"mjpeg","disposition":{"attached_pic":1}}]}`)
	}))
	defer remote.Close()
	s := New(product.Load(), "test", false, "")
	s.mediaInfo.endpoint = "ws" + strings.TrimPrefix(remote.URL, "http")
	for i := 0; i < 2; i++ {
		w := send(t, s, http.MethodPost, "/api/torrent/media-info", `{"hash":"`+hash+`","index":5}`)
		var got mediaInfoResult
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &got) != nil || len(got.Tracks) != 3 || got.Cached != (i == 1) || got.Tracks[1].Language != "eng" || got.Tracks[1].Channels != 6 || got.Tracks[2].Language != "zho" {
			t.Fatalf("unexpected result %d %s", w.Code, w.Body.String())
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("network calls %d", calls.Load())
	}
	for _, bad := range []string{`{"hash":"bad","index":5}`, `{"hash":"` + hash + `","index":-1}`, `{"hash":"` + hash + `"}`} {
		if w := send(t, s, http.MethodPost, "/api/torrent/media-info", bad); w.Code != 400 {
			t.Fatalf("invalid input accepted: %d", w.Code)
		}
	}
	if calls.Load() != 1 {
		t.Fatal("invalid input contacted service")
	}
}
func TestMediaInfoCancelNoCache(t *testing.T) {
	ready := make(chan struct{}, 1)
	remote := httptest.NewServer(websocket.Handler(func(conn *websocket.Conn) {
		select {
		case ready <- struct{}{}:
		default:
		}
		var data string
		_ = websocket.Message.Receive(conn, &data)
	}))
	defer remote.Close()
	var s torrentMediaInfoService
	s.endpoint = "ws" + strings.TrimPrefix(remote.URL, "http")
	ctx, cancel := context.WithCancel(context.Background())
	result := make(chan error, 1)
	go func() { _, err := s.lookup(ctx, strings.Repeat("b", 40), 0); result <- err }()
	select {
	case <-ready:
	case <-time.After(2 * time.Second):
		t.Fatal("socket never connected")
	}
	_, err := s.lookup(context.Background(), strings.Repeat("c", 40), 0)
	if err != errMediaInfoBusy {
		t.Fatalf("want busy, got %v", err)
	}
	cancel()
	select {
	case err := <-result:
		if err == nil {
			t.Fatal("cancel returned success")
		}
	case <-time.After(2 * time.Second):
		t.Fatal("cancel did not close request")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy || len(s.cache) > 0 {
		t.Fatal("cancel left busy or cached result")
	}
}
func TestMediaInfoDecoderRejectsMissingVideoAndKeepsUnknownLanguage(t *testing.T) {
	if _, err := mediaInfoDecode([]byte(`{"streams":[{"codec_type":"audio","codec_name":"aac"}]}`)); err == nil {
		t.Fatal("accepted non-video file")
	}
	got, err := mediaInfoDecode([]byte(`{"streams":[{"codec_type":"video","codec_name":"h264"},{"codec_type":"audio","codec_name":"aac","tags":{"language":"und"}}]}`))
	if err != nil || len(got.Tracks) != 2 || got.Tracks[1].Language != "und" {
		t.Fatalf("unexpected %+v %v", got, err)
	}
}

func TestMediaInfoAllowsSlowFirstAnalysisAndProgress(t *testing.T) {
	t.Parallel()
	if tracksInspectorTimeout != 60*time.Second {
		t.Fatalf("unexpected analysis timeout: %v", tracksInspectorTimeout)
	}
	remote := httptest.NewServer(websocket.Handler(func(conn *websocket.Conn) {
		for i := 0; i < 12; i++ {
			if websocket.Message.Send(conn, `{"status":"probing"}`) != nil {
				return
			}
		}
		// Real elapsed time beyond the original 22-second budget.
		time.Sleep(24 * time.Second)
		_ = websocket.Message.Send(conn, `{"streams":[{"codec_type":"video","codec_name":"h264","width":1920,"height":1080}]}`)
	}))
	defer remote.Close()
	s := torrentMediaInfoService{endpoint: "ws" + strings.TrimPrefix(remote.URL, "http")}
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Second)
	defer cancel()
	result, err := s.lookup(ctx, strings.Repeat("d", 40), 0)
	if err != nil || len(result.Tracks) != 1 || result.Tracks[0].Width != 1920 {
		t.Fatalf("first slow analysis failed: %+v %v", result, err)
	}
}

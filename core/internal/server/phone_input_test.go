package server

import (
	"encoding/json"
	"fmt"
	"image/png"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	product "tv.flick.local"
)

func phoneTestServer(t *testing.T) *Server {
	t.Helper()
	s := New(product.Load(), "phone-test", false, "")
	s.phoneInput.findHost = func() (string, error) { return "127.0.0.1", nil }
	t.Cleanup(s.ClosePhoneInput)
	return s
}

func createPhoneSession(t *testing.T, s *Server, kind string) phoneInputSession {
	t.Helper()
	w := send(t, s, "POST", "/api/phone-input", `{"kind":"`+kind+`"}`)
	var session phoneInputSession
	if w.Code != 201 || json.Unmarshal(w.Body.Bytes(), &session) != nil || len(session.ID) != 48 {
		t.Fatalf("cannot create session: %d %s", w.Code, w.Body.String())
	}
	return session
}

func postPhone(t *testing.T, target, kind, value string) int {
	t.Helper()
	body, _ := json.Marshal(map[string]string{"kind": kind, "value": value})
	response, err := http.Post(target, "application/json", strings.NewReader(string(body)))
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	return response.StatusCode
}

func TestPhoneInputReturnsExactScopedValueOnce(t *testing.T) {
	for _, kind := range []string{"movie", "tv", "torrent"} {
		t.Run(kind, func(t *testing.T) {
			s := phoneTestServer(t)
			session := createPhoneSession(t, s, kind)
			if time.Until(session.ExpiresAt) < 4*time.Minute {
				t.Fatal("invalid input TTL")
			}
			page, err := http.Get(session.URL)
			if err != nil {
				t.Fatal(err)
			}
			body, _ := io.ReadAll(page.Body)
			page.Body.Close()
			if page.StatusCode != 200 || !strings.Contains(string(body), `kind="`+kind+`"`) {
				t.Fatalf("phone page is not scoped: %d %s", page.StatusCode, body)
			}
			if got := postPhone(t, session.URL, "other-field", "三体"); got != 400 {
				t.Fatal("wrong-field input accepted", got)
			}
			value := "三体 <The Three-Body Problem>"
			if kind == "torrent" {
				value = "magnet:?xt=urn:btih:08ada5a7a6183aae1e09d831df6748d566095a10&dn=Sintel"
			}
			if got := postPhone(t, session.URL, kind, value); got != 200 {
				t.Fatal("input rejected", got)
			}
			if got := postPhone(t, session.URL, kind, value); got != 409 {
				t.Fatal("duplicate input accepted", got)
			}
			w := send(t, s, "GET", "/api/phone-input/"+session.ID, "")
			var received phoneInputSession
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &received) != nil || received.Value != value || received.Kind != kind {
				t.Fatalf("value changed: %s", w.Body.String())
			}
		})
	}
}

func TestPhoneInputSubmitsCompleteDownloaderConfiguration(t *testing.T) {
	t.Run("qBittorrent", func(t *testing.T) {
		s := phoneTestServer(t)
		session := createPhoneSession(t, s, "downloader-qbittorrent")
		page, err := http.Get(session.URL)
		if err != nil {
			t.Fatal(err)
		}
		pageBody, _ := io.ReadAll(page.Body)
		page.Body.Close()
		if !strings.Contains(string(pageBody), "qBittorrent Web UI 地址") || !strings.Contains(string(pageBody), "下载目录") {
			t.Fatal("qBittorrent phone form is missing configuration fields")
		}
		value := `{"endpoint":"http://192.168.1.20:8080/","username":"aston","password":"secret","directory":"/downloads"}`
		if got := postPhone(t, session.URL, "downloader-qbittorrent", value); got != http.StatusOK {
			t.Fatal("complete qBittorrent configuration rejected", got)
		}
		w := send(t, s, "GET", "/api/phone-input/"+session.ID, "")
		var received phoneInputSession
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &received) != nil || !strings.Contains(received.Value, `"endpoint":"http://192.168.1.20:8080"`) || !strings.Contains(received.Value, `"password":"secret"`) {
			t.Fatalf("qBittorrent configuration did not return intact: %s", w.Body.String())
		}
	})
	t.Run("Aria2 builds fixed RPC suffix from IP", func(t *testing.T) {
		s := phoneTestServer(t)
		session := createPhoneSession(t, s, "downloader-aria2")
		page, err := http.Get(session.URL)
		if err != nil {
			t.Fatal(err)
		}
		pageBody, _ := io.ReadAll(page.Body)
		page.Body.Close()
		if !strings.Contains(string(pageBody), `id="port"`) || !strings.Contains(string(pageBody), `value="6800"`) || !strings.Contains(string(pageBody), "/jsonrpc") || !strings.Contains(string(pageBody), "Aria2 RPC 地址") {
			t.Fatal("Aria2 phone form does not show the default port and fixed RPC path")
		}
		value := `{"ip":"192.168.1.25","port":8111,"token":"rpc-secret","directory":"/media"}`
		if got := postPhone(t, session.URL, "downloader-aria2", value); got != http.StatusOK {
			t.Fatal("complete Aria2 configuration rejected", got)
		}
		w := send(t, s, "GET", "/api/phone-input/"+session.ID, "")
		var received phoneInputSession
		var config downloaderSettings
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &received) != nil || json.Unmarshal([]byte(received.Value), &config) != nil {
			t.Fatalf("Aria2 configuration was not returned: %s", w.Body.String())
		}
		if config.Endpoint != "http://192.168.1.25:8111/jsonrpc" || config.Token != "rpc-secret" || config.Directory != "/media" {
			t.Fatalf("Aria2 IP was not combined with the fixed suffix: %#v", config)
		}
		defaulted, err := validatePhoneDownloaderConfig("downloader-aria2", `{"ip":"192.168.1.25"}`)
		if err != nil || !strings.Contains(defaulted, `"endpoint":"http://192.168.1.25:6800/jsonrpc"`) {
			t.Fatalf("Aria2 default port was not applied: %s, %v", defaulted, err)
		}
	})
	t.Run("Aria2 phone form is prefilled without transferring secrets", func(t *testing.T) {
		s := phoneTestServer(t)
		w := send(t, s, "POST", "/api/phone-input", `{"kind":"downloader-aria2","initial":{"ip":"192.168.1.30","port":7210,"directory":"/downloads","secretConfigured":true}}`)
		var session phoneInputSession
		if w.Code != http.StatusCreated || json.Unmarshal(w.Body.Bytes(), &session) != nil {
			t.Fatalf("cannot create prefilled session: %d %s", w.Code, w.Body.String())
		}
		page, err := http.Get(session.URL)
		if err != nil {
			t.Fatal(err)
		}
		pageBody, _ := io.ReadAll(page.Body)
		page.Body.Close()
		if !strings.Contains(string(pageBody), `value="192.168.1.30"`) || !strings.Contains(string(pageBody), `value="7210"`) || !strings.Contains(string(pageBody), `value="/downloads"`) || !strings.Contains(string(pageBody), "已配置；留空保持不变") {
			t.Fatal("phone form did not restore non-secret Aria2 settings")
		}
		if strings.Contains(session.URL, "secret") || strings.Contains(string(pageBody), "rpc-secret") {
			t.Fatal("phone form exposed a saved RPC secret")
		}
	})
	for _, tc := range []struct{ name, kind, value string }{
		{"invalid Aria2 IP", "downloader-aria2", `{"ip":"192.168.1.999","token":"x"}`},
		{"invalid Aria2 port", "downloader-aria2", `{"ip":"192.168.1.20","port":70000}`},
		{"missing qBittorrent address", "downloader-qbittorrent", `{"username":"user"}`},
		{"unknown downloader field", "downloader-aria2", `{"ip":"192.168.1.20","port":7000,"extra":true}`},
		{"trailing JSON object", "downloader-aria2", `{"ip":"192.168.1.20"}{"token":"x"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := phoneTestServer(t)
			session := createPhoneSession(t, s, tc.kind)
			if got := postPhone(t, session.URL, tc.kind, tc.value); got != http.StatusBadRequest {
				t.Fatalf("invalid complete configuration accepted: %d", got)
			}
		})
	}
}

func TestPhoneInputQRAndLANListenerExposeNoCoreAPI(t *testing.T) {
	s := phoneTestServer(t)
	session := createPhoneSession(t, s, "movie")
	w := send(t, s, "GET", "/api/phone-input/"+session.ID+"/qr", "")
	image, err := png.DecodeConfig(w.Body)
	if w.Code != 200 || err != nil || image.Width != 320 || image.Height != 320 {
		t.Fatal("QR is not a valid 320px PNG", err)
	}
	host := strings.Split(session.URL, "/input/")[0]
	for _, path := range []string{"/health", "/api/library", "/api/phone-input", "/input/wrong-token"} {
		resp, err := http.Get(host + path)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != 410 {
			t.Fatalf("LAN listener exposes %s: %d", path, resp.StatusCode)
		}
	}
	for _, hostileHost := range []bool{false, true} {
		req, _ := http.NewRequest("GET", session.URL, nil)
		if hostileHost {
			req.Host = "untrusted.example"
		} else {
			req.Header.Set("Origin", "https://untrusted.example")
		}
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		resp.Body.Close()
		if resp.StatusCode != 403 {
			t.Fatal("cross-origin/host request accepted", resp.StatusCode)
		}
	}
}

func TestPhoneInputRefreshCancelAndExpiryReleaseListener(t *testing.T) {
	s := phoneTestServer(t)
	old := createPhoneSession(t, s, "movie")
	current := createPhoneSession(t, s, "tv")
	if current.ID == old.ID || send(t, s, "GET", "/api/phone-input/"+old.ID, "").Code != 410 {
		t.Fatal("refresh retained old input")
	}
	// A late cancellation of the old session cannot close the replacement.
	_ = send(t, s, "DELETE", "/api/phone-input/"+old.ID, "")
	if send(t, s, "GET", "/api/phone-input/"+current.ID, "").Code != 200 {
		t.Fatal("late old cancellation closed replacement")
	}
	s.phoneInput.mu.Lock()
	s.phoneInput.current.ExpiresAt = time.Now().Add(-time.Second)
	s.phoneInput.mu.Unlock()
	if send(t, s, "GET", "/api/phone-input/"+current.ID, "").Code != 410 {
		t.Fatal("expired session accepted")
	}
	current = createPhoneSession(t, s, "torrent")
	_ = send(t, s, "DELETE", "/api/phone-input/"+current.ID, "")
	client := &http.Client{Timeout: time.Second}
	if resp, err := client.Get(current.URL); err == nil {
		resp.Body.Close()
		t.Fatal("cancelled input still has a LAN listener")
	}
	if s.phoneInput.current != nil || s.phoneInput.server != nil || s.phoneInput.timer != nil {
		t.Fatal("cancel leaked session resources")
	}
}

func TestPhoneInputRejectsBadValuesAndOfflineNetwork(t *testing.T) {
	s := phoneTestServer(t)
	if send(t, s, "POST", "/api/phone-input", `{"kind":"login"}`).Code != 400 {
		t.Fatal("unscoped input type accepted")
	}
	session := createPhoneSession(t, s, "movie")
	for _, value := range []string{"   ", strings.Repeat("中", 129), "bad\x00value"} {
		if got := postPhone(t, session.URL, "movie", value); got != 400 {
			t.Fatal("invalid value accepted", got)
		}
	}
	session = createPhoneSession(t, s, "torrent")
	if got := postPhone(t, session.URL, "torrent", "file:///private/video.mkv"); got != 400 {
		t.Fatal("unsupported link accepted", got)
	}
	s.ClosePhoneInput()
	s.phoneInput.findHost = func() (string, error) { return "", fmt.Errorf("请先连接局域网") }
	if w := send(t, s, "POST", "/api/phone-input", `{"kind":"movie"}`); w.Code != 503 || !strings.Contains(w.Body.String(), "局域网") {
		t.Fatal("offline input not recoverable", w.Code)
	}
}

func TestConcurrentPhoneSubmissionsHaveOneWinner(t *testing.T) {
	s := phoneTestServer(t)
	session := createPhoneSession(t, s, "tv")
	var wg sync.WaitGroup
	statuses := make(chan int, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			statuses <- postPhone(t, session.URL, "tv", "三体")
		}()
	}
	wg.Wait()
	a, b := <-statuses, <-statuses
	if !((a == 200 && b == 409) || (a == 409 && b == 200)) {
		t.Fatal("more than one final value accepted", a, b)
	}
}

func TestNativePhoneAddressRejectsInvalidHostsWithoutEnumeratingInterfaces(t *testing.T) {
	s := phoneTestServer(t)
	s.phoneInput.findHost = func() (string, error) { t.Fatal("native address path must not enumerate interfaces"); return "", nil }
	for _, address := range []string{"untrusted.example", "8.8.8.8", "127.0.0.1", "0.0.0.0", "::1", "192.168.1.2:80"} {
		payload, _ := json.Marshal(map[string]string{"kind": "movie", "lanAddress": address})
		w := send(t, s, "POST", "/api/phone-input", string(payload))
		if w.Code != 503 || strings.Contains(w.Body.String(), "netlink") {
			t.Fatal("invalid native address did not fail cleanly", address, w.Code)
		}
	}
}

package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	product "tv.flick.local"
)

const testMagnet = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567&dn=Example"

func configureDownloader(t *testing.T, s *Server, client, endpoint, secret string) {
	t.Helper()
	settings := s.state.Settings
	settings.DownloadClient = client
	body, err := json.Marshal(settings)
	if err != nil {
		t.Fatal(err)
	}
	if response := send(t, s, http.MethodPut, "/api/settings", string(body)); response.Code != http.StatusOK {
		t.Fatalf("select downloader: %d %s", response.Code, response.Body.String())
	}
	field := "password"
	if client == "aria2" {
		field = "token"
	}
	config, _ := json.Marshal(map[string]any{"endpoint": endpoint, "username": "flick-test", field: secret, "directory": "/downloads/flick"})
	if response := send(t, s, http.MethodPut, "/api/downloaders/config", string(config)); response.Code != http.StatusOK {
		t.Fatalf("configure downloader: %d %s", response.Code, response.Body.String())
	}
}

func TestQBittorrentDownloaderCanTestAndSubmitMagnet(t *testing.T) {
	var gotLogin, gotVersion, gotAdd bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/v2/auth/login":
			if r.Method != http.MethodPost || r.ParseForm() != nil || r.Form.Get("username") != "flick-test" || r.Form.Get("password") != "qb-secret" {
				t.Errorf("bad qB login: %s %v", r.Method, r.Form)
			}
			gotLogin = true
			http.SetCookie(w, &http.Cookie{Name: "SID", Value: "test-session", Path: "/"})
			_, _ = w.Write([]byte("Ok."))
		case "/api/v2/app/version":
			cookie, _ := r.Cookie("SID")
			if cookie == nil || cookie.Value != "test-session" {
				t.Errorf("missing qB session cookie")
			}
			gotVersion = true
			_, _ = w.Write([]byte("v5.1.0"))
		case "/api/v2/torrents/add":
			if r.Method != http.MethodPost || r.ParseForm() != nil || r.Form.Get("urls") != testMagnet || r.Form.Get("savepath") != "/downloads/flick" {
				t.Errorf("bad qB add request: %s %v", r.Method, r.Form)
			}
			gotAdd = true
			_, _ = w.Write([]byte("Ok."))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()
	s := New(product.Load(), "qb-test", false, "")
	configureDownloader(t, s, "qbittorrent", server.URL, "qb-secret")
	if response := send(t, s, http.MethodPost, "/api/downloaders/test", `{}`); response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "v5.1.0") {
		t.Fatalf("qB connection test: %d %s", response.Code, response.Body.String())
	}
	if response := send(t, s, http.MethodPost, "/api/downloaders/add", `{"magnet":"`+testMagnet+`"}`); response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"status":"submitted"`) {
		t.Fatalf("qB add: %d %s", response.Code, response.Body.String())
	}
	if !gotLogin || !gotVersion || !gotAdd {
		t.Fatalf("expected qB requests: login=%t version=%t add=%t", gotLogin, gotVersion, gotAdd)
	}
}

func TestAria2DownloaderCanTestAndSubmitMagnet(t *testing.T) {
	var gotVersion, gotAdd bool
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/jsonrpc" || r.Method != http.MethodPost {
			t.Errorf("unexpected RPC target: %s %s", r.Method, r.URL.Path)
			http.NotFound(w, r)
			return
		}
		var request struct {
			Method string            `json:"method"`
			Params []json.RawMessage `json:"params"`
		}
		if json.NewDecoder(r.Body).Decode(&request) != nil || len(request.Params) == 0 || string(request.Params[0]) != `"token:aria-secret"` {
			t.Errorf("bad RPC request: %#v", request)
		}
		switch request.Method {
		case "aria2.getVersion":
			gotVersion = true
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":"flick","result":{"version":"1.37.0"}}`))
		case "aria2.addUri":
			var uris []string
			if len(request.Params) < 3 || json.Unmarshal(request.Params[1], &uris) != nil || len(uris) != 1 || uris[0] != testMagnet {
				t.Errorf("bad addUri params: %s", request.Params)
			}
			var options map[string]string
			if json.Unmarshal(request.Params[2], &options) != nil || options["dir"] != "/downloads/flick" {
				t.Errorf("bad aria2 options: %s", request.Params)
			}
			gotAdd = true
			_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":"flick","result":"0123456789abcdef"}`))
		default:
			t.Errorf("unexpected RPC method %q", request.Method)
			http.Error(w, "method not found", http.StatusBadRequest)
		}
	}))
	defer server.Close()
	s := New(product.Load(), "aria-test", false, "")
	configureDownloader(t, s, "aria2", server.URL+"/jsonrpc", "aria-secret")
	if response := send(t, s, http.MethodPost, "/api/downloaders/test", `{}`); response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "1.37.0") {
		t.Fatalf("aria2 connection test: %d %s", response.Code, response.Body.String())
	}
	if response := send(t, s, http.MethodPost, "/api/downloaders/add", `{"magnet":"`+testMagnet+`"}`); response.Code != http.StatusOK || !strings.Contains(response.Body.String(), "0123456789abcdef") {
		t.Fatalf("aria2 add: %d %s", response.Code, response.Body.String())
	}
	if !gotVersion || !gotAdd {
		t.Fatalf("expected aria2 requests: version=%t add=%t", gotVersion, gotAdd)
	}
}

func TestDownloaderCredentialsAreNotReturnedAndSurviveRestart(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "downloader-state", false, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	settings := s.state.Settings
	settings.DownloadClient = "aria2"
	encoded, _ := json.Marshal(settings)
	if response := send(t, s, http.MethodPut, "/api/settings", string(encoded)); response.Code != http.StatusOK {
		t.Fatal(response.Code, response.Body.String())
	}
	if response := send(t, s, http.MethodPut, "/api/downloaders/config", `{"endpoint":"http://127.0.0.1:6800/jsonrpc","token":"do-not-return"}`); response.Code != http.StatusOK || strings.Contains(response.Body.String(), "do-not-return") {
		t.Fatalf("secret was returned by save: %d %s", response.Code, response.Body.String())
	}
	if response := send(t, s, http.MethodGet, "/api/settings", ""); response.Code != http.StatusOK || strings.Contains(response.Body.String(), "do-not-return") || !strings.Contains(response.Body.String(), `"tokenConfigured":true`) {
		t.Fatalf("secret was returned by settings: %d %s", response.Code, response.Body.String())
	}
	restarted := New(product.Load(), "downloader-state-restart", false, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	if restarted.state.Downloaders.Token != "do-not-return" || restarted.state.Settings.DownloadClient != "aria2" {
		t.Fatal("downloader configuration did not survive restart")
	}
	data, err := os.ReadFile(filepath.Join(dir, "state.json"))
	if err != nil || !strings.Contains(string(data), "do-not-return") {
		t.Fatal("configuration was not stored in private state", err)
	}
}

func TestDownloaderRejectsInvalidMagnetsAndEndpointSchemes(t *testing.T) {
	s := New(product.Load(), "downloader-validation", false, "")
	for _, endpoint := range []string{"file:///tmp/aria2", "http://user:pass@example.test", "http://example.test/path?secret=x", "http://example.test/#fragment"} {
		body, _ := json.Marshal(map[string]string{"endpoint": endpoint})
		if response := send(t, s, http.MethodPut, "/api/downloaders/config", string(body)); response.Code != http.StatusBadRequest {
			t.Fatalf("endpoint %q returned %d: %s", endpoint, response.Code, response.Body.String())
		}
	}
	for _, magnet := range []string{"https://example.test/a.torrent", "magnet:?dn=no-hash", "magnet:?xt=urn:btih:short"} {
		body, _ := json.Marshal(map[string]string{"magnet": magnet})
		if response := send(t, s, http.MethodPost, "/api/downloaders/add", string(body)); response.Code != http.StatusBadRequest {
			t.Fatalf("magnet %q returned %d: %s", magnet, response.Code, response.Body.String())
		}
	}
}

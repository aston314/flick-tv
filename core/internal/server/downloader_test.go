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
	if restarted.state.DownloaderProfiles["aria2"].Token != "do-not-return" || restarted.state.Settings.DownloadClient != "aria2" {
		t.Fatal("downloader configuration did not survive restart")
	}
	data, err := os.ReadFile(filepath.Join(dir, "state.json"))
	if err != nil || !strings.Contains(string(data), "do-not-return") {
		t.Fatal("configuration was not stored in private state", err)
	}
}

func selectDownloader(t *testing.T, s *Server, client string) {
	t.Helper()
	settings := s.state.Settings
	settings.DownloadClient = client
	body, _ := json.Marshal(settings)
	if response := send(t, s, http.MethodPut, "/api/settings", string(body)); response.Code != http.StatusOK {
		t.Fatalf("select %s: %d %s", client, response.Code, response.Body.String())
	}
}

func TestDownloaderProfilesRemainSeparateAcrossSwitchesAndRestart(t *testing.T) {
	dir := t.TempDir()
	s := New(product.Load(), "profiles", false, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	configureDownloader(t, s, "aria2", "http://127.0.0.1:6800/jsonrpc", "aria-private")
	configureDownloader(t, s, "qbittorrent", "http://127.0.0.1:8080", "qb-private")
	for _, client := range []string{"aria2", "none", "qbittorrent", "aria2"} {
		selectDownloader(t, s, client)
	}
	// A queued qB edit finishing after the selection changes must still update qB.
	response := send(t, s, http.MethodPut, "/api/downloaders/config?client=qbittorrent", `{"directory":"/qb-only"}`)
	if response.Code != http.StatusOK {
		t.Fatal(response.Code, response.Body.String())
	}
	restarted := New(product.Load(), "profiles-restart", false, "")
	if err := restarted.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	aria := restarted.state.DownloaderProfiles["aria2"]
	qb := restarted.state.DownloaderProfiles["qbittorrent"]
	if aria.Endpoint != "http://127.0.0.1:6800/jsonrpc" || aria.Token != "aria-private" || aria.Directory != "/downloads/flick" || aria.Username != "" || aria.Password != "" {
		t.Fatal("Aria2 profile changed after editing qB")
	}
	if qb.Endpoint != "http://127.0.0.1:8080" || qb.Password != "qb-private" || qb.Username != "flick-test" || qb.Directory != "/qb-only" || qb.Token != "" {
		t.Fatal("qB profile was not kept separate")
	}
	for _, path := range []string{"/api/settings", "/api/downloaders/config?client=aria2", "/api/downloaders/config?client=qbittorrent"} {
		response := send(t, restarted, http.MethodGet, path, "")
		if response.Code != http.StatusOK || strings.Contains(response.Body.String(), "aria-private") || strings.Contains(response.Body.String(), "qb-private") {
			t.Fatalf("profile API exposed credentials: %s", path)
		}
	}
	response = send(t, restarted, http.MethodPut, "/api/downloaders/config?client=qbittorrent", `{"clearAuth":true}`)
	if response.Code != http.StatusOK || restarted.state.DownloaderProfiles["aria2"].Token != "aria-private" || restarted.state.DownloaderProfiles["qbittorrent"].Password != "" {
		t.Fatal("clearing qB credentials affected Aria2")
	}
}

func TestDownloaderExplicitConnectionTestUsesRequestedProfile(t *testing.T) {
	calls := 0
	aria := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		var body struct {
			Method string   `json:"method"`
			Params []string `json:"params"`
		}
		if r.URL.Path != "/jsonrpc" || json.NewDecoder(r.Body).Decode(&body) != nil || body.Method != "aria2.getVersion" || len(body.Params) != 1 || body.Params[0] != "token:aria-private" {
			t.Error("connection test used the wrong profile or credentials")
		}
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":"flick","result":{"version":"1.37.0"}}`))
	}))
	defer aria.Close()
	s := New(product.Load(), "explicit-profile", false, "")
	configureDownloader(t, s, "aria2", aria.URL+"/jsonrpc", "aria-private")
	configureDownloader(t, s, "qbittorrent", "http://127.0.0.1:1", "qb-private")
	response := send(t, s, http.MethodPost, "/api/downloaders/test?client=aria2", `{}`)
	if response.Code != http.StatusOK || calls != 1 || !strings.Contains(response.Body.String(), `"client":"aria2"`) {
		t.Fatalf("explicit test followed current selection: %d %s", response.Code, response.Body.String())
	}
}

func TestDownloaderLegacyMigrationKeepsEndpointWithItsOwner(t *testing.T) {
	for _, selected := range []string{"aria2", "qbittorrent", "none"} {
		t.Run(selected, func(t *testing.T) {
			dir := t.TempDir()
			legacy := defaultState()
			legacy.Settings.DownloadClient = selected
			legacy.Downloaders = downloaderSettings{
				Endpoint: "http://127.0.0.1:6800/jsonrpc", Token: "legacy-aria",
				Username: "legacy-user", Password: "legacy-qb", Directory: "/aria",
			}
			data, _ := json.Marshal(legacy)
			if err := os.WriteFile(filepath.Join(dir, "state.json"), data, 0600); err != nil {
				t.Fatal(err)
			}
			s := New(product.Load(), "legacy", false, "")
			if err := s.OpenState(dir); err != nil {
				t.Fatal(err)
			}
			aria, qb := s.state.DownloaderProfiles["aria2"], s.state.DownloaderProfiles["qbittorrent"]
			if aria.Endpoint != legacy.Downloaders.Endpoint || aria.Token != "legacy-aria" || aria.Password != "" || aria.Username != "" || aria.Directory != "/aria" {
				t.Fatal("legacy RPC profile was not migrated to Aria2")
			}
			if qb.Endpoint != "" || qb.Directory != "" || qb.Password != "legacy-qb" || qb.Username != "legacy-user" || qb.Token != "" {
				t.Fatal("migration copied Aria2's address into qB or lost qB credentials")
			}
			if s.state.Downloaders != (downloaderSettings{}) || s.state.migrateDownloaders() {
				t.Fatal("migration is not idempotent")
			}
			restarted := New(product.Load(), "legacy-restart", false, "")
			if err := restarted.OpenState(dir); err != nil {
				t.Fatal(err)
			}
			if restarted.state.DownloaderProfiles["aria2"] != aria || restarted.state.DownloaderProfiles["qbittorrent"] != qb {
				t.Fatal("migration did not persist both profiles")
			}
		})
	}
}

func TestDownloaderProfileSaveFailureDoesNotMutateEitherProfile(t *testing.T) {
	s := New(product.Load(), "profile-failure", false, "")
	configureDownloader(t, s, "aria2", "http://127.0.0.1:6800/jsonrpc", "aria-private")
	configureDownloader(t, s, "qbittorrent", "http://127.0.0.1:8080", "qb-private")
	aria, qb := s.state.DownloaderProfiles["aria2"], s.state.DownloaderProfiles["qbittorrent"]
	s.stateDir = filepath.Join(t.TempDir(), "missing")
	response := send(t, s, http.MethodPut, "/api/downloaders/config?client=aria2", `{"endpoint":"http://127.0.0.1:6801/jsonrpc"}`)
	if response.Code != http.StatusInternalServerError || s.state.DownloaderProfiles["aria2"] != aria || s.state.DownloaderProfiles["qbittorrent"] != qb {
		t.Fatal("failed save changed a profile")
	}
	for _, path := range []string{"/api/downloaders/config?client=other", "/api/downloaders/config?client=none"} {
		response := send(t, s, http.MethodPut, path, `{"endpoint":"http://127.0.0.1:1"}`)
		if response.Code != http.StatusBadRequest || len(s.state.DownloaderProfiles) != 2 {
			t.Fatal("invalid client changed stored profiles")
		}
	}
}

func TestDownloaderRejectsInvalidMagnetsAndEndpointSchemes(t *testing.T) {
	s := New(product.Load(), "downloader-validation", false, "")
	selectDownloader(t, s, "aria2")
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

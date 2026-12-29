package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
	product "tv.flick.local"
)

func TestUpdateManifestValidation(t *testing.T) {
	hash := strings.Repeat("a", 64)
	repo := "aston314/flick-tv"
	asset := fmt.Sprintf(`"size":1,"sha256":"%s","download_url":"https://github.com/%s/releases/download/v0.1.6/flick-tv-0.1.6-android-arm64-armv7.apk"`, hash, repo)
	raw := []byte(fmt.Sprintf(`{"schema":1,"channel":"stable","package_name":"tv.flick.local","version_code":58,"version_name":"0.1.6","certificate_sha256":"%s","min_sdk":23,"abis":["arm64-v8a"],%s}`, hash, asset))
	got, err := decodeUpdateManifest(raw, repo, "tv.flick.local", "flick-tv", "android")
	if err != nil || got.VersionCode != 58 {
		t.Fatalf("%+v %v", got, err)
	}
	for _, bad := range []string{strings.ReplaceAll(string(raw), "tv.flick.local", "wrong"), strings.ReplaceAll(string(raw), "stable", "preview"), strings.ReplaceAll(string(raw), "github.com/aston314", "example.com/aston314")} {
		if _, err := decodeUpdateManifest([]byte(bad), repo, "tv.flick.local", "flick-tv", "android"); err == nil {
			t.Fatalf("accepted %s", bad)
		}
	}
	desktop := fmt.Sprintf(`{"schema":1,"channel":"stable","product_id":"flick-tv","version_code":3,"version_name":"0.1.6","platforms":[{"platform":"macos-arm64","size":10,"sha256":"%s","download_url":"https://github.com/%s/releases/download/v0.1.6/Flick-v0.1.6-macos-arm64.zip"}]}`, hash, repo)
	if _, err := decodeUpdateManifest([]byte(desktop), repo, "tv.flick.local", "flick-tv", "macos-arm64"); err != nil {
		t.Fatal(err)
	}
	if _, err := decodeUpdateManifest([]byte(desktop), repo, "tv.flick.local", "flick-tv", "windows-amd64"); err == nil {
		t.Fatal("cross-platform ZIP accepted")
	}
	for _, unsupported := range []string{"macos-universal", "macos-amd64"} {
		if _, err := decodeUpdateManifest([]byte(desktop), repo, "tv.flick.local", "flick-tv", unsupported); err == nil {
			t.Fatalf("ARM64-only ZIP offered to %s", unsupported)
		}
	}
}
func TestUpdateFixtureCadenceAndPersistence(t *testing.T) {
	dir := t.TempDir()
	now := time.Unix(10000, 0)
	s := New(product.Load(), "preview", true, "")
	if err := s.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	s.updates.now = func() time.Time { return now }
	call := func(s *Server, method, path, body string) updateStatus {
		t.Helper()
		w := httptest.NewRecorder()
		s.ServeHTTP(w, httptest.NewRequest(method, "/api/updates?"+path, strings.NewReader(body)))
		if w.Code != http.StatusOK {
			t.Fatalf("%d %s", w.Code, w.Body.String())
		}
		var got updateStatus
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatal(err)
		}
		return got
	}
	previous := call(s, "POST", "action=check&demo=1", "{}")
	if previous.Known == nil || previous.Known.VersionCode != s.cfg.VersionCode+1 {
		t.Fatalf("%+v", previous)
	}
	now = now.Add(time.Minute)
	cached := call(s, "POST", "action=check", "{}")
	if cached.Attempt != previous.Attempt || cached.Known == nil {
		t.Fatalf("%+v", cached)
	}
	seen := call(s, "POST", "action=seen", fmt.Sprintf(`{"versionCode":%d}`, previous.Known.VersionCode))
	if seen.Notified != previous.Known.VersionCode {
		t.Fatal(seen)
	}
	reopened := New(product.Load(), "preview", true, "")
	if err := reopened.OpenState(dir); err != nil {
		t.Fatal(err)
	}
	reopened.updates.now = func() time.Time { return now }
	remembered := call(reopened, "GET", "", "")
	if remembered.Notified != seen.Notified || remembered.Known == nil {
		t.Fatal(remembered)
	}
	now = now.Add(time.Hour)
	fresh := call(reopened, "POST", "action=check", "{}")
	if fresh.Attempt == previous.Attempt || fresh.Known != nil {
		t.Fatal(fresh)
	}
	manual := call(reopened, "POST", "action=check&manual=1&platform=macos-arm64&demo=1", "{}")
	if manual.CurrentCode != s.cfg.DesktopVersionCode || manual.Known == nil {
		t.Fatal(manual)
	}
}

func TestUpdateManifestRollbackAndFailure(t *testing.T) {
	// Exercise the production decision separately from network/platform routing.
	current := 10
	record := updateRecord{Known: &updateRelease{VersionCode: 13}, Notified: 13}
	applyManifestResult(&record, &updateRelease{VersionCode: 11}, nil, current)
	if record.Known == nil || record.Known.VersionCode != 11 || record.Failure || record.Notified != 13 {
		t.Fatalf("lower compatible replacement: %+v", record)
	}
	applyManifestResult(&record, nil, fmt.Errorf("network failure"), current)
	if record.Known == nil || record.Known.VersionCode != 11 || !record.Failure {
		t.Fatalf("failed fetch must retain replacement: %+v", record)
	}
	applyManifestResult(&record, &updateRelease{VersionCode: current}, nil, current)
	if record.Known != nil || record.Failure {
		t.Fatalf("withdrawn update must clear: %+v", record)
	}
	applyManifestResult(&record, &updateRelease{VersionCode: current - 1}, nil, current)
	if record.Known != nil || record.Failure {
		t.Fatalf("older manifest must not offer downgrade: %+v", record)
	}
}

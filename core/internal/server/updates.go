package server

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

const updateInterval = time.Hour
const manifestLimit = 64 << 10

type updateRelease struct {
	MinSDK      int      `json:"minSDK,omitempty"`
	ABIs        []string `json:"abis,omitempty"`
	VersionCode int      `json:"versionCode"`
	VersionName string   `json:"versionName"`
	Notes       string   `json:"notes,omitempty"`
	ReleaseURL  string   `json:"releaseUrl"`
}
type updateRecord struct {
	Attempt  int64          `json:"attempt"`
	Known    *updateRelease `json:"known,omitempty"`
	Notified int            `json:"notified,omitempty"`
	Failure  bool           `json:"failure,omitempty"`
}
type updateHost struct {
	ID, Name  string
	Code, SDK int
	ABIs      []string
}

func (s *Server) ConfigureUpdateHost(id, name string, code, sdk int, abis string) {
	s.updates.host = updateHost{ID: id, Name: name, Code: code, SDK: sdk, ABIs: strings.Split(abis, ",")}
}

type updateService struct {
	host    updateHost
	mu      sync.Mutex
	loaded  bool
	records map[string]updateRecord
	busy    bool
	client  *http.Client
	now     func() time.Time
}
type updateStatus struct {
	Supported      bool   `json:"supported"`
	CurrentVersion string `json:"currentVersion"`
	CurrentCode    int    `json:"currentCode"`
	Platform       string `json:"platform,omitempty"`
	ReleasePage    string `json:"releasePage,omitempty"`
	Busy           bool   `json:"busy"`
	updateRecord
}

func (s *Server) updatePlatform(r *http.Request) string {
	if s.fixture {
		switch r.URL.Query().Get("platform") {
		case "macos-arm64":
			return "macos-arm64"
		case "windows-amd64":
			return "windows-amd64"
		default:
			return "android"
		}
	}
	if runtime.GOOS == "android" {
		if s.updates.host.ID == s.cfg.ApplicationID && s.updates.host.Code > 0 {
			return "android"
		}
		return ""
	}
	if s.desktopMedia != nil {
		switch runtime.GOOS {
		case "darwin":
			if runtime.GOARCH == "arm64" {
				return "macos-arm64"
			}
		case "windows":
			return "windows-amd64"
		}
	}
	return ""
}
func (s *Server) updateAPI(w http.ResponseWriter, r *http.Request) {
	platform := s.updatePlatform(r)
	current := s.cfg.VersionCode
	name := s.cfg.VersionName
	if h := s.updates.host; h.Code > 0 {
		current = h.Code
		name = h.Name
	}
	if platform != "" && platform != "android" {
		current = s.cfg.DesktopVersionCode
	}
	repo := s.cfg.ReleaseRepository
	status := updateStatus{Supported: platform != "" && repo != "" && current > 0, CurrentVersion: name, CurrentCode: current, Platform: platform}
	if !status.Supported {
		writeJSON(w, 200, status)
		return
	}
	status.ReleasePage = "https://github.com/" + repo + "/releases/latest"
	u := &s.updates
	u.mu.Lock()
	if !u.loaded {
		u.records = map[string]updateRecord{}
		if s.stateDir != "" {
			f, err := os.Open(filepath.Join(s.stateDir, "updates.json"))
			if err == nil {
				_ = json.NewDecoder(io.LimitReader(f, manifestLimit)).Decode(&u.records)
				f.Close()
			}
		}
		if u.records == nil {
			u.records = map[string]updateRecord{}
		}
		u.loaded = true
	}
	record := u.records[platform]
	if record.Known != nil && record.Known.VersionCode <= current {
		record.Known = nil
	}
	now := time.Now()
	if u.now != nil {
		now = u.now()
	}
	if r.Method == http.MethodPost && r.URL.Query().Get("action") == "seen" {
		var body struct {
			VersionCode int `json:"versionCode"`
		}
		if json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&body) == nil && record.Known != nil && body.VersionCode == record.Known.VersionCode {
			record.Notified = body.VersionCode
			u.records[platform] = record
			u.persist(s.stateDir)
		}
	} else if r.Method == http.MethodPost && r.URL.Query().Get("action") == "check" && !u.busy && (r.URL.Query().Get("manual") == "1" || record.Attempt == 0 || now.Unix() < record.Attempt || now.Unix()-record.Attempt >= int64(updateInterval.Seconds())) {
		u.busy = true
		record.Attempt = now.Unix()
		u.records[platform] = record
		u.persist(s.stateDir)
		u.mu.Unlock()
		var found *updateRelease
		var err error
		if s.fixture {
			delta := 0
			if r.URL.Query().Get("demo") == "1" {
				delta = 1
			}
			found = &updateRelease{VersionCode: current + delta, VersionName: "0.1.10 (预览测试)", Notes: "这是测试更新，不会下载安装包。", ReleaseURL: status.ReleasePage}
		} else {
			found, err = u.fetch(r.Context(), repo, s.cfg.ApplicationID, s.cfg.ProductID, platform)
		}
		u.mu.Lock()
		record = u.records[platform]
		if err == nil && platform == "android" && !s.fixture {
			compatible := false
			for _, abi := range found.ABIs {
				for _, hostABI := range u.host.ABIs {
					if abi == hostABI {
						compatible = true
					}
				}
			}
			if !compatible || found.MinSDK > u.host.SDK {
				err = fmt.Errorf("update is incompatible with this device")
			}
		}
		applyManifestResult(&record, found, err, current)
		u.busy = false
		u.records[platform] = record
		u.persist(s.stateDir)
	}
	status.updateRecord = record
	status.Busy = u.busy
	u.mu.Unlock()
	writeJSON(w, 200, status)
}

// A successful compatible manifest is authoritative, even after withdrawal or rollback.
func applyManifestResult(record *updateRecord, found *updateRelease, err error, current int) {
	record.Failure = err != nil
	if err == nil {
		record.Known = nil
		if found != nil && found.VersionCode > current {
			record.Known = found
		}
	}
	if record.Known != nil && record.Known.VersionCode <= current {
		record.Known = nil
	}
}

func (u *updateService) persist(dir string) {
	if dir == "" {
		return
	}
	f, err := os.CreateTemp(dir, "updates-*.tmp")
	if err != nil {
		return
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(u.records)
	if closeErr := f.Close(); err == nil && closeErr == nil {
		_ = os.Rename(f.Name(), filepath.Join(dir, "updates.json"))
	}
}

type manifestAsset struct {
	Platform    string `json:"platform"`
	DownloadURL string `json:"download_url"`
	Size        int64  `json:"size"`
	SHA256      string `json:"sha256"`
}
type updateManifest struct {
	Schema      int      `json:"schema"`
	Channel     string   `json:"channel"`
	PackageName string   `json:"package_name"`
	ProductID   string   `json:"product_id"`
	VersionCode int      `json:"version_code"`
	VersionName string   `json:"version_name"`
	Notes       string   `json:"release_notes"`
	Certificate string   `json:"certificate_sha256"`
	MinSDK      int      `json:"min_sdk"`
	ABIs        []string `json:"abis"`
	manifestAsset
	Platforms []manifestAsset `json:"platforms"`
}

func validHash(value string) bool {
	b, err := hex.DecodeString(value)
	return err == nil && len(b) == 32
}
func validAsset(a manifestAsset, repo, suffix string) bool {
	u, err := url.Parse(a.DownloadURL)
	return err == nil && u.Scheme == "https" && u.Host == "github.com" && u.User == nil && u.RawQuery == "" && u.Fragment == "" && strings.HasPrefix(u.Path, "/"+repo+"/releases/download/") && strings.HasSuffix(u.Path, suffix) && a.Size > 0 && validHash(a.SHA256)
}
func decodeUpdateManifest(data []byte, repo, packageName, productID, platform string) (*updateRelease, error) {
	var m updateManifest
	if len(data) > manifestLimit || json.Unmarshal(data, &m) != nil || m.Schema != 1 || m.Channel != "stable" || m.VersionCode <= 0 || m.VersionName == "" || len(m.VersionName) > 100 {
		return nil, fmt.Errorf("invalid update manifest")
	}
	if platform == "android" {
		if m.PackageName != packageName || !validHash(m.Certificate) || m.MinSDK < 1 || len(m.ABIs) == 0 || !validAsset(m.manifestAsset, repo, ".apk") {
			return nil, fmt.Errorf("invalid Android manifest")
		}
	} else {
		valid := false
		for _, a := range m.Platforms {
			if a.Platform == platform && validAsset(a, repo, ".zip") {
				valid = true
			}
		}
		if m.ProductID != productID || !valid {
			return nil, fmt.Errorf("invalid desktop manifest")
		}
	}
	if len(m.Notes) > 12000 {
		m.Notes = ""
	}
	return &updateRelease{MinSDK: m.MinSDK, ABIs: m.ABIs, VersionCode: m.VersionCode, VersionName: m.VersionName, Notes: m.Notes, ReleaseURL: "https://github.com/" + repo + "/releases/tag/v" + url.PathEscape(m.VersionName)}, nil
}
func (u *updateService) fetch(ctx context.Context, repo, packageName, productID, platform string) (*updateRelease, error) {
	name := "update.json"
	if platform != "android" {
		name = "update-desktop.json"
	}
	req, err := http.NewRequestWithContext(ctx, "GET", "https://github.com/"+repo+"/releases/latest/download/"+name, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	client := u.client
	if client == nil {
		client = &http.Client{Timeout: 12 * time.Second, CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) > 5 || req.URL.Scheme != "https" || (req.URL.Host != "github.com" && req.URL.Host != "release-assets.githubusercontent.com" && req.URL.Host != "objects.githubusercontent.com") {
				return fmt.Errorf("unexpected update manifest redirect")
			}
			return nil
		}}
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return nil, fmt.Errorf("manifest HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, manifestLimit+1))
	if err != nil {
		return nil, err
	}
	return decodeUpdateManifest(data, repo, packageName, productID, platform)
}

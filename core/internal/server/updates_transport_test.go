package server

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

type updateTransportFunc func(*http.Request) (*http.Response, error)

func (f updateTransportFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }
func updateResponse(r *http.Request, code int, body string) *http.Response {
	return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body)), ContentLength: int64(len(body)), Header: make(http.Header), Request: r}
}

const fixtureRepo = "aston314/flick-tv"

func testUpdateManifest(platform string, code int, size int64, hash string) string {
	name := "0.1.10"
	asset := fmt.Sprintf(`"size":%d,"sha256":"%s","download_url":"https://github.com/%s/releases/download/v%s/%s"`, size, hash, fixtureRepo, name, expectedAssetName(name, platform))
	if platform == "android" {
		return fmt.Sprintf(`{"schema":1,"channel":"stable","package_name":"tv.flick.local","version_code":%d,"version_name":"%s","certificate_sha256":"%s","min_sdk":23,"abis":["arm64-v8a"],%s}`, code, name, strings.Repeat("a", 64), asset)
	}
	return fmt.Sprintf(`{"schema":1,"channel":"stable","product_id":"flick-tv","version_code":%d,"version_name":"%s","platforms":[{"platform":"%s",%s}]}`, code, name, platform, asset)
}
func manifestURLs(platform string) string {
	name := "update.json"
	if platform != "android" {
		name = "update-desktop.json"
	}
	return "https://github.com/" + fixtureRepo + "/releases/latest/download/" + name
}
func TestUpdateProxyOrderAndValidatedFallback(t *testing.T) {
	for _, platform := range []string{"android", "macos-arm64", "windows-amd64"} {
		t.Run(platform, func(t *testing.T) {
			for _, selected := range []string{updateProxies[2], "direct", updateProxies[0]} {
				for _, success := range []int{1, 2, 5} {
					want := updateRoutes(selected, manifestURLs(platform))
					if success > len(want) {
						continue
					}
					var calls []string
					u := updateService{host: updateHost{SDK: 30, ABIs: []string{"arm64-v8a"}}}
					u.client = &http.Client{Transport: updateTransportFunc(func(r *http.Request) (*http.Response, error) {
						calls = append(calls, r.URL.String())
						if len(calls) == success {
							return updateResponse(r, 200, testUpdateManifest(platform, 99, 10, strings.Repeat("a", 64))), nil
						}
						return updateResponse(r, 502, ""), nil
					})}
					result, err := u.fetch(context.Background(), fixtureRepo, "tv.flick.local", "flick-tv", platform, selected, 1, nil)
					if err != nil || result.VersionCode != 99 || !validTarget(result, fixtureRepo, platform) || !reflect.DeepEqual(calls, want[:success]) {
						t.Fatalf("%+v %v calls=%v want=%v", result, err, calls, want)
					}
				}
			}
		})
	}
}
func TestUpdateRoutesExplicitDirectAndRedirectSecurity(t *testing.T) {
	origin := manifestURLs("android")
	want := []string{updateProxies[2] + origin, updateProxies[0] + origin, updateProxies[1] + origin, updateProxies[3] + origin, origin}
	if got := updateRoutes(updateProxies[2], origin); !reflect.DeepEqual(got, want) {
		t.Fatal(got)
	}
	if got := updateRoutes("direct", origin); !reflect.DeepEqual(got, []string{origin}) {
		t.Fatal(got)
	}
	via, _ := http.NewRequest("GET", want[0], nil)
	for _, bad := range []string{"http://release-assets.githubusercontent.com/x", "https://evil.invalid/x", "https://ghfast.top/x", "https://github.com/x", "https://user@gh-proxy.org/x", "https://gh-proxy.org:444/x"} {
		req, _ := http.NewRequest("GET", bad, nil)
		if updateRedirect(req, []*http.Request{via}) == nil {
			t.Fatal("redirect accepted", bad)
		}
	}
	for _, good := range []string{"https://gh-proxy.org/x", "https://release-assets.githubusercontent.com/x?a=1"} {
		req, _ := http.NewRequest("GET", good, nil)
		if err := updateRedirect(req, []*http.Request{via}); err != nil {
			t.Fatal(err)
		}
	}
}
func TestStaleProxyCannotClearKnownUpdate(t *testing.T) {
	known := &updateRelease{VersionCode: 100, VersionName: "0.1.10"}
	var calls []string
	u := updateService{host: updateHost{SDK: 30, ABIs: []string{"arm64-v8a"}}}
	u.client = &http.Client{Transport: updateTransportFunc(func(r *http.Request) (*http.Response, error) {
		calls = append(calls, r.URL.String())
		if r.URL.Host == "github.com" {
			return nil, fmt.Errorf("offline")
		}
		return updateResponse(r, 200, testUpdateManifest("android", 99, 10, strings.Repeat("a", 64))), nil
	})}
	found, err := u.fetch(context.Background(), fixtureRepo, "tv.flick.local", "flick-tv", "android", updateProxies[0], 90, known)
	record := updateRecord{Known: known}
	applyManifestResult(&record, found, err, 90)
	if err == nil || len(calls) != 5 || record.Known != known || !record.Failure {
		t.Fatalf("%+v %v %v", record, calls, err)
	}
}
func TestInvalidSizeAndOfficialReleaseIdentity(t *testing.T) {
	raw := testUpdateManifest("android", 99, 10, strings.Repeat("a", 64))
	for _, bad := range []string{strings.Replace(raw, `"size":10`, `"size":999999999`, 1), strings.Replace(raw, "/v0.1.10/", "/v0.1.9/", 1), strings.Replace(raw, "android-arm64-armv7.apk", "unrelated.apk", 1), strings.Replace(raw, "certificate_sha256", "broken_cert", 1)} {
		if _, err := decodeUpdateManifest([]byte(bad), fixtureRepo, "tv.flick.local", "flick-tv", "android"); err == nil {
			t.Fatal("accepted invalid release")
		}
	}
}
func fakeTarget(t *testing.T, platform string, body []byte) updateRelease {
	t.Helper()
	digest := sha256.Sum256(body)
	target, err := decodeUpdateManifest([]byte(testUpdateManifest(platform, 99, int64(len(body)), hex.EncodeToString(digest[:]))), fixtureRepo, "tv.flick.local", "flick-tv", platform)
	if err != nil {
		t.Fatal(err)
	}
	return *target
}
func TestUpdateDownloadTriesRoutesAndVerifiesBytes(t *testing.T) {
	for _, success := range []int{2, 5} {
		dir := t.TempDir()
		u := updateService{downloadsDir: dir}
		body := []byte("verified fixture APK")
		target := fakeTarget(t, "android", body)
		var calls []string
		u.assetClient = &http.Client{Transport: updateTransportFunc(func(r *http.Request) (*http.Response, error) {
			calls = append(calls, r.URL.String())
			switch len(calls) {
			case success:
				return updateResponse(r, 200, string(body)), nil
			case 1:
				return updateResponse(r, 200, strings.Repeat("X", len(body))), nil // right size wrong SHA
			default:
				return updateResponse(r, 200, "short"), nil
			}
		})}
		got, err := u.downloadPackage(context.Background(), dir, "android", updateProxies[0], target)
		if err != nil || !reflect.DeepEqual(calls, updateRoutes(updateProxies[0], target.Asset.DownloadURL)[:success]) {
			t.Fatalf("%s %v %v", got, err, calls)
		}
		out, _ := os.ReadFile(got)
		if !bytes.Equal(out, body) {
			t.Fatal("incorrect final file")
		}
		if _, err = os.Stat(got + ".json"); err != nil {
			t.Fatal(err)
		}
		entries, _ := os.ReadDir(dir)
		for _, e := range entries {
			if strings.HasSuffix(e.Name(), ".part") {
				t.Fatal("partial left behind")
			}
		}
	}
}
func TestUpdateDownloadRejectsAllCorruptRoutesRetainsKnown(t *testing.T) {
	dir := t.TempDir()
	u := updateService{downloadsDir: dir}
	target := fakeTarget(t, "android", []byte("correct"))
	u.records = map[string]updateRecord{"android": {Known: &target}}
	calls := 0
	u.assetClient = &http.Client{Transport: updateTransportFunc(func(r *http.Request) (*http.Response, error) { calls++; return updateResponse(r, 200, "wrong!!"), nil })}
	u.mu.Lock()
	u.startDownload(dir, "android", updateProxies[0], target)
	u.mu.Unlock()
	u.downloadWG.Wait()
	if calls != 5 || u.download.State != "failed" || u.records["android"].Known != &target {
		t.Fatalf("%d %+v", calls, u.download)
	}
	entries, _ := os.ReadDir(dir)
	if len(entries) != 0 {
		t.Fatal("corrupt/partial file published", entries)
	}
}
func TestUpdateDownloadCancellationStopsAllFallbacks(t *testing.T) {
	dir := t.TempDir()
	u := updateService{downloadsDir: dir}
	target := fakeTarget(t, "android", []byte("correct"))
	started := make(chan struct{})
	calls := 0
	u.assetClient = &http.Client{Transport: updateTransportFunc(func(r *http.Request) (*http.Response, error) {
		calls++
		if calls == 1 {
			close(started)
		}
		<-r.Context().Done()
		return nil, r.Context().Err()
	})}
	u.mu.Lock()
	u.startDownload(dir, "android", updateProxies[0], target)
	u.mu.Unlock()
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("download did not start")
	}
	u.mu.Lock()
	u.cancelDownload()
	u.mu.Unlock()
	u.downloadWG.Wait()
	if calls != 1 || u.download.State != "canceled" {
		t.Fatalf("%d %+v", calls, u.download)
	}
}
func testZIP(t *testing.T, extra string) []byte {
	t.Helper()
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	for _, name := range []string{"Flick.exe", "core/flicktv.exe", "core/flicktorrserver.exe", "mpv/libmpv-2.dll"} {
		w, err := z.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		header := make([]byte, 70)
		copy(header, "MZ")
		binary.LittleEndian.PutUint32(header[60:], 64)
		copy(header[64:], "PE\x00\x00")
		binary.LittleEndian.PutUint16(header[68:], 0x8664)
		_, _ = w.Write(header)
	}
	if extra != "" {
		w, _ := z.Create(extra)
		_, _ = w.Write([]byte("bad"))
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}
func TestFlickDesktopZIPVerificationAndNoOverwrite(t *testing.T) {
	dir := t.TempDir()
	for _, extra := range []string{"", "../escape.exe", "C:/unsafe.exe", "flick.exe"} {
		body := testZIP(t, extra)
		file := filepath.Join(dir, "fixture.zip")
		if err := os.WriteFile(file, body, 0600); err != nil {
			t.Fatal(err)
		}
		target := fakeTarget(t, "windows-amd64", body)
		err := verifyUpdatePackage(context.Background(), file, target, "windows-amd64")
		if (err == nil) != (extra == "") {
			t.Fatalf("unexpected ZIP judgment %s: %v", extra, err)
		}
	}
	body := testZIP(t, "")
	target := fakeTarget(t, "windows-amd64", body)
	u := updateService{downloadsDir: dir}
	file := filepath.Join(dir, target.Asset.FileName)
	if err := os.WriteFile(file, []byte("user existing"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := u.downloadPackage(context.Background(), dir, "windows-amd64", "direct", target); err == nil {
		t.Fatal("overwrote existing file")
	}
	out, _ := os.ReadFile(file)
	if string(out) != "user existing" {
		t.Fatal("existing file changed")
	}
}

func TestFlickMacZIPRequiresARM64AndAllRuntimeFiles(t *testing.T) {
	dir := t.TempDir()
	for _, arch := range []uint32{0x0100000c, 0x01000007} {
		var b bytes.Buffer
		z := zip.NewWriter(&b)
		for _, name := range []string{"Flick.app/Contents/MacOS/Flick", "Flick.app/Contents/MacOS/core/flicktv", "Flick.app/Contents/MacOS/core/flicktorrserver", "Flick.app/Contents/Frameworks/mpv/arm64/libmpv.2.dylib", "Flick.app/Contents/Info.plist"} {
			w, e := z.Create(name)
			if e != nil {
				t.Fatal(e)
			}
			content := make([]byte, 8)
			binary.LittleEndian.PutUint32(content, 0xfeedfacf)
			binary.LittleEndian.PutUint32(content[4:], arch)
			_, _ = w.Write(content)
		}
		if e := z.Close(); e != nil {
			t.Fatal(e)
		}
		file := filepath.Join(dir, "mac.zip")
		if e := os.WriteFile(file, b.Bytes(), 0600); e != nil {
			t.Fatal(e)
		}
		target := fakeTarget(t, "macos-arm64", b.Bytes())
		err := verifyUpdatePackage(context.Background(), file, target, "macos-arm64")
		if (err == nil) != (arch == 0x0100000c) {
			t.Fatalf("arch %x: %v", arch, err)
		}
	}
}

package ui

import (
	"archive/zip"
	_ "embed"
	"fmt"
	"io"
	"io/fs"
	"mime"
	"path/filepath"
	"strings"
)

//go:embed index.html
var IndexHTML []byte

//go:embed phone-input.html
var PhoneInputHTML []byte

// Desktop retains its self-contained embedded assets. Android uses the single
// APK asset tree instead of duplicating the same bytes inside each ABI core.
var files fs.FS = defaultAssets

const apkAssetRoot = "assets/flick-ui"

var requiredAssets = []string{
	"app.js", "app.css", "player.js", "subtitles.js", "i18n.js",
	"locales/zh-CN.js", "locales/zh-TW.js", "locales/en-US.js",
	"vendor/libass/NotoSansCJKsc-Regular.otf",
	"vendor/libass/subtitles-octopus.js",
	"vendor/libass/subtitles-octopus-worker.js",
	"vendor/libass/subtitles-octopus-worker-legacy.js",
	"vendor/libass/subtitles-octopus-worker.wasm",
	"vendor/franc/franc.js", "vendor/hls.min.js", "assets/fixture.mp4",
}

// openAPKAssets owns one read-only ZIP handle. There is no unpacked copy,
// temporary file, network fallback, or cache written into application data.
func openAPKAssets(path string) (fs.FS, io.Closer, error) {
	apk, err := zip.OpenReader(path)
	if err != nil {
		return nil, nil, fmt.Errorf("open UI APK: %w", err)
	}
	assets, err := fs.Sub(&apk.Reader, apkAssetRoot)
	if err == nil {
		for _, name := range requiredAssets {
			info, statErr := fs.Stat(assets, name)
			if statErr != nil || !info.Mode().IsRegular() || info.Size() <= 0 {
				err = fmt.Errorf("missing packaged UI asset %q", name)
				break
			}
		}
	}
	if err != nil {
		apk.Close()
		return nil, nil, err
	}
	return assets, apk, nil
}

// ConfigureAssets must run once before the HTTP listener is exposed. Android
// fails explicitly when the host did not provide its installed base APK;
// desktop and host fixtures continue to use their existing embedded files.
func ConfigureAssets(apkPath string) (io.Closer, error) {
	if apkPath == "" {
		if files == nil {
			return nil, fmt.Errorf("Android UI APK path is required")
		}
		return nil, nil
	}
	assets, closer, err := openAPKAssets(apkPath)
	if err != nil {
		return nil, err
	}
	files = assets
	return closer, nil
}

type AssetData struct {
	Data        []byte
	ContentType string
}

func Asset(name string) (AssetData, bool) {
	name = strings.TrimPrefix(name, "/")
	if files == nil {
		return AssetData{}, false
	}
	data, err := fs.ReadFile(files, name)
	if err != nil {
		return AssetData{}, false
	}
	kind := mime.TypeByExtension(filepath.Ext(name))
	if kind == "" {
		kind = "application/octet-stream"
	}
	return AssetData{data, kind}, true
}

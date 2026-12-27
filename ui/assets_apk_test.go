//go:build !android

package ui

import (
	"archive/zip"
	"bytes"
	"io/fs"
	"os"
	"path/filepath"
	"testing"
)

func makeAssetAPK(t *testing.T, omit string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "base.apk")
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	z := zip.NewWriter(f)
	err = fs.WalkDir(defaultAssets, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() || name == omit {
			return nil
		}
		data, err := fs.ReadFile(defaultAssets, name)
		if err != nil {
			return err
		}
		entry, err := z.Create(apkAssetRoot + "/" + name)
		if err != nil {
			return err
		}
		_, err = entry.Write(data)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	outside, err := z.Create("assets/unrelated-secret.txt")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := outside.Write([]byte("isolated")); err != nil {
		t.Fatal(err)
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	if err := f.Close(); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestAPKAssetsHaveExactDesktopBytes(t *testing.T) {
	path := makeAssetAPK(t, "")
	assets, closer, err := openAPKAssets(path)
	if err != nil {
		t.Fatal(err)
	}
	defer closer.Close()
	err = fs.WalkDir(defaultAssets, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		want, err := fs.ReadFile(defaultAssets, name)
		if err != nil {
			return err
		}
		got, err := fs.ReadFile(assets, name)
		if err != nil {
			return err
		}
		if !bytes.Equal(want, got) {
			t.Errorf("asset changed: %s", name)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"../unrelated-secret.txt", "../../AndroidManifest.xml", "unrelated-secret.txt"} {
		if _, err := fs.ReadFile(assets, name); err == nil {
			t.Errorf("asset escape: %s", name)
		}
	}
}

func TestAPKAssetsFailBeforeReadyWhenFontMissing(t *testing.T) {
	path := makeAssetAPK(t, "vendor/libass/NotoSansCJKsc-Regular.otf")
	if _, closer, err := openAPKAssets(path); err == nil {
		closer.Close()
		t.Fatal("accepted missing fallback font")
	}
	if _, _, err := openAPKAssets(filepath.Join(t.TempDir(), "missing.apk")); err == nil {
		t.Fatal("accepted missing base APK")
	}
}

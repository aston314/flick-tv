package flicktv

import (
	"encoding/json"
	"os"
	"testing"
)

func TestLoadUsesReleaseManifest(t *testing.T) {
	cfg := Load()
	if cfg.ProductID != "flick-tv" || cfg.ApplicationID != "tv.flick.local" {
		t.Fatalf("unexpected release identity: %#v", cfg)
	}
	source, err := os.ReadFile("app.json")
	if err != nil {
		t.Fatal(err)
	}
	var expected struct {
		VersionName string `json:"versionName"`
		VersionCode int    `json:"versionCode"`
	}
	if err := json.Unmarshal(source, &expected); err != nil {
		t.Fatal(err)
	}
	if expected.VersionName == "" || expected.VersionCode <= 0 || cfg.VersionName != expected.VersionName || cfg.VersionCode != expected.VersionCode {
		t.Fatalf("runtime version differs from release manifest: %#v", cfg)
	}
	if cfg.CanvasWidth != 1280 || cfg.CanvasHeight != 720 || cfg.PlayerAdapter != "libmpv-android-desktop" || cfg.TorrentAdapter != "torrserver-go" {
		t.Fatalf("release manifest did not populate runtime settings: %#v", cfg)
	}
}

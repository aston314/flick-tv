package flicktv

import "testing"

func TestLoadUsesReleaseManifest(t *testing.T) {
	cfg := Load()
	if cfg.ProductID != "flick-tv" || cfg.ApplicationID != "tv.flick.local" || cfg.VersionName != "0.1.4" || cfg.VersionCode != 55 {
		t.Fatalf("unexpected release identity: %#v", cfg)
	}
	if cfg.CanvasWidth != 1280 || cfg.CanvasHeight != 720 || cfg.PlayerAdapter != "libmpv-android" || cfg.TorrentAdapter != "flick-upstream-rust" {
		t.Fatalf("release manifest did not populate runtime settings: %#v", cfg)
	}
}

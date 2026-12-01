package flicktv

import "os"

type Config struct {
	ProductID      string `json:"productId"`
	DisplayName    string `json:"displayName"`
	ApplicationID  string `json:"applicationId"`
	VersionName    string `json:"versionName"`
	VersionCode    int    `json:"versionCode"`
	CanvasWidth    int    `json:"canvasWidth"`
	CanvasHeight   int    `json:"canvasHeight"`
	PlayerAdapter  string `json:"playerAdapter"`
	TorrentAdapter string `json:"torrentAdapter"`
	RemoteLibrary  bool   `json:"remoteLibrary"`
	LinkDownloads  bool   `json:"linkDownloads"`
}

func Load() Config {
	return Config{
		ProductID:      "flick-tv",
		DisplayName:    "Flick TV",
		ApplicationID:  "tv.flick.local",
		VersionName:    "0.1.2",
		VersionCode:    3,
		CanvasWidth:    1280,
		CanvasHeight:   720,
		PlayerAdapter:  "libmpv-android",
		TorrentAdapter: "flick-upstream-rust",
		RemoteLibrary:  false,
		LinkDownloads:  false,
	}
}

func FixtureEnabled() bool {
	return os.Getenv("FLICK_TV_FIXTURE") == "1"
}

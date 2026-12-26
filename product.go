package flicktv

import (
	_ "embed"
	"encoding/json"
	"os"
)

//go:embed app.json
var manifest []byte

type Config struct {
	ProductID          string `json:"productId"`
	DisplayName        string `json:"displayName"`
	ApplicationID      string `json:"applicationId"`
	VersionName        string `json:"versionName"`
	VersionCode        int    `json:"versionCode"`
	DesktopVersionCode int    `json:"desktopVersionCode"`
	ReleaseRepository  string `json:"privateRepository"`
	CanvasWidth        int    `json:"canvasWidth"`
	CanvasHeight       int    `json:"canvasHeight"`
	PlayerAdapter      string `json:"playerAdapter"`
	TorrentAdapter     string `json:"torrentAdapter"`
	RemoteLibrary      bool   `json:"remoteLibrary"`
	LinkDownloads      bool   `json:"linkDownloads"`
}

func Load() Config {
	var source struct {
		Config
		Canvas struct{ Width, Height int }
	}
	if err := json.Unmarshal(manifest, &source); err != nil {
		panic(err)
	}
	source.CanvasWidth, source.CanvasHeight = source.Canvas.Width, source.Canvas.Height
	return source.Config
}

func FixtureEnabled() bool {
	return os.Getenv("FLICK_TV_FIXTURE") == "1"
}

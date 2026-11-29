package ui

import (
	_ "embed"
	"strings"
)

//go:embed index.html
var IndexHTML []byte

//go:embed app.css
var css []byte

//go:embed app.js
var js []byte

//go:embed assets/fixture.mp4
var fixtureVideo []byte

type AssetData struct {
	Data        []byte
	ContentType string
}

func Asset(name string) (AssetData, bool) {
	switch strings.TrimPrefix(name, "/") {
	case "app.css":
		return AssetData{css, "text/css; charset=utf-8"}, true
	case "app.js":
		return AssetData{js, "application/javascript; charset=utf-8"}, true
	case "assets/fixture.mp4":
		return AssetData{fixtureVideo, "video/mp4"}, true
	default:
		return AssetData{}, false
	}
}

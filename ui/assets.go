package ui

import (
	"embed"
	"mime"
	"path/filepath"
	"strings"
)

//go:embed index.html
var IndexHTML []byte

//go:embed phone-input.html
var PhoneInputHTML []byte

//go:embed *.js *.css assets/* vendor/libass/* vendor/franc/* vendor/hls.min.js vendor/HLS-LICENSE.txt
var files embed.FS

type AssetData struct {
	Data        []byte
	ContentType string
}

func Asset(name string) (AssetData, bool) {
	name = strings.TrimPrefix(name, "/")
	data, err := files.ReadFile(name)
	if err != nil {
		return AssetData{}, false
	}
	kind := mime.TypeByExtension(filepath.Ext(name))
	if kind == "" {
		kind = "application/octet-stream"
	}
	return AssetData{data, kind}, true
}

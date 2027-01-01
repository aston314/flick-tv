//go:build !android

package ui

import "embed"

//go:embed *.js *.css locales/*.js assets/* vendor/libass/* vendor/franc/* vendor/hls.min.js vendor/HLS-LICENSE.txt
var defaultAssets embed.FS

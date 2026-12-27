//go:build android

package ui

import "io/fs"

// The APK contains the shared assets once, independent of its native ABIs.
var defaultAssets fs.FS

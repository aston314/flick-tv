# Android libmpv integration

The Android shell uses the Java/JNI boundary from mpv-android's
`2026-09-17` release for the first arm64 device line. The release APK is not
used as an application dependency: the build extracts only the native
libraries needed by the player and packages them in
`android/app/src/main/jniLibs/arm64-v8a/`.

Run:

```sh
./scripts/fetch_mpv_android.sh
```

The script verifies the pinned upstream APK SHA256 before extraction. GitHub
Android builds run it before compiling the Go/Rust native binaries. The
remaining ABIs will get their own pinned library set when the full-platform
line starts.

`NativeMpvPlayerController` owns the `TextureView`, libmpv lifecycle,
HTTP-source loading, pause/seek commands and normalized playback events.
`MainActivity` passes the Core loopback address to the controller when the UI
supplies a relative `/api/...` source. The WebView stays above the texture
surface and receives `FlickTVPlayerTime(seconds)` plus playback state events.

Automatic native subtitle selection and OSD remain disabled with
`sub-auto=no`, `sid=no` and `osd-level=0`. Text subtitle tracks are selected
through the shared WebView menu and rendered by its cue overlay. PGS and other
bitmap tracks use libmpv's subtitle compositor after the user selects them;
they display as authored and are not translated. Online text downloads,
translation, bilingual layout, styling and accessibility remain in WebView.

The extracted mpv, FFmpeg and C++ runtime binaries retain their upstream
licenses. Keep the mpv-android and FFmpeg notices with any distributed APK;
do not remove those notices when adding other ABIs.

## Media3 online playback trial

Preview.7 adds `media3-exoplayer` and `media3-exoplayer-hls` 1.9.4 without
Media3 UI, FFmpeg extensions or a disk media cache. `NativePlayerController`
selects Media3 only for the new options bridge when `player=media3`. Existing
`openSourceSession` calls, including all TorrServer media, retain libmpv.
Switches stop the old adapter and release Media3; callbacks verify their
player instance before updating the shared WebView player.

Media3 uses a `SurfaceView` behind the WebView on Android 6 and above, and emits
the existing first-frame, buffering, duration, clock, tracks, errors and size
events. Direct surface output preserves the platform/vendor HDR path; the WebView
still owns controls and captions. The output surface is recreated for every
Media3 session so HDR color metadata and vendor display state cannot carry over
through a reused `SurfaceView`. A black WebView cover stays above the surface
until the current source reports its first frame, preventing the previous video's
last frame from showing during a switch. Playback diagnostics report display HDR
support separately from the current video's PQ/HLG transfer signal. Per-source
HTTP headers are reset with a fresh data source factory on every open. Forward buffer
duration is 15–45 seconds, with a 32 MiB allocation target that takes priority
over duration, plus a 5-second back buffer; no complete video file is stored.

`PixelCopy` poster capture is available from Android 7/API 24. On Android 6 the
video still uses `SurfaceView` for vendor HDR output, but Media3 cannot capture a
poster frame through that API.

The first real-device sample is recorded in
[media3-online-117.md](validation/media3-online-117.md). Online HLS playback
is a trial, separate from the existing torrent subtitle extraction pipeline.

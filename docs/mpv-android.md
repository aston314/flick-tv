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

# 117 device bring-up

The first Android validation target is the SHIELD Android TV reachable as
`192.168.2.117:5555`. It runs Android 11 and uses the `arm64-v8a` native
libraries. The current `app.json`, Gradle build and GitHub Actions workflow
therefore build only that ABI to keep the feedback loop short.

Build and install the exact CI artifact:

```sh
gh run download RUN_ID --name flick-tv-debug-apk-COMMIT_SHA --dir /tmp/flick-tv-apk
./scripts/test-on-117.sh /tmp/flick-tv-apk/app-debug.apk
```

The test script removes the old debug package before installing because a
different local signing key can otherwise produce
`INSTALL_FAILED_UPDATE_INCOMPATIBLE`.

The full-platform line restores `arm64-v8a`, `armeabi-v7a` and `x86_64` in
`app.json` and removes the single-ABI workflow override after the legal Sintel
Torrent path, native first frame, seek, subtitle overlay and Back cleanup have
been verified on 117.

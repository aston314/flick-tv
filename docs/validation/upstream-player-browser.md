# Browser playback acceptance — 2026-11-29

Source line: `codex/upstream-player-parity`, upstream pinned at `5260f9b8ca55`.
Run via `FLICK_TV_PORT=18765 ./scripts/preview.sh fixture` with a separate test
state directory. Every media fixture is explicitly a six-second test pattern;
these results do not establish public Torrent speed or provider availability.

Observed in Chromium:

- Torrent resolution shows `Sintel.mp4` at index **5**; index 0's subtitle is
  excluded from video choices. Start plays the selected file through the
  `/api/torrent/media/...` contract.
- HTML `video.controls` is false. The same custom control bar owns pause,
  seek, speed, next episode, subtitle menus and fullscreen.
- The default playback area starts after the 248 logical-pixel sidebar.
  Fullscreen starts at x=0, and Back restores the right-side area before
  returning to the library. Return restores the original card focus.
- At logical 1280×720, 960×540 and 1920×1080 mobile landscape viewports, the
  stage fills the viewport and controls remain within the player area.
- The first episode's natural end replaces the video with episode 2.
  Episode 1 remains `completed: true` in `/api/history` after replacement.
- A callback with an old source session is ignored.
- A–B loop returns from B≈2s to A≈0.5s. At 1.5× speed, single-episode repeat
  restarts the same video instead of advancing to episode 2.
- `waiting` during pause keeps `paused`; while playing it shows a buffering
  spinner. Playback recovery clears it. An invalid source displays a failure
  with retry; retry reopens the valid source.
- Subtitle search -> select -> download -> Chinese SRT renders actual cues.
- ASS selection starts the local libass worker, paints nontransparent glyphs
  on canvas, and visibly retains yellow italic author styling. Controls raise
  bottom-aligned ASS text above the bar.
- Empty subtitle search, provider error and retry produce their respective
  states. The menu retains focus while browsing results.
- Preferences and progress use Go state storage. Automated tests restart the
  core and confirm persistence and that GET responses never return API keys.

Local gates passed: Go tests, Go race checks, JavaScript syntax, six subtitle
and playback-model regression tests, and `git diff --check`.
GitHub also passed Rust adapter tests and Android arm64 native compilation.
Native surface/first-frame, seek, PiP and cleanup are recorded separately after
installing the exact CI-built APK on 117.

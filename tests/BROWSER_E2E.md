# Offline TV and desktop browser regression

Run this from the checkout:

```sh
python3 scripts/browser-e2e.py
# Wails host layout: 1920×1080, 1280×800, 800×450 and DPR 1/2
python3 scripts/browser-e2e.py --desktop
# Iterate one viewport with a specific Chromium installation:
CHROME_BIN=/path/to/chrome python3 scripts/browser-e2e.py --size 1280x720
```

Requires Python 3, Node.js 22 or newer (native WebSocket) and Chrome or Chromium.
The runner finds `google-chrome`, `google-chrome-stable`, `chromium`,
`chromium-browser` or macOS Google Chrome; set `CHROME_BIN` explicitly as needed.
CI's Ubuntu image already provides Chrome, and the existing Go/WebView job
uses Node 22. No additional npm packages, Android SDK, or local builds needed.

Each run has a fresh browser data directory and synthetic HTTP fixture bound
to 127.0.0.1 on an ephemeral port. CDP denies all nonfixture page requests,
and Chrome background networking and external DNS resolution are disabled.
No real media, provider, trackers, downloaders, user accounts or devices are
accessed. Native player calls/events use an injected bridge fixture. The app
itself is loaded unchanged from the checkout, including all production JS/CSS.
The runner exits nonzero for assertion failures, browser crashes, startup or
CDP timeouts, and terminates its subprocesses. Screenshots and browser/fixture
logs are under `build/browser-e2e` (override with `--out`); CI uploads those on
failure. It runs 960×540, 1280×720 and 1920×1080 by default.

Regression scenarios:

* Movie and TV poster titles use actual one- or two-line height with year labels immediately below
  and aligned poster geometry; the production platform rail keeps the focused
  first and last choices visible and preserves selection and Back navigation.

* TV key dispatch: confirm source/download, open/close filters, navigate source
  cards top to bottom, focus the resumed episode, cancel and return to it.
* A delayed second provider arrives while the user is interacting: the download
  remains busy and sends exactly one request; open filter focus remains valid,
  and reopening includes the new options.
* Scroll the actual results using directional TV keys: first and last focused
  rows remain visible; the filter bar stays fixed.
* A synthetic history points to season 2, episode 7, file 6: correct file is
  selected, cancel does not start playback, exact index and resume timestamp
  cross the native player boundary.
* Synthetic update response does not interrupt playback; each new version is
  shown only once (a controlled clock advances the hourly check); successful latest-version response removes badge on
  withdrawal and a later version can prompt.
* In-flight progress saves fail; CDP identifies the disposable browser, whose renderer is forcibly terminated without
  graceful pagehide and a new page in the same browser profile replays the
  persisted progress with the same writer and nondecreasing sequence. This
  tests renderer restart/recovery, not Android process kill or filesystem
  power-loss durability.
* Slow transfer poll requests within one app instance never overlap.

These tests complement the existing Java, Go, Node, and Python tests. Real
Android WebView versions, hardware audio/video, actual network conditions,
firmware upgrade/installation, and device 117 acceptance are not simulated.

The desktop case injects only a synthetic Wails capability before the shared UI
starts. It checks CSS-pixel stage bounds, poster column counts against actual
rows, 14px text at every viewport, 1x/2x device pixel ratio, keeping the exact
focused card and input through resize, nested actor browsing, both sidebar
modes, detail/source dialogs, TV episode cards, settings, and mouse wheel/hover.
The TV run also asserts the existing 1280×720 logical canvas, 18px poster
titles and six-column icon-only rail have not changed. Native Wails WKWebView
and WebView2 rendering/codec behavior still require platform acceptance.

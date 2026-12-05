# Online source loading copy and Media3 volume keys

Date: 2026-12-05. Source dialog observed on 117 with Hexa / alpha selected;
the device was not playing when inspected.

## Source dialog

Removed the provider-specific `正在获取…播放内容` status from beneath the
source buttons while loading. The single central loading ring and its
`正在查找播放内容…` caption remain. The separate choices and error status
messages remain. A focused renderer test verifies all three states.

## Media3 volume

The current source picker showed TMDB movie 315635, Hexa / alpha. A read-only
request to the same Hexa SDK endpoint returned an HLS media playlist; probing
its first segment reported H.264 video and AAC-LC, 44.1 kHz stereo audio. It is
not an AC-3/E-AC-3 stream requiring compressed HDMI passthrough. The device
reports HDMI CEC volume control disabled and a single system volume stream.

The WebView already sends local gain changes to Media3 `player.setVolume()`.
However, Android volume-up/down key events were never sent through that player
bridge; they were left to Android/HDMI system volume handling. The native shell
now captures those keys only while a Media3 session is active. The shared
player changes Media3 gain by 10 percentage points per press and shows the new
percentage. MPV/TorrServer and HTML playback keep their existing key behavior.
The audio slider and mute setting remain unchanged.

This addresses the missing per-player volume-key route and provides direct
software attenuation for the reported online source. The actual 117 playback
was not running during inspection, so volume response still needs a live
playback test after a new APK is installed. No remote keys were sent.

## Verification

- `scripts/validate.sh`: Go tests, **257** frontend tests, JavaScript syntax,
  three Python tests and whitespace checks passed.
- The Hexa source inspection read the SDK JSON and HLS manifests only; it did
  not fetch video segments through the app or start playback. `ffprobe` read
  the first media segment to identify codec, sample rate and channel count.
- Device screenshot and UI state are in sibling
  `flick-tv-validation/20261205-preview39-117/`.

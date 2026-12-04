# Single-column settings and immediate persistence · 2026-12-04

The settings page now contains Subtitle download language and Subtitle size.
Each is one full-width 80px row, with a label on the left and the current
value, save state and chevron on the right. The entire row is one focus
target. Playback controls and the final Save button were removed. Existing
seek/resume/auto-next/autohide values continue to be used; new installations
keep their current defaults. Merely visiting settings does not rewrite them.

Confirming a different choice changes the shared preference immediately and
queues its persisted snapshot. The dialog closes onto the same row; callbacks
update only save feedback, without rebuilding the page or moving focus.
Cancel and confirming the current choice do not create writes. Custom subtitle
sizes set in the player, such as 31, are displayed and selected correctly
rather than silently replaced with the Small preset.

The page and the player's existing persistPreferences callback now share
`FlickPreferences.Store`. It allows one settings request at a time and follows
it with the newest complete snapshot if the user changes another preference
while saving. A late success never replaces the live preference object. Each
row shows Saving, Saved or Not saved. Failure keeps the current effective
values, exposes an explicit Retry action and does not retry forever. Retry
returns focus to the last edited row before hiding its own error panel.
Missing or mismatched confirmation replies remain failures, since persistence
cannot be confirmed from them. A newer edit can proceed after an older failed
write.

The settings route explicitly supports vertical row movement, Left back to
the sidebar, bounded Right/Down and Up from the first row back to navigation.
Sidebar Right restores the last row. The choice dialog retains its existing
two-column navigation and restores its invoker on confirmation/cancel.

## Validation

- `scripts/validate.sh`: Go tests, JS syntax, 177 frontend tests, three Python
  tests and whitespace checks passed. Five preference-store tests cover
  preserved hidden values, serialized page/player writes, rapid edits,
  reverting an in-flight change, failure/retry and invalid confirmations.
- TV project contract passed.
- Shared Go fixture at localhost:64013: 29 acceptance checks passed at each
  of 1280×720 desktop, 960×540 mobile/touch with an Android TV user agent,
  and 1920×1080 desktop. Screenshots were visually inspected.
- Checks include equal full-width rows, no horizontal overflow, sidebar/row
  movement, dialog preselection, cancel/no-change writes, custom size,
  immediate feedback, late success after leaving the page, retained DOM/focus,
  simulated failed writes and explicit retry, and rapid language/size changes.
  Maximum concurrent preference writes measured one.
- Real fixture GET /api/settings confirmed persisted values, hidden playback
  choices and subtitle delay/order. Reload restored the selected language/size
  with no pending indicator. Fixture defaults were restored after acceptance.

This change has browser/source evidence. No APK build, version tag or new
installation on 117 was performed. The player control-bar appearance is
unchanged.

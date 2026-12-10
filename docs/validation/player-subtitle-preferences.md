# Player subtitle preferences — 2026-12-10

The player control bar has one Subtitle Settings entry in place of its previous
translation-only entry. It groups preferred subtitle language, size, translation
mode (off/bilingual/translated), translation target, bilingual order and the
existing delay adjustment. Track selection and subtitle downloads retain their
separate playback actions. The app Settings page no longer repeats language or
size controls; its remaining settings and focus targets are preserved.

Each confirmed choice saves through the existing serialized preference writer.
Size changes update the preview and captions immediately and save only when the
value changes. Opening the size menu does not itself write preferences.
Translation mode and target now have validated persisted fields; a new playback
session initializes from them rather than the previous player's instance state.
Existing language, size, delay and order preferences retain their stored values.
Legacy clients omitting the new fields do not reset them; new installations and
old records default to translation off and Simplified Chinese as the target.

The language is a preference, not a remembered track ID. Automatic native/cache
track selection uses the chosen language, with the prior Chinese/English order
as fallback. Explicit manual track choices and manual subtitle-off remain
protected from later metadata updates. Choosing a language from Subtitle
Settings returns there without searching/downloading; the download flow still
searches when its language is confirmed and shares the remembered preference.

Back from a preference submenu restores its owning setting row; closing the
main panel returns to its toolbar icon. Android hosts retain remote Back and
omit the desktop close/back button. Save errors stay visible and retryable
inside the player. A focused Retry remains visible during the request and
returns to a valid control after success.

Validation:

- Go race tests, vet, and `scripts/validate.sh` passed. The final UI suite passed
  390 tests, including persisted choices, language selection, submenu returns,
  priority application and save-failure recovery. Four Python checks passed.
- Go tests verified on-disk restart, a legacy settings write, explicit off,
  invalid values, and preservation of old subtitle choices.
- Chrome fixture checks at 960×540, 1280×720 and 1920×1080 included mobile/touch
  viewports and a simulated Android host. Panels retained their existing focus
  styles, scroll-to-focus behavior, and had no horizontal document overflow.
- Shared remote input changed language, size, translation mode/target and order.
  GET `/api/settings` confirmed all changes. Reloading the page and opening a
  different fixture video restored the same preferences.
- The real Settings DOM had neither old subtitle control. Remaining Settings
  navigation entered at `setting-sidebar`.
- Simulated network disconnection during a size adjustment kept the changed
  preview, displayed an unsaved status and exposed Retry. Restoring the network
  and retrying confirmed the value, hid Retry, and restored focus to the slider.
  The expected offline request error was the only console error in this check.

These are source, persistence and browser-fixture checks. No APK was built
locally, no build was published, and this change has not been installed on 117.

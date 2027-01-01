# Flick localization

- Android, macOS and Windows share the same ES5 WebView language files in
  `ui/locales/`. The UI stores `uiLanguage` in the existing Go preferences:
  `system`, `zh-CN`, `zh-TW`, or `en-US`. Native Android caches the
  confirmed preference for its initial splash/exit UI; the desktop uses the
  WebView language and local cache. Unsupported system languages use English.
- Locale selection is applied after the preference write succeeds. A page
  reload clears old in-memory browsing frames and returns to language settings.
  Watching progress, source preferences, subtitle translation language,
  torrent history, filters and playback identity stay persisted as before.
- Use `flickText("existing source label")` for static UI copy. The three
  packages contain the same source keys. Add new labels to all three; never
  translate a media title, user input, code, API field, focus ID or subtitle
  content with this helper. Static HTML fragments have corresponding
  localized markup entries; preserve attributes and focus IDs when editing.
- Catalog UI requests send `X-Flick-Language`; Go accepts only supported
  language tags and includes the language in the TMDB cache key. Explicit
  source-resolution English lookups and the canonical Chinese default remain
  independent. Original titles, IDs and regions are not changed.
- Phone input stays on its token-scoped LAN endpoint and selects the language
  from the phone's Accept-Language header. It reads the same shipped dictionary
  without exposing general core endpoints or assets.
- TMDB translations are supplied by TMDB. If a translation is not available,
  the original title can remain; existing locally stored historical titles
  are kept until the corresponding metadata is refreshed.
- Test: `node --test ui/*.test.cjs`; for TV/desktop language switching:
  `python3 scripts/browser-e2e.py --locale-smoke --size 960x540`
  and `--desktop --size 1280x720`. The Go locale test uses a local fake TMDB
  endpoint and checks cache isolation. Native packaging must run in CI.

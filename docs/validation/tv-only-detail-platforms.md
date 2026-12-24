# TV-only detail platforms — 2026-12-25

Movie details no longer render a streaming-platform section or request movie
watch-provider metadata. The cast, collection and recommendations follow the
hero directly, using the existing spacing and focus graph. The previous
movie-only square-button styles, request state and retry UI have been removed.
No movie-home platform filter has been added.

TV details retain their `networks` section, original logo layout, loading ring,
image-error name fallback, platform browsing and nested Back restoration.
Their platform data continues to come from the title detail response without
an additional metadata request. The existing backend movie provider endpoint
is unchanged; this change removes its detail-page consumer.

Validation:

- JavaScript syntax and all 420 UI tests pass. Coverage checks that movie
  markup has no platform section, movie platform loading makes no request,
  and TV rendering and platform navigation still work.
- Movie Down from either playback action enters cast; Up returns to the last
  action. Existing missing-cast, collection and recommendation routes pass.
- Browser preview at 1280×720 confirms cast is the first lower section with
  zero top margin and no empty platform placeholder.
- At 960×540 Android-like mobile emulation, movie action/cast navigation works
  with no document overflow. At 1920×1080, TV episode → platform → cast and
  cast → remembered platform routes work, and the network image loads and
  clears its loading ring.

No APK was built locally or installed for this change. 117 remains on debug
211 until the next requested GitHub build and device installation.

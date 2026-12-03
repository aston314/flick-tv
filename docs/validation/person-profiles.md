# Actor profiles and filmographies

Browser/Go validation on 2026-12-03 (Asia/Shanghai).

Cast portraits with a TMDB person ID are now buttons. They open a full-screen
profile with portrait, name, birthday/place of birth, expandable biography and
separate Movie / TV tabs with counts. Credits reuse the catalog's poster layout,
show the credited role and open the existing title/episode/resource flow.
Cast records without an ID remain readable instead of offering a broken action.

## API and state

- `GET /api/catalog/person/{id}` requests TMDB `/person/{id}` with
  `language=zh&append_to_response=combined_credits` in the existing Go adapter.
  Credentials remain in Go. The response normalizes profile images and returns
  biography and unique movie/TV counts. Missing biography has an explicit state.
- `GET /api/catalog/person/{id}/credits?kind=movie|tv&page=N` pages that same
  cached combined-credits response into 24 unique works per page. TMDB's combined
  credits itself is unpaged; the UI does not mount the entire filmography.
  Cast works are sorted by TMDB popularity then date. Movie and TV identities are
  distinct even when their numeric IDs match. Adult/invalid records are excluded.
- Profile and credit errors have retry paths. Page/category changes cancel old
  requests and reject stale callbacks; automatic paging pauses after a failure.
- Detached page frames retain the actual originating DOM, scroll offsets,
  selected season/category and focus. At most ten nested frames are retained.
  Work details opened from a profile label their back action “返回演员”. Back
  restores the profile before restoring the original cast entry/title/list.

## Observed browser evidence

- Opened Interstellar and clicked Matthew McConaughey. Live TMDB returned a
  Chinese biography, 92 unique movie and 53 unique TV credits in this snapshot.
  Those counts can change; they describe the observed upstream response.
- Toggled biography expansion, selected TV, opened a TV work and returned.
  The selected category, exact card DOM/focus and scroll offset were restored.
  A second Back restored the exact original cast button and its scroll position.
- Moved Down through the movie grid: 24 → 48 → 72 works, with no duplicate IDs,
  visible focus and no focus reset. Opening a work and returning retained all
  72 already-loaded cards. The work back label correctly read “返回演员”.
- A real invalid person ID produced the profile error and a focusable Retry;
  Back returned to the original actor button. A simulated credits failure
  retained the selected tab, offered Retry and then recovered using real data.
  During Retry, focus stayed on the selected tab and moved to results only if
  the user had not moved elsewhere.
- Explicit fixture data exercised an empty TV category; it displayed an empty
  message and retained category focus without an unnecessary credits request.
- At 960×540 with mobile/touch emulation, 1280×720, 1920×1080, 1024×768 and
  1600×700, stage bounds filled the viewport and the profile had no horizontal
  overflow. Poster focus was scrolled into view; hidden navigation stayed hidden.

## Checks and limits

`scripts/validate.sh` passed: 142 frontend tests, Go and Python checks.
`go test -race ./...`, `go vet ./...`, and the TV project contract passed.
Regression cases cover page deduplication, credential boundaries, invalid inputs,
movie/TV identity, stale responses, retry focus, loading more, empty categories,
multi-level return state and back labels.

This change has not been installed on 117 and no APK was built locally.
Native remote/legacy WebView verification remains for the next GitHub-built APK.
TMDB may omit or leave untranslated some biographies, names, roles or photos;
the UI shows the returned metadata and explicit missing-data placeholders.

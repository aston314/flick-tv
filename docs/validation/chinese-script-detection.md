# Offline Chinese script detection

Validated on 2026-12-03. Implementation replaces the short hand-written
simplified/traditional lists with offline OpenCC-derived hints.

## Source and generation

- OpenCC revision: `73c59b131d602223e91a02d6d094f787488160a9`.
- Original dictionaries, license, SHA-256 checksums and generation instructions
  are checked in under `scripts/opencc/`.
- Generation removes ambiguous alternative/self-mappings and conflicts, and
  requires reverse-dictionary support.
- Output: 3,797 simplified + 3,108 traditional rune hints, 27,620 raw array bytes.
  No Android APK size claim is made.
- Reproducibility, source integrity and the bundled license are checked by
  `tests/chinese_script_tables_test.py` without network access.

## Behavior covered

- Common simplified characters also encodable by Big5, including 国/发/体/汉,
  remain useful simplified hints.
- Shared/ambiguous characters, cross-direction self-mappings, conflicting
  variants, and Cantonese vocabulary alone do not establish a script.
- At least three distinct hints across two cue lines and an 85% majority
  are required to distinguish scripts; repetitions do not inflate evidence.
- Weak/mixed evidence stays generic `zh`; entirely shared Han text stays
  unlabelled to avoid classifying Japanese Kanji as Chinese.
- ASS/HTML/URL noise is removed. One kana line does not establish Japanese.
- Unresolved/generic Chinese probes keep rolling over eight bounded lines;
  later dialogue can refine the result.
- Generic persisted Chinese can refine after reopening, preserves track
  identity, increments revision, and is not overwritten by a stale hint.
- Existing language cache documents from detector version 1 are ignored.
- All-36-track/cache-only extraction and authoritative container metadata
  precedence remain covered by the existing Go tests.

## Results

- `scripts/validate.sh`: passed; Go tests, JS syntax, 125 frontend tests,
  three Python tests, formatting and whitespace checks.
- `go test -race ./...`: passed.
- `go vet ./...`: passed.
- `python3 scripts/generate_chinese_script_tables.py --check`: passed.

This validation does not build an APK or change playback on 117. It does not
establish an accuracy percentage across real-world subtitle corpora.

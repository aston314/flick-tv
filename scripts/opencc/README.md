# Offline OpenCC source data

`manifest.json` pins the upstream revision and SHA-256 of the unmodified
`STCharacters.txt`, `TSCharacters.txt`, and Apache-2.0 `LICENSE` from
<https://github.com/BYVoid/OpenCC>. The dictionary headers retain their original
attribution. Flick derives character hints from these files; it does not ship or
run the OpenCC conversion engine.

Regenerate from the checked-in sources without network access:

```sh
python3 scripts/generate_chinese_script_tables.py
python3 scripts/generate_chinese_script_tables.py --check
```

The generator starts with `keys(ST) - outputs(ST)` and
`keys(TS) - outputs(TS)`, removes conflicts and self-mappings from either
direction, then requires the opposite dictionary to produce each candidate.
Every alternative output participates, not just the first conversion.
This deliberately excludes ambiguous forms such as 后/干/乾/台/里/云/余,
cross-direction self-mappings such as 么/麽, and conflicting variants such as
緼/藴/輼/醖. Cantonese vocabulary is not itself a simplified/traditional hint.

These are conservative conversion-derived hints, not exhaustive definitions of
either Chinese script. Detection still requires multiple distinct characters,
independent subtitle lines, and a predominantly Han sample without kana.

For an upstream update, replace all source files from one reviewed commit,
update the revision/checksums, regenerate, and run the generator, probe and
passive-extractor regression tests. Do not download dictionaries at runtime.

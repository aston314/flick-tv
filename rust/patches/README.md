# Upstream Rust patches

`flick/` is the shared Flick Rust library at upstream commit
`5260f9b8ca55c479dc425245a233ada41f951166` (MIT). It is kept as a small,
reviewable local patch base while the bounded playback-cache feature is
upstreamable. Refresh by replacing it with the selected upstream revision,
then reapplying the product patch and rerunning the pinned transfer tests.

`librqbit/` is crates.io `librqbit 9.0.1` (Apache-2.0), the exact version
pinned by that Flick revision. Its local patch adds streaming-only piece
scheduling and safe cache eviction hooks. Keep the patch limited to those
hooks and rebase it when Flick updates the librqbit version.

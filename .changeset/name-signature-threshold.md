---
"@aburi/types": minor
"@aburi/config": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/cli": minor
---

`diff.nameSignatureThreshold` in `aburi.json` sets the score a renamed or moved Symbol must reach for `aburi diff` to pair it by name and signature, in place of the automatic threshold that follows the member name's length (1 for one token, 0.95 for two, 0.85 for more): `{ "diff": { "nameSignatureThreshold": 0.75 } }`. It takes a number from 0 to 1 in hundredths, and `null`, the default, keeps the automatic threshold; a value with more decimal places is a config error naming `/diff/nameSignatureThreshold`. Only that stage moves: a one-word name and a Symbol with no signature are still not paired by name, and logic-fingerprint pairing keeps its own bar. At 0.5 or below the stage compares every pair of Symbols of a kind, since two names sharing no word can then pair. A diff paired under a configured threshold records it in `diff.json` as `matching.nameSignatureThreshold`, and `diff.md` says so under the Summary. `buildDiff` takes it as `nameSignatureThreshold` and refuses a value it would have to round with `invalid-name-signature-threshold`, and `thresholdInHundredths` in `@aburi/types` is the check both use. `aburi diff --base/--head` now reads the config even when `--output-dir` is given, so a config that cannot be loaded is exit 2 there too.

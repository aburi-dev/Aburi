---
"@aburi/cli": patch
---

An empty `--ignore` is refused on `aburi scan` and `aburi watch` (exit 2), as an empty pattern in `ignore` of the config is. It was taken and left nothing out, so `--ignore="$PATTERN"` with the variable unset scanned the files it was meant to exclude.

`--base`, `--head` and `--ir` given a JSON file with no `$schema` say so and ask whether it is an Aburi IR, in place of `unexpected $schema "undefined"`.

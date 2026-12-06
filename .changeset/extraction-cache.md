---
"@aburi/core": minor
"@aburi/cli": minor
"@aburi/github-action": patch
---

`aburi scan`, and the scans `aburi diff` and `aburi explain` run, keep what extracting each file gave in `cache/extraction/` under the command's output directory, and a later scan takes a file from there instead of parsing and classifying it again, as long as the file, the code that extracts it, the config, and everything its extraction learned from outside the file (the barrels it read through, where the import resolver led its specifiers, the files a relative specifier found) are as they were. The two scans of `aburi diff` share the cache under the command's own output directory, so the base, checked out fresh, takes what the head kept for the files the two share. What a run writes, prints and exits with is unchanged, at any `--concurrency`; `--log-level debug` adds `scan: <n> of <m> files came from the extraction cache at <directory>`. `--no-cache` on `scan`, `diff` and `explain` neither reads nor writes it. A cache that cannot be written is said once, `The extraction cache at <directory> could not be written (<code>), so a later scan extracts these files again.`, and the run goes on; entries no scan has used for seven days are removed. On Aburi's own repository a scan that takes every file runs in 4.5 s, against 11.2 s on one thread and 6.9 s on three workers without it. The GitHub Action's README shows how to keep the cache between runs with `actions/cache`.

The core's `scan()` takes `cache: { directory, identity }` to keep the cache, and exports `pruneExtractionCache`.

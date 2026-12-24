---
"@aburi/types": minor
"@aburi/plugin-registry": minor
"@aburi/core": minor
"@aburi/cli": patch
---

A framework plugin whose classification gives `derivedBy` entries, none of them under its own `derivedByPrefixes`, is refused as one emitting an undeclared `extKind` is: `aburi scan` ends with `vocab-undeclared` (exit 3) naming the plugin, the entries and the file, and with strict off (`--discover`) it keeps them and records them in `aburi-vocab-discovered.json` as a `derivedBy` item. The plugin guide has always asked for one such entry, but nothing checked it, so a Symbol could name another plugin, even one not loaded, as the one that classified it. A classification with no entry at all still passes.

`VocabRegistry` gains `assertDerivedByDeclared(entries, byPlugin)`. A host that hands `scan` a registry without it is refused with `scan-registry-outdated`: update `@aburi/plugin-registry` together with `@aburi/core`.

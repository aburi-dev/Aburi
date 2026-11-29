---
"@aburi/core": patch
---

A Component's `publicApi` is written sorted by code unit, each entry once, whichever source gave it, so reordering the list in `aburi.json` or naming an entry twice no longer shows up as a Component change. The integrity check now holds `publicApi[]` to that order, each entry once, so an IR an earlier release wrote from a config whose list was out of order or repeated an entry is refused on read: `aburi diff --base <ir> --head <ir>` and `aburi explain --ir <ir>` exit 2 with `IR file "<path>" failed integrity check`. `aburi diff <base>..<head>` scans both sides afresh and is unaffected. Scan again to replace such an IR.

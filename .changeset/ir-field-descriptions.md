---
"@aburi/types": patch
---

The schema's descriptions say what four fields hold: `startColumn` and `endColumn` count UTF-16 code units, with the end one past the last character; `components[].languages` holds the ids of file extensions, not those of language plugins, or what the config declares for the component; `stats.effectPropagation.sccCount` counts dropped Symbols too.

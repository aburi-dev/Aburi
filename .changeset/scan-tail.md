---
"@aburi/core": patch
"@aburi/markdown-projection": minor
"@aburi/cli": patch
---

The part of a scan that follows extraction is faster, and every byte it writes is unchanged. On a 5,000-file workspace with 113 Components it takes about 2 s less. `componentPageInputs(ir)` gathers every Component's page input in one pass over the IR, and `aburi scan` renders its pages from it, where filtering the IR's Symbols and dependencies once per Component grew with the number of Components. `serializeCanonical` and `toNfc` leave alone a key or string with no code unit past U+007F, which NFC leaves unchanged. `serializeCanonical` also writes each member's quoted key, line break and indent from a cache. `checkIRIntegrity` spells a record's path only for a violation that names it.

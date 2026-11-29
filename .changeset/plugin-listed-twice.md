---
"@aburi/cli": patch
---

A plugin listed under two spellings, such as `lang-typescript` and `@aburi/lang-typescript`, is routed and run once: `generator.plugins` names it once, and a call it declines is declined once. Two entries that load different modules under one manifest, such as a patched copy listed by path beside the installed package, now exit 3 naming both entries, rather than running the first and dropping the other's code without a word.

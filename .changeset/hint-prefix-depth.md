---
"@aburi/config": patch
---

One `frameworkHints` entry may use extKinds and `derivedBy` values of different depths. `framework:acme:controller` beside `framework:acme:job:cron` was refused at startup for overlapping prefixes the config never wrote; the entry now owns the outermost prefix alone, which covers both.

---
"@aburi/core": patch
---

Resolve names through a barrel of `export *` lines in time and memory that follow what its modules declare. Every name imported through the barrel was asked of each module it re-exports, and each answer kept, so a scan slowed and grew with the product of the two: 6,000 names through 600 star exports took 11 s and 916 MB where importing from the modules directly took 4 s and 321 MB, and a barrel of a few thousand modules ended the scan with `Map maximum size exceeded`. Both now cost the same. Barrels that re-export each other, whose answers were not kept at all, gain as much. No answer changes.

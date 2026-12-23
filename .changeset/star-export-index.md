---
"@aburi/core": patch
---

Resolve names through a barrel of `export *` lines in time and memory that follow what its modules declare. Every name imported through the barrel was asked of each module it re-exports, and each answer kept, so a scan slowed and grew with the product of the two: 6,000 names through 600 star exports took 11 s and 916 MB where importing from the modules directly took 4 s and 321 MB, and a barrel of a few thousand modules ended the scan with `Map maximum size exceeded`. Importing through the barrel now costs what importing directly does, 3.6 s and 326 MB for those 6,000 names. Barrels that re-export each other, whose answers were not kept at all, gain as much.

Answers change only where barrels re-export each other. A name that one path reaches through a guess at a package's built output and another reaches without one is now always `high`, where the order of the lines could make it `medium`. And a name two barrels re-export from each other by name now resolves alike whichever call is read first.

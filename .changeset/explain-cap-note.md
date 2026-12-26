---
"@aburi/cli": patch
---

`aburi explain --max-bytes` says `and it alone is over N bytes` only of a first page that exceeds the cap by itself. A page that fits where the line above it does not now reads `and with this note it is over N bytes`, and an answer within the cap is never said to be over it.

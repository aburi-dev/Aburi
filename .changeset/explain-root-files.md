---
"@aburi/cli": minor
---

`aburi explain root.ts` answers for a file at the workspace root, or beside the directory it is run from, without a `./` in front. An argument was read as a path only where it held a `/`, so the file's name was matched against Symbols and the answer was `No matches`. An argument naming a file the IR has Symbols of is that file now, and so is one the working tree no longer holds. A file the scan skipped is answered that way too: `aburi explain lost.ts` exits 3 and gives the reason, where it said `No matches` and exited 1. A file the IR says nothing about is still matched as a name unless the argument holds a `/`.

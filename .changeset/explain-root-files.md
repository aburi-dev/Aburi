---
"@aburi/cli": patch
---

`aburi explain root.ts` answers for a file at the workspace root, or beside the directory it is run from, without a `./` in front. An argument was read as a path only where it held a `/`, so the file's name was matched against Symbols and the answer was `No matches`. An argument naming a file the IR has Symbols of is that file now, and so is one the working tree no longer holds. A file with no Symbols that has no `/` in its name is still matched as a name.

---
"@aburi/core": minor
"@aburi/cli": patch
---

`aburi scan` writes the IR, and `aburi diff` writes `diff.json`, a chunk at a time as the serializer makes them, instead of building the whole text and its encoded buffer first; the bytes are the same. `aburi diff <base>..<head>` also writes the two IRs it compares unindented, since only it reads them back. On a generated workspace of 100,000 Symbols this took the scan's peak RSS from 2.14 GiB to 1.75 GiB and the diff's from 3.91 GiB to 2.47 GiB. A value the serializer refuses still fails the command as before, and leaves no part of the file behind. `@aburi/core` exports the chunked writer as `writeCanonical(value, write, options)`.

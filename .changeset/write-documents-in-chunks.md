---
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/cli": patch
---

`aburi scan` writes the IR, and `aburi diff` writes `diff.json`, a chunk at a time as the serializer makes them, instead of building the whole text and its encoded buffer first; the bytes are the same. The chunks go to a file beside the output that takes its place once the last one is written, so a value the serializer refuses, or a write that fails part way, fails the command and leaves the earlier run's file as it was. `aburi diff <base>..<head>` also writes the two IRs it compares unindented, since only it reads them back. On a generated workspace of 100,000 Symbols, the scan's peak RSS went from 2.14 GiB to 1.75 GiB and the diff's from 3.91 GiB to 2.47 GiB. `@aburi/core` exports the chunked writer as `writeCanonical(value, write, options)`, and `@aburi/diff`'s `writeCanonicalDiff(diff, write, options)` hands a diff's text to `write` the same way.

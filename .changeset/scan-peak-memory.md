---
"@aburi/core": patch
"@aburi/cli": patch
---

A scan and a diff use less memory at their peak. `serializeCanonical` writes the document front to back instead of returning each value's text to its parent, which copied it once per level above it, and spells the path to a value only for the error that names it. The bytes it writes are unchanged, except that an array with a hole, which came out as invalid JSON, is now refused as `undefined` inside an array is. Parser workers and the thread `aburi diff` scans its base on run with a 32 MiB young generation, where V8 otherwise sizes it from the machine's memory (192 MiB under Node 24 on 16 GiB and on 64 GiB), and the process keeps a worker's heap pages after the worker ends.

---
"@aburi/core": patch
"@aburi/cli": patch
---

A scan and a diff peak lower. `serializeCanonical` writes the document front to back instead of returning each value's text to its parent, which copied it once per level above it, and spells the path to a value only for the error that names it; the bytes it writes are unchanged. Parser workers and the thread `aburi diff` scans its base on run with a 32 MiB young generation, where V8 took up to 128 MiB from the machine's memory and kept those pages in the process after the worker ended.

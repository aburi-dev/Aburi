---
"@aburi/lang-typescript": patch
---

A class of `static readonly` constants that holds a signed number (`static readonly MIN = -1`) is dropped as `pure constants`, as one of unsigned numbers is, and no longer as `pure DTO`. `-1`, `+1.5` and `-10n` are literals there; `-limit` is not.

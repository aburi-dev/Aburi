---
"@aburi/cli": patch
---

`aburi serve` answers messages out of turn as the Language Server Protocol asks. A request before `initialize`, which was never answered, is refused with `ServerNotInitialized`, and an `initialized` or a change before it starts no scan; a second `initialize`, and any request after `shutdown`, which were answered as usual, are refused with `InvalidRequest`.

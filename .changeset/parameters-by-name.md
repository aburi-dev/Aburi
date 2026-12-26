---
"@aburi/diff": minor
"@aburi/markdown-projection": minor
---

A parameter added in front of the others is the one parameter a diff reports. Parameters were paired by position and name, so the ones after it were each reported as removed and added again. They now pair by name, in order, and the report says which parameter an added or removed one stands before, since that shift is what breaks a caller that passes arguments by position: `+ param tenantId: string  # before customerId`.

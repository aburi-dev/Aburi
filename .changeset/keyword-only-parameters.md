---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-python": minor
"@aburi/markdown-projection": minor
---

A Python parameter no argument is passed to by position, one after a bare `*` or after `*args`, and `**kwargs`, carries `keywordOnly: true` in `signature.inputs[]`. The report does not say that a parameter was put in front of one, since no caller's arguments shift. No fingerprint reads the field.

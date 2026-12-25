---
"@aburi/diff": patch
---

`buildDiff` refuses a `delta.lineFuzz` out of range whatever the two IRs hold. It was read only once a pair had changed, so a wrong value passed on inputs that did not differ.

A dropped type whose members and confidence both changed no longer reports the confidence, which alone is no change for a dropped Symbol. It tripped `--fail-on confidence-changed`.

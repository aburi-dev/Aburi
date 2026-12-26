---
"@aburi/core": patch
---

With LSP enrichment on, `this.save()` in a class whose name has a letter outside ASCII, such as `Größe`, resolves to that class's own `save`. The owner class of a hover was matched as ASCII, and the pass then took the first `class X` anywhere in the hover, so a JSDoc that mentions another class (`Unlike class Other, …`) sent the call, and the effects behind it, into `Other`. The owner is read from the hover's signature alone now, in any identifier the language allows, and never from the documentation below it.

Against a stored IR scanned with `lsp.enabled`, these calls change once: to the class's own member, from no hint to one, or from another class's member to no hint, where the signature names no class and only the documentation did.

---
"@aburi/core": patch
---

A Symbol's `name` and every token of its `derivedBy`, the name an `export-clause:` token gives included, are now NFC-normalized when a plugin hands them over, as call targets and signatures already were. Its id was already minted in NFC from whatever form the name came in. A name saved in decomposed Unicode, an `e` followed by a combining accent, used to give a Symbol whose id and name spelled it differently, and a call to it from a file that spelled it composed never resolved.

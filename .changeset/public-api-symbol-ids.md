---
"@aburi/cli": patch
---

A `components[].publicApi` entry that holds `#` and is no Symbol id, such as `apps/billing/src/index.ts#Invoice` written without its `ts:`, is a config error (exit 2) naming the component and the entry. It was copied into the IR, where it matches nothing.

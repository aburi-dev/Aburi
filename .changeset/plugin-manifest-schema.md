---
"@aburi/plugin-registry": minor
"@aburi/types": patch
"@aburi/cli": patch
---

A plugin's manifest is now held to `aburi.plugin.v1.json` when it registers, as the docs said it was. Only a few of the schema's rules were checked at load, so `extKindPrefixes: ["framework"]` took the namespace of every framework plugin, a name or version off its pattern was written into an IR that failed its own schema, and `capabilities.wasmHeapPerWorkerMB: "big"` ended the scan with Node's exit 13 and no message. Each is now refused as `manifest-invalid` with the path at fault, or for a whole root such as `framework` with the form to write, and `aburi scan` exits 3 naming the config entry. A plugin that loaded while its manifest lacked `$schema` or `engines`, wrote one prefix twice or carried a key the schema does not know must be corrected.

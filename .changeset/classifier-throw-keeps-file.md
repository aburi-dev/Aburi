---
"@aburi/core": minor
"@aburi/cli": minor
"@aburi/types": minor
"@aburi/plugin-registry": patch
---

An effects plugin whose `classify` throws no longer withdraws the file it was classifying. The throw reads as that plugin's `null`: the next plugin is still asked, a call none claims stays in `calls[]`, and the file keeps its Symbols, so the IR is the one a `null` would have given. The scan warns once per plugin, at its first throw in file order, `Plugin <name> threw classifying <target> at <file>:<line>: <error>. The call is left unclassified, as if the plugin had returned null.`, adds `Plugin <name> threw classifying <n> calls over this run.` for a plugin that threw more than once, and counts them among its incidents, `<n> call(s) were left unclassified because an effect plugin threw classifying them.`, one line per plugin naming its first. The exit code is unchanged. A guard's `PluginInputError` still withdraws the file, and a fault in the plugin set (`scan-plugin-misconfigured`, `vocab-undeclared`) still ends the run.

`ScanResult.classifyFailures` lists every such call. `@aburi/types` exports `PLUGIN_INPUT_ERROR_CODES` and `PluginInputErrorCode`, which `@aburi/plugin-registry` now re-exports from there.

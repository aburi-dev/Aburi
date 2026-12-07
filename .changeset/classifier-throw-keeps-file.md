---
"@aburi/core": minor
"@aburi/cli": minor
"@aburi/types": minor
"@aburi/plugin-registry": patch
---

An effects plugin whose `classify` throws, or answers something that is no object (`undefined` from a missing `return null`, a number, a string, a list), no longer withdraws the file it was classifying. Either reads as that plugin's `null`: the next plugin is still asked, a call none claims stays in `calls[]`, and the file keeps its Symbols. The scan warns once per plugin, at its first in file order, `Plugin <name> threw classifying <target> at <file>:<line>: <error>. Read as the plugin's null; the next plugin is asked.` (for an answer, `Plugin <name> classifying <target> at <file>:<line>: classify() answered <what>, not an EffectClassification, an EffectDecline or null. …`), adds `Plugin <name> threw, or answered no object, classifying <n> calls over this run.` for a plugin that did so more than once, and counts them among its incidents, `<n> effect-plugin throw(s) or non-object answer(s) were read as the plugin's null, and the next plugin was asked.`, one line per plugin naming its first. The exit code is unchanged, and the output is the same at any `--concurrency`. A file withdrawn for another fault keeps its own.

The IR records each one in the new `stats.effectClassifyFailures[]` (plugin, Symbol, target, line; `@aburi/types` exports `EffectClassifyFailure`), and `aburi diff --base <ir> --head <ir>` names them per side on stderr, saying an effect can be missing from the diff, without moving the exit code. `ScanResult.classifyFailures` lists every one with its file, whether the plugin threw or answered, and what.

A guard's `PluginInputError` still withdraws the file, and a fault in the plugin set (`scan-plugin-misconfigured`, `vocab-undeclared`, `invalid-language-id`, `plugin-init-failed`) still ends the run, as does an answer object carrying both `effectId` and `declined` or a decline with no reason. A thrown `Error` whose `code` or `message` throws when read is described rather than ending the run. `@aburi/types` exports `PLUGIN_INPUT_ERROR_CODES` and `PluginInputErrorCode`, which `@aburi/plugin-registry` now re-exports from there.

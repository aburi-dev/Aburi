---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/plugin-registry": minor
"@aburi/cli": minor
---

A framework plugin is asked about a file only when the frameworks recorded for the file allow it.
The record is that of the file's nearest `package.json` where it lies below the root of the file's
Component (or no Component holds the file), else the Component's `frameworks`. A non-empty record
skips a plugin that provides only frameworks component detection records, none of them recorded
or implied (`nextjs` implies `react`), unless the record names the plugin itself. A monorepo's API
package is no longer classified by `framework-react` because its front end depends on React, and
in a repository with no workspaces, a nested `client/package.json` depending on React keeps
`framework-react` for its files though the root depends on Express alone. An empty record, a
`frameworkHints` entry, a plugin providing no framework and one providing a framework detection
never records are unaffected.

A config that writes `frameworks` by hand can lose classifications: a value detection never
records and no plugin provides (`reactjs`, or the package name `next`) leaves the plugin it was
meant to name out. `aburi scan` now says so on stderr, naming the value and the plugins the list
leaves out.

`FrameworkClassifyContext` gains `component` (`FileComponent`: the Component's id, the root of it
the file lies under, normalised, and its `frameworks`), or `null` for a file no Component holds,
and `nearestPackage` (`FilePackage`: the nearest `package.json`'s directory and the frameworks its
dependencies name), or `null`. `VocabRegistry` gains `isHint`. `@aburi/core` exports
`recordedFrameworks`, `isRuledOut` and `DETECTED_FRAMEWORKS`.

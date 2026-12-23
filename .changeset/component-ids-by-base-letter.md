---
"@aburi/core": minor
---

A project in a directory whose name holds no ASCII letter or digit, such as `日本語プロジェクト`, can be scanned with no `name` in its manifest: its one Component is `root`, named after the directory, where `aburi init` and `aburi scan` used to exit 2. A package below the root with such a name is still refused.

Component ids keep the base letter of an accented one: a directory `café-app` is `cafe-app`, which was `caf-app`, and `Ünïcode` is `unicode`. A Component whose package or directory name holds such a letter changes its id once, so a diff against a stored IR reports it as removed and added. Write the old id under `components[]` in `aburi.json` to keep it.

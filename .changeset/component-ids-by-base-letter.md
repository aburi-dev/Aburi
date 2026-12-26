---
"@aburi/core": minor
---

A project whose name holds no ASCII letter or digit can be scanned, whether that is its manifest's `name` or, with none there, its directory's, such as `日本語プロジェクト`: its one Component has the id `root` and keeps that name, where `aburi init` and `aburi scan` used to exit 2. A directory whose name holds no letter or digit at all, such as `@`, gives the name `root` as well. A package below the root with such a name is still refused.

Component ids keep the base letter of an accented one: a directory `café-app` is `cafe-app`, which was `caf-app`, and `Ünïcode` is `unicode`. A Component whose package or directory name holds such a letter changes its id once, so a diff against a stored IR reports it as removed and added. Write the old id under `components[]` in `aburi.json` to keep it.

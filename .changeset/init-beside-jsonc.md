---
"@aburi/cli": patch
"@aburi/config": minor
---

`aburi init` in a directory that holds an `aburi.jsonc` is about that file. It wrote an `aburi.json` beside it and exited 0, while every command went on reading the `.jsonc`, which discovery takes first. It now exits 2 naming the `aburi.jsonc`, overwrites it under `--force`, and refuses `--output aburi.json` there with `--force` or without. The other way round, `aburi init --output aburi.jsonc` beside an `aburi.json` hides the config every command was reading, so it now takes `--force`, and warns that the `aburi.json` is the one to remove. `aburi doctor` warns of an `aburi.json` that stands beside an `aburi.jsonc`. The message for a config that lists no language plugin names the file that was read, where it always said `aburi.json`, and suggests `aburi init` only when no config was found.

`@aburi/config` exports `CONFIG_FILENAMES`, in the order discovery takes them, and `configsIn`, every config one directory holds.

---
"@aburi/cli": minor
---

`aburi init --with-suggestions` prints the command that installs the suggested plugins for the workspace's package manager on a new `install:` line: `pnpm add -D -w` at a pnpm workspace root, `yarn add -D -W` at a Yarn 1 workspace root, `bun add -d`, `npm install -D`, and so on, where it used to suggest `pnpm add -D` everywhere. The command goes into the config as a comment only when the output is `.jsonc`, so an `aburi.json` stays plain JSON. A plugin counts as installed when a `node_modules` on the walk up from the workspace root holds it with a `package.json`, so an empty directory under `node_modules/@aburi/` no longer silences its suggestion, and a copy that cannot be imported is not suggested again: the scan reports it, with the reason.

---
"@aburi/cli": minor
---

`aburi init` without `--output` writes `aburi.json` at the workspace root, whichever directory of the workspace it runs in. Run in a package, it wrote a config of the whole workspace into that package, where no command run at the root or in another package found it. A config that already stands between the working directory and the root is the one it refuses to overwrite, or overwrites under `--force`. A config written below the root, or outside it, draws the warning `aburi scan` gives for one.

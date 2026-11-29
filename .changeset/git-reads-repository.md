---
"@aburi/core": patch
---

A `.git` now marks a checkout of its own only when git reads it as a repository: a directory whose `HEAD` names a ref or a commit, with `objects/` and `refs/` in it or in the directory its `commondir` names, or a `gitdir: ` file naming such a directory. Discovery and the language census list the files beside any other `.git`, as git lists them as the outer repository's: a pointer left by a pruned worktree or a copied submodule, or an empty `.git` directory, used to leave every file beside it out of the scan without a word.

The workspace-root walk passes a `.git` directory git reads as no repository, and stops with `workspace-git-file-refused` at a `.git` file git refuses as a pointer (one that does not open with `gitdir: `, names no path, names a directory that is gone or is no git directory, or is over 1 MiB), as git stops there: climbing past it would root a worktree whose pointer has gone stale at the checkout around it. While `GIT_DIR` or `GIT_WORK_TREE` names the repository, git reads no `.git` on the way up and the walk passes the file. A `.git` the walk cannot read still ends the run, and the message now says it was the `.git` that could not be read rather than that its directory could not be listed.

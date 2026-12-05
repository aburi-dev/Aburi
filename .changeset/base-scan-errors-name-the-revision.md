---
"@aburi/cli": patch
---

When the scan of a revision `aburi diff <base>..<head>` checked out fails, the error is said under that side's label and its commit's abbreviated id, as the side's warnings are, and every path into its worktree, which is removed by the time the message is read, is written as `<ref>:<path>`, which `git show` opens: `base ref "HEAD~1" (1a2b3c4): Failed to resolve components: Failed to parse JSON at HEAD~1:packages/a/package.json: …`. This holds whether the base scanned on its own thread or on the main one, for a head checked out apart (`head ref "v2" (…)`), and for a failure of the base's thread itself, whose message now says "The scan" and leaves the naming to the label. Exit codes are unchanged. A ref that spells the commit's id is not followed by the id again.

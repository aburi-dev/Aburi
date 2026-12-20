---
"@aburi/cli": minor
"@aburi/mcp": minor
---

`aburi diff <base>...<head>` compares the head with the merge base of the two refs, the last commit both descend from, as a GitHub compare URL and `git diff main...HEAD` do, so a branch is no longer charged with undoing what `main` gained after that commit. The head is read as with two dots, the working tree when it names the commit checked out. `diff.json` names the merge base by its full commit id, and the base's warnings and failures are labelled `merge base <abbreviated id> of "<base>" and "<head>"`, with its paths written `<abbreviated id>:<path>`. Refs with no common history, or with more than one merge base, are refused at exit 2 before any worktree is made, the second naming each merge base. The three-dot form was a syntax error before.

The MCP server's `diff` tool takes the same form in `refspec`.

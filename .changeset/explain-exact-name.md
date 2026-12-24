---
"@aburi/cli": minor
"@aburi/mcp": patch
---

`aburi explain create` answers with the Symbol named `create` where `createOrder` and `OrderService.create` exist too. A plain argument was only ever a substring, so a name another name holds was ambiguous (exit 2) and its Symbol was reached by its full id alone. It exits 0 now. When several Symbols have exactly that name, they are the only candidates listed. The candidate list of an ambiguous name stops at 50 ids and counts the rest, so `aburi explain`, and the MCP server's `explain` with it, no longer writes a workspace's worth of them.

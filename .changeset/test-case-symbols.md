---
"@aburi/lang-typescript": minor
"@aburi/core": patch
---

Each test, suite and benchmark a file declares is now a Symbol of its own, named by its title
under the suites around it: `describe("parse", () => { it("reads a number", …) })` gives
`describe__parse` and `describe__parse.test__reads_a_number`. A report can now say which test was
added, removed, skipped or edited, where every case of a test file used to land on its one
`<module>`. The common spellings of Vitest, Jest, Mocha, Jasmine, `node:test`, Playwright, AVA,
Bun and Deno are read, modifiers such as `.skip`, `.only`, `.each(table)` and `.skipIf(cond)`
included, which keep the name; Deno's options `name` and a named test function are titles too.
A test walks the function it is handed and everything else its call computes where it is
declared: an `each` table, a condition, options, a wrapper such as `fakeAsync(() => …)`. A suite
walks its hooks and setup, and leaves each test it declares to that test. On Aburi's own
repository, 41,638 of 58,311 calls sat on `<module>` before and 432 do now.
`writtenChildren` in `@aburi/core` now returns the node type it is handed.

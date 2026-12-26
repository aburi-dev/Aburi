---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/diff": minor
"@aburi/markdown-projection": minor
"@aburi/lang-typescript": minor
"@aburi/lang-rust": minor
---

A check edited where it has a name is a logic change. `const canEdit = isOwner(user) && !order.locked` losing its `!order.locked` left `if (!canEdit)` as it was, so the report filed it under Other code changes, which `--fail-on logic-changed` passes. A guard, a branch, a loop or a `switch` now carries in `given` what the names in its condition were given by a `const` of the body, or in Rust by a `let` without `mut`, through at most one more name. The `logic` fingerprint reads it, and the report writes it: `- guard !canEdit given canEdit = isOwner(user) && !order.locked`.

A schema is read check by check. A field dropped from a `z.object({ … })`, a `.strict()` removed or a `.min(8)` made `.min(1)` moved no axis but `syntax`, since a constant whose value is a call had no `value` rule. A module-level constant now states one for each chain of a schema and one for each field, for Zod, Valibot, Yup, Joi, Superstruct, TypeBox, ArkType, io-ts, Runtypes, the schemas of Drizzle's packages, `@hono/zod-openapi` and `astro/zod`, wherever in the value the schema is written: a tRPC procedure's `input`, `createEnv`'s `server`. A schema too long for one rule is stated call by call and entry by entry, so a check at the end of a long chain is read as the first one is: `password: ….regex(/[0-9]/, "Needs a digit")`.

A `throw` states what it throws with: `throw new HttpError(403, "locked")` is `HttpError(403, "locked")`, not `HttpError` alone, so a status or a message edited is a logic change. `signature.throws` still names the class.

A name a CommonJS module takes from one it loads, `const { a } = require("./m")`, is no Symbol of its own unless the module exports it, as an `import` is none: adding one to the list reported every other name of the statement as edited. The same holds for any names one statement declares, `const { a, b } = useStore()`: one added is one added Symbol. A barrel that writes `module.exports = { a }` re-exports what it requires, so a call through it reaches the declaration.

`ImportEdge` gains `loaded`, optional and set by lang-typescript: such a declaration's edge binds what loading the module gives, so a call of a member the module does not declare is still searched for in the rest of the component and the workspace.

Compared with a stored IR, each such condition, schema and `throw` reports its Symbol's logic modified once, each name that shared a statement its syntax, and each name taken by a `require` a removed Symbol.

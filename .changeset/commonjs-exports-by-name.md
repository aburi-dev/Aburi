---
"@aburi/core": minor
"@aburi/lang-typescript": minor
---

A declaration a CommonJS module exports by its name is an export. In `const router = express.Router()` beside `module.exports = router`, or `function run() {…}` beside `exports.run = run`, the declaration was `internal`, so `--fail-on-scope exported` passed over it, and nothing led a `require("./router")` to it: an Express router written this way was mounted nowhere, and its routes were served under `*/`. It is now `public` and carries `assigned-member` and the export it stands for, as a function written in the assignment already did, and a call or a mount through `require` or `import` resolves to it. So is one hung on the exported value by its name, in `const api = { run }` or by `create.run = run`. An export assigned twice is the last one's, and in `const app = module.exports = create` it is `create`'s, no longer `app`'s. `module.exports = { run }` still leaves `run` `internal`.

Compared with a stored IR, each such declaration reports an api change once.

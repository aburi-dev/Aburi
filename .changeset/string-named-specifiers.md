---
"@aburi/lang-typescript": patch
---

An import or a re-export of a name written as a string is on its import edge. `import { "foo-bar" as bar } from "./y"`, `export { foo as "x-y" } from "./y"`, `export * as "n-s" from "./y"` and a CommonJS `const { "i-j": k } = require("./y")` gave an edge without that name, so a call through it stayed unresolved and an effect behind it reached no caller. Each now binds as the same name written as an identifier does.

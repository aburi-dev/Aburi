---
"@aburi/lang-typescript": minor
"@aburi/types": patch
---

A top-level declaration that takes members of a module the file imports binds them as an import does: `const { DataSource } = typeorm` and `const DataSource = typeorm.DataSource` beside `import typeorm from "typeorm"`, `import * as typeorm`, `import typeorm = require("typeorm")` or a `require()`, and `const { DataSource } = await import("typeorm")`. So `new DataSource(…)` there is TypeORM's to an effect plugin, and a call of `format` beside `const format = strings.format` and `import * as strings from "./strings"` resolves to the function `./strings` declares and takes its effects, where it stopped at the `const`. A default import is read so only of a package, since a workspace module's default export is whatever it writes, and a `let` or a `var` only where the file does not assign it again.

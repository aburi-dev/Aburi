---
"@aburi/core": patch
---

A framework plugin reads a `const` through the assignment that exports it. In `const router = module.exports = express.Router()` or `const app = exports.app = express()` the Symbol was declared with no role, so its routes were served nowhere: `declaratorValue`, which the plugins read an initializer through, now returns the value and not the assignment.

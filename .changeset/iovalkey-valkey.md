---
"@aburi/effects-redis": patch
---

The `Valkey` class iovalkey exports, and `Valkey.Cluster`, are read as its client: `this.valkey.get(id)` beside `import { Valkey } from "iovalkey"` and `private valkey = new Valkey()` is `x-redis:read` at `high`.

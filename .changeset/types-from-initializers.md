---
"@aburi/lang-typescript": minor
"@aburi/types": patch
"@aburi/effects-nest": patch
"@aburi/effects-otel": patch
"@aburi/effects-pino": patch
"@aburi/effects-prisma": patch
"@aburi/effects-winston": patch
---

A field or a variable with no annotation is read as an instance of the class it is constructed from whether or not it can be assigned again, since TypeScript takes its type from the initializer: `private repo = new UserRepository()`, `static cache = new Map()`, `constructor(private repo = new UserRepository())`, `let repo = new UserRepository()` and `var` too, where only a `readonly` field and a `const` were read. A `new Proxy(new Redis(), handler)` is read as the `Redis` it stands before. In a JavaScript file, where nothing checks an assignment, a `let` or a `var` is read so only when the file assigns no variable of its name, and a field only when it assigns no member of its name, copies nothing onto `this` (`Object.assign(this, options)`, `this[key] = options[key]`) and gives no other field of its name another value. A component's top-level `let`, a Svelte prop among them, is not read, since its markup or its parent can set it.

So `this.repo.find()` beside such a field resolves to `UserRepository.find` and takes its effects, and so does a call in another module through an exported `let`. An effect plugin places the call by the class and not by the name: `this.sessions.delete(id)` beside `private sessions = new Map()` in a file that imports Prisma is no longer a `db.write`, `this.local.emit("order.cached")` beside `private local = new EventEmitter2()` is an `event.publish`, and `this.hitCounter.add(1)` beside `private hitCounter = new HitCounter()`, a class of your own, is no longer dropped as an OpenTelemetry counter's. A stored IR reports these once, on the Symbols that make the calls and on their callers.

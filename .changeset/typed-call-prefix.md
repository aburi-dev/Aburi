---
"@aburi/lang-typescript": patch
"@aburi/core": minor
"@aburi/framework-express": patch
"@aburi/framework-fastify": patch
"@aburi/framework-hono": patch
---

`@aburi/lang-typescript` reads a call with type arguments that an `await` or a prefix operator is written before as TypeScript reads it. The grammar binds the operator to the callee alone (`await axios.get<User>(url)` is `(await axios.get)<User>(url)` to it, and so are `void`, `!`, `typeof`, `-`, a prefix `++` or `--`, and several of them stacked), so such a call was recorded as a call to `<computed>`: no effects plugin saw it, a workspace callee did not resolve, and nothing propagated to the caller. The callee is now what the operators are written before (`axios.get`), and each call of the chain written on its result is on the line that callee starts on. An `await` nearest the callee sets `inAwait` on the end of that chain, as it does on an untyped chain, and a `return` of it keeps its `return` rule and its text. Statements and values read as the untyped code does: a statement registers where one `await` or one `void` is the only operator written, declares a test where one `await` is, and a `const` holds the awaited call where one `await` is.

`@aburi/core` exports `calledNode`, the callee a call is made on read past such operators, `prefixBoundToCallee` and `prefixOperand`, which find the outermost operator and what an operator applies to, and `TYPED_CALLEE_PREFIX_TYPES`, the node types the grammar binds there. `calleeName`, `calleeText` and `walkReceiverChain` read through `calledNode`. `@aburi/framework-express`, `@aburi/framework-fastify` and `@aburi/framework-hono` read a registration's callee through it, so `await app.register<Opts>(plugin, opts)`, `await app.get<Ctx>("/users", handler)` and `void app.route<P>("/users").get(auth, handler)` are classified, with their prefixes, hooks and middleware, as the same statements without type arguments are.

A stored IR of code written this way reports the Symbols holding such calls as changed: their calls, effects and rules now say what the code does. An awaited or `void` registration statement written with type arguments at a file's top level is now a registration Symbol of its own, reported as added, and the `<module>` that held its call as changed.

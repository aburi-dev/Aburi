---
"@aburi/lang-typescript": patch
"@aburi/core": patch
---

`@aburi/lang-typescript` reads a call with type arguments that an `await` or a prefix operator is written before as TypeScript reads it. The grammar binds the operator to the callee alone (`await axios.get<User>(url)` is `(await axios.get)<User>(url)` to it), so such a call was recorded as a call to `<computed>`: no effects plugin saw it, a workspace callee did not resolve, and nothing propagated to the caller. The callee is now what the operator was written before (`axios.get`), an `await` sets `inAwait` on the end of the chain written on the call's result, as it does on an untyped chain, and a `return` of it keeps its `return` rule. A stored IR of code written this way reports the Symbols holding such calls as changed: their calls, effects and rules now say what the code does.

`@aburi/core` exports `calledNode`, the callee a call is made on read past such an operator, and `calleeName` and `walkReceiverChain` read through it, so a framework plugin reads `await app.register<Opts>(plugin)` as it reads `await app.register(plugin)`.

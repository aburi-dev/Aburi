---
"@aburi/lang-typescript": patch
---

`<T>new A(x).m()` is read as TypeScript reads it, with the assertion around the whole chain. The grammar binds it to the `new`, so `return <Document>new HTMLParser(s).parse(s)` had no `return` rule and its call to `parse` did not resolve, while `<Document>(new HTMLParser(s).parse(s))`, which Prettier writes when the line is long, had both. The two spellings now give the same rules, calls and fingerprints, so reformatting one into the other is no change.

An assertion around the value a `const`, a default export or a static field holds no longer hides the calls the value makes: `export const routes = <Hono>(new Hono().get("/users", (c) => c.text(load())))` lists them as the same value written `… as Hono` does.

The `logic` and `syntax` fingerprints of a Symbol that holds the unparenthesized spelling move once. A statement that asserts a chain on a `new`, as `<any>new Hono().get("/users", handler)` does, is no longer a registration, as it never was with the parentheses.

---
"@aburi/lang-typescript": patch
"@aburi/lang-python": patch
"@aburi/lang-go": patch
"@aburi/lang-rust": patch
"@aburi/framework-express": patch
"@aburi/framework-hono": patch
"@aburi/framework-react": patch
"@aburi/framework-react-router": patch
"@aburi/core": minor
"@aburi/cli": patch
---

Source that nests thousands of levels deep no longer overflows the stack. A union of thousands of members, a string concatenated from thousands of lines, a long `&&` condition and a long `else if` chain each nest one level per term in the syntax tree, and the plugins read them one call per level, so such a file was withdrawn with every Symbol in it and `aburi scan` exited 3. The four language plugins now read a tree of any depth, and so do the Express, Hono, React and React Router plugins that classify what it declares. `@aburi/core` exports what they read it with: `walkNodes`, a walk down a tree of any depth, and `isStringValue`, whether an expression is a string however many `+` join it. What the IR holds of a file that was read before is unchanged, but for a Rust body that ends with a block or a `match`, a comment and then a `;`: its last value is no longer read as what the function returns.

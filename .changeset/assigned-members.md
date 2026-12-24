---
"@aburi/types": minor
"@aburi/core": minor
"@aburi/lang-typescript": minor
"@aburi/framework-next": minor
---

A function or a class a top-level statement assigns to a member is now a Symbol of its own: `res.json = function json(obj) {…}` is `res.json`, `Foo.prototype.run = …` is `Foo.prototype.run`, `exports.parse = …` is `exports.parse`, and `module.exports = function createApp() {…}` is `createApp`, or `<default>` when it is anonymous. Before, every such function's rules, calls and effects were the file's one `<module>`'s, so on a CommonJS module, or on any file that builds an object or a prototype by assignment, a report could name neither the method an edit changed nor its line. What CommonJS exports is `public` and carries the export it stands for, so `--fail-on-scope exported` counts it and an import or a `require` of it resolves, as does a call of `exports.parse()` inside the file. A member written to an `exports` the module does not end with, `exports.parse = …` in a file that also writes `module.exports = create`, is `internal` and no export, since `require()` never gives it.

A binding whose initializer assigns its value on the way, `const parse = exports.parse = (s) => {…}` or `var app = exports = module.exports = { init() {…} }`, is read by the value at the end of the chain. The function's or the object's body was in no Symbol before.

`@aburi/framework-next` classifies a function component's `Page.getInitialProps = async (ctx) => {…}` as `framework:next:data`, as it does a class's static one. `@aburi/types` exports `ASSIGNED_MEMBER_DERIVED_BY`, the `derivedBy` entry these Symbols carry, and `OBJECT_METHOD_DERIVED_BY`, which those on an object literal carry beside it. `@aburi/core` exports `pathWithinExports`, what a path reads off a CommonJS module's own exports.

Compared with a stored IR, each function or class assigned to a member reports as added once, a binding whose initializer assigns its value as changed, with the methods of an object it holds as added, and `<module>` as changed or removed.

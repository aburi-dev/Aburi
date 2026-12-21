---
"@aburi/lang-typescript": minor
---

Give an object literal written as the default export a Symbol. `export default { async fetch(request) { … } }`, the module format of Cloudflare Workers, Bun and Deno, and Vue's Options API `export default { methods: { … } }` are now a `<default>` const whose body is the statement, walked whole, as `export = { … }` already was: the functions the object holds put their calls, rules and effects on it, and their calls into the workspace resolve. The same holds behind `as`, `satisfies` and parentheses. The object still declares no member Symbols. Before, the statement extracted nothing, so a Worker's `fetch` handler or a component's methods were on no Symbol and an edit to them reported nothing.

A stored IR of such a module reports its `<default>` as `added`. In a `.vue` file whose module script exports the object, the component's `<default>` is now that const and is folded with what `<script setup>` runs, as `export default defineComponent({ … })` is, so its kind changes from `function` to `const` and the diff reports it changed.

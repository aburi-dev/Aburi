---
"@aburi/lang-typescript": minor
"@aburi/core": minor
"@aburi/cli": minor
---

`@aburi/lang-typescript` now reads Vue (`.vue`) and Svelte (`.svelte`) components: their top-level `<script>` blocks (`<script setup>` and `<script>` in Vue, `<script>` and `<script module>` or `context="module"` in Svelte) are parsed as one module, each at the component's own lines and columns, with the TypeScript grammar where a block's `lang` is `ts`. A block's declarations are Symbols under their own names, and Svelte's `export let` props are exported. What the instance script runs each time the component is created is the component's default export, `<default>` (`derivedBy` `component-script`): its statements that declare nothing, Svelte's `$:` among them, and the calls of a declaration no Symbol of its own walks, so `const { count } = useCounter()` is a call from the component into the composable, resolved like any other, and `new Badge({ target })` reaches the component it imports. The module script's statements stay on `<module>`. The template is not read: a handler bound only in markup is not a call, and an edit to markup alone changes no Symbol.

`@aburi/core`'s language census counts `.vue` files as `vue` and `.svelte` files as `svelte`, so a component of them names those languages, and LSP enrichment opens such a file under that language id. `aburi init` writes `lang-typescript` for either language, and `aburi doctor` reads both as the plugin's.

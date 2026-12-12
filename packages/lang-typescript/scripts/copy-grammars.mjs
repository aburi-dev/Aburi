import { grammarVendor } from "../../../scripts/vendor-grammars.mjs"

const { vendor, runAsScript } = grammarVendor(import.meta.url, [
  "tree-sitter-typescript.wasm",
  "tree-sitter-tsx.wasm",
])

export default vendor

await runAsScript()

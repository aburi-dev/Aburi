import { grammarVendor } from "../../../scripts/vendor-grammars.mjs"

const { vendor, runAsScript } = grammarVendor(import.meta.url, ["tree-sitter-go.wasm"])

export default vendor

await runAsScript()

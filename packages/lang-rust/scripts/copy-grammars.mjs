import { grammarVendor } from "../../../scripts/vendor-grammars.mjs"

const { vendor, runAsScript } = grammarVendor(import.meta.url, ["tree-sitter-rust.wasm"])

export default vendor

await runAsScript()

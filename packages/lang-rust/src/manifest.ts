import { type LangManifest, PLUGIN_SCHEMA_URL } from "@aburi/types"
import grammars from "@vscode/tree-sitter-wasm/package.json" with { type: "json" }
import packageManifest from "../package.json" with { type: "json" }
import { RUST_LANGUAGE_ID } from "./extract-symbols"
import { FP_EFFECT_PREFIX, FP_EXT_KINDS } from "./fp"
import { RUST_WORKSPACE_DETECTORS } from "./workspaces"

export const langRustManifest: LangManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "lang-rust",
  version: packageManifest.version,
  type: "lang",
  languageId: RUST_LANGUAGE_ID,
  // The build copies the .wasm grammar from this package, so the package's version names it
  // exactly. Kept a devDependency, the package is inlined here rather than imported at run time.
  grammarRevision: `${grammars.name}@${grammars.version}`,
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: [
      {
        id: FP_EXT_KINDS.sum,
        baseKind: "enum",
        description: "Enum of several variants, one or more of which hold data.",
      },
      {
        id: FP_EXT_KINDS.product,
        baseKind: "enum",
        description: "Enum of one variant that holds data.",
      },
      {
        id: FP_EXT_KINDS.enum,
        baseKind: "enum",
        description: "Enum whose variants hold no data.",
      },
      {
        id: FP_EXT_KINDS.match,
        baseKind: "function",
        description: "Function or method whose body is one match expression.",
      },
      {
        id: FP_EXT_KINDS.exhaustive,
        baseKind: "function",
        description: "Function or method whose body is one match naming every variant of an enum.",
      },
    ],
    extKindPrefixes: [FP_EFFECT_PREFIX],
    derivedByPrefixes: ["rust"],
    frameworks: [],
    workspaceDetectors: [...RUST_WORKSPACE_DETECTORS],
  },
  capabilities: {
    wasmHeapPerWorkerMB: 256,
  },
}

import { type LangManifest, PLUGIN_SCHEMA_URL } from "@aburi/types"
import grammars from "@vscode/tree-sitter-wasm/package.json" with { type: "json" }
import packageManifest from "../package.json" with { type: "json" }
import { GO_LANGUAGE_ID } from "./extract-symbols"
import { GO_WORKSPACE_DETECTORS } from "./workspaces"

export const langGoManifest: LangManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "lang-go",
  version: packageManifest.version,
  type: "lang",
  languageId: GO_LANGUAGE_ID,
  // The build copies the .wasm grammar from this package, so the package's version names it
  // exactly. Kept a devDependency, the package is inlined here rather than imported at run time.
  grammarRevision: `${grammars.name}@${grammars.version}`,
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: [],
    extKindPrefixes: [],
    derivedByPrefixes: ["go"],
    frameworks: [],
    workspaceDetectors: [...GO_WORKSPACE_DETECTORS],
  },
  capabilities: {
    wasmHeapPerWorkerMB: 256,
  },
}

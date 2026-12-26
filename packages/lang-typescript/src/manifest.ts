import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  ACCESSOR_DERIVED_BY,
  AMBIENT_DECLARATION_DERIVED_BY,
  ASSIGNED_MEMBER_DERIVED_BY,
  EXPORT_ASSIGNMENT_DERIVED_BY,
  FIELD_ASSIGNED_FUNCTION_DERIVED_BY,
  type LangManifest,
  OBJECT_METHOD_DERIVED_BY,
  PLUGIN_SCHEMA_URL,
} from "@aburi/types"
import grammars from "@vscode/tree-sitter-wasm/package.json" with { type: "json" }
import packageManifest from "../package.json" with { type: "json" }
import { COMPONENT_SCRIPT_DERIVED_BY } from "./module-scope"
import { TYPESCRIPT_LANGUAGE_ID } from "./qname"
import { TEST_CASE_DERIVED_BY, TEST_SUITE_DERIVED_BY } from "./test-symbols"

export const langTypescriptManifest: LangManifest = {
  $schema: PLUGIN_SCHEMA_URL,
  name: "lang-typescript",
  version: packageManifest.version,
  type: "lang",
  languageId: TYPESCRIPT_LANGUAGE_ID,
  // The build copies the .wasm grammars from this package, so the package's version names them
  // exactly. Kept a devDependency, the package is inlined here rather than imported at run time.
  grammarRevision: `${grammars.name}@${grammars.version}`,
  engines: { aburi: "*" },
  provides: {
    effects: [],
    effectPrefixes: [],
    extKinds: [],
    extKindPrefixes: [],
    derivedByPrefixes: [
      "export-keyword",
      "export-default",
      EXPORT_ASSIGNMENT_DERIVED_BY,
      "export-clause",
      "variable-assigned-function",
      "variable-assigned-class",
      ASSIGNED_MEMBER_DERIVED_BY,
      "class-method",
      FIELD_ASSIGNED_FUNCTION_DERIVED_BY,
      "call-statement",
      "chained-call",
      "path-literal",
      "argument-names",
      "inline-handler",
      "call-argument-function",
      "invoked-function",
      "module-scope",
      COMPONENT_SCRIPT_DERIVED_BY,
      TEST_SUITE_DERIVED_BY,
      TEST_CASE_DERIVED_BY,
      "object-literal-initializer",
      OBJECT_METHOD_DERIVED_BY,
      "property-assigned-function",
      "static-method",
      "interface-declaration",
      "type-alias",
      "namespace-declaration",
      "enum-declaration",
      "constructor-declaration",
      "destructured-binding",
      ACCESSOR_DERIVED_BY,
      ABSTRACT_DECLARATION_DERIVED_BY,
      AMBIENT_DECLARATION_DERIVED_BY,
      "declaration-merged",
    ],
    frameworks: [],
  },
  capabilities: {
    wasmHeapPerWorkerMB: 256,
  },
}

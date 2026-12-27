import type {
  CompanionFile,
  ExtractionContext,
  FileComponent,
  FilePackage,
  FrameworkClassifyContext,
  ImportEdge,
  LanguageCapabilities,
  SymbolCandidate,
  SymbolKind,
  Visibility,
  WrittenSourceRange,
} from "@aburi/types"
import { relativePath, symbolId, type WithLiteralFile } from "./ir"
import { noopRegistry } from "./registry"

/** A language that claims no feature, for a test plugin whose capabilities nothing reads. */
export const NO_LANGUAGE_CAPABILITIES: Readonly<LanguageCapabilities> = Object.freeze({
  hasDecorators: false,
  hasGenerics: false,
  hasAsync: false,
  hasMacros: false,
  hasPatternMatching: false,
  hasAbstractTypes: false,
  hasModules: false,
  hasNamespaces: false,
  hasTypeParameters: false,
  hasExplicitVisibility: false,
  hasJsDoc: false,
})

/** An `ExtractionContext` over one in-memory file, backed by `noopRegistry`. */
export function makeExtractionCtx(path = "src/a.ts", content = ""): ExtractionContext {
  return { file: { path: relativePath(path), content }, registry: noopRegistry, config: {} }
}

/**
 * A framework plugin's context over one in-memory file, by default of no Component, under no
 * `package.json`, importing nothing and reading no other file.
 */
export function makeFrameworkCtx({
  path = "src/a.ts",
  content = "",
  imports = [],
  component = null,
  nearestPackage = null,
  companions = new Map(),
}: {
  path?: string
  content?: string
  imports?: readonly ImportEdge[]
  component?: FileComponent | null
  nearestPackage?: FilePackage | null
  companions?: ReadonlyMap<string, CompanionFile | null>
} = {}): FrameworkClassifyContext {
  return { ...makeExtractionCtx(path, content), imports, component, nearestPackage, companions }
}

/** `id` and `source.file` are widened back to `string` so cases keep writing literals; the branding happens in `makeCandidate`, once. */
export type CandidateOverrides = Omit<Partial<SymbolCandidate<unknown>>, "id" | "source"> & {
  kind: SymbolKind
  id?: string
  source?: WithLiteralFile<WrittenSourceRange>
}

/** Per-suite defaults for the fields the framework fixtures disagreed on. */
export interface CandidateDefaults {
  visibility?: Visibility
  /** Default `source.file`, also the file half of the generated id. */
  filePath?: string
}

export function makeCandidate(
  overrides: CandidateOverrides,
  defaults: CandidateDefaults = {},
): SymbolCandidate<unknown> {
  const filePath = overrides.source?.file ?? defaults.filePath ?? "src/a.ts"
  const name = overrides.name ?? "Placeholder"
  return {
    id: symbolId(overrides.id ?? `ts:${filePath}#${name}`),
    kind: overrides.kind,
    extKind: overrides.extKind ?? null,
    name,
    visibility: overrides.visibility ?? defaults.visibility ?? "public",
    decorators: overrides.decorators ?? [],
    signature: overrides.signature ?? null,
    source: {
      ...(overrides.source ?? { startLine: 1, endLine: 1, startColumn: null, endColumn: null }),
      file: relativePath(filePath),
    },
    derivedBy: overrides.derivedBy ?? [],
    bodyNode: overrides.bodyNode ?? null,
    ...(overrides.mergedDeclarations === undefined
      ? {}
      : { mergedDeclarations: overrides.mergedDeclarations }),
    fullNode: overrides.fullNode ?? { placeholder: true },
    ...(overrides.superclass === undefined ? {} : { superclass: overrides.superclass }),
    ...(overrides.instanceMembers === undefined
      ? {}
      : { instanceMembers: overrides.instanceMembers }),
    ...(overrides.staticMembers === undefined ? {} : { staticMembers: overrides.staticMembers }),
    ...(overrides.valueMembers === undefined ? {} : { valueMembers: overrides.valueMembers }),
    ...(overrides.valueType === undefined ? {} : { valueType: overrides.valueType }),
    ...(overrides.valueCall === undefined ? {} : { valueCall: overrides.valueCall }),
    ...(overrides.returns === undefined ? {} : { returns: overrides.returns }),
    ...(overrides.testCode === undefined ? {} : { testCode: overrides.testCode }),
    ...(overrides.fields === undefined ? {} : { fields: overrides.fields }),
  }
}

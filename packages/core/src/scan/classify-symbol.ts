import type {
  Call,
  Confidence,
  Decorator,
  DropHint,
  ExtKind,
  FileComponent,
  FilePackage,
  FrameworkCall,
  FrameworkClassifyContext,
  FrameworkPlugin,
  LanguagePlugin,
  OpaqueAstNode,
  PluginManifest,
  SymbolCandidate,
  SymbolClassification,
  VocabRegistry,
} from "@aburi/types"
import { toNfc } from "../codepoints"
import { DETECTED_FRAMEWORKS, IMPLIED_FRAMEWORKS } from "../component-manifest"
import { normalizeFingerprintString } from "../fingerprint/string"
import { decideSymbolDrop } from "./drop-b"

export interface FrameworkMergeResult {
  candidate: SymbolCandidate<OpaqueAstNode>
  confidence: Confidence
  extKindBy: string | null
  middleware: string[]
  calls: Call[]
}

/**
 * The frameworks the evidence for a file records: those of its nearest `package.json` where that
 * lies below the root of the file's Component, or no Component holds the file; else the
 * Component's own.
 */
export function recordedFrameworks(
  component: FileComponent | null,
  nearestPackage: FilePackage | null,
): readonly string[] {
  if (
    nearestPackage !== null &&
    (component === null || isBelow(nearestPackage.root, component.root))
  ) {
    return nearestPackage.frameworks
  }
  return component?.frameworks ?? []
}

function isBelow(path: string, root: string): boolean {
  return path !== root && (root === "." || path.startsWith(`${root}/`))
}

/** The plugins that classify a file whose evidence records `recorded`, in config order. */
export function frameworksFor(
  frameworks: readonly FrameworkPlugin[],
  recorded: readonly string[],
  registry: VocabRegistry,
): readonly FrameworkPlugin[] {
  if (recorded.length === 0) return frameworks
  return frameworks.filter(({ manifest }) => !isRuledOut(manifest, recorded, registry))
}

/**
 * Whether evidence recording `recorded` rules the plugin out. Only silence about a framework
 * detection looks for is evidence, so a plugin providing none, one providing a framework detection
 * never records, a `frameworkHints` entry and a plugin the record names by its own name stay in.
 */
export function isRuledOut(
  manifest: Pick<PluginManifest, "name" | "provides">,
  recorded: readonly string[],
  registry: Pick<VocabRegistry, "isHint">,
): boolean {
  const provided = manifest.provides.frameworks
  if (recorded.length === 0 || provided.length === 0) return false
  // The IR keeps a value that names the plugin itself as written, and it still means the plugin.
  if (recorded.includes(manifest.name) || registry.isHint(manifest.name)) return false
  const named = new Set(
    recorded.flatMap((framework) => [framework, ...(IMPLIED_FRAMEWORKS.get(framework) ?? [])]),
  )
  return provided.every((framework) => DETECTED_FRAMEWORKS.has(framework) && !named.has(framework))
}

function decoratorBoundaryKey(decorator: Decorator): string {
  const { qualifier } = decorator
  return qualifier === undefined ? decorator.name : `${qualifier}.${decorator.name}`
}

export function mergeFrameworkClassification(
  candidate: SymbolCandidate<OpaqueAstNode>,
  frameworks: readonly FrameworkPlugin[],
  ctx: FrameworkClassifyContext,
  languagePlugin: string,
): FrameworkMergeResult {
  const extractedBy = candidate.extKind === null ? null : languagePlugin
  for (const framework of frameworks) {
    const result = framework.classifySymbol(candidate, ctx) as SymbolClassification | null
    if (result === null) continue
    const decorators = candidate.decorators.map((d) => {
      const override = result.decoratorBoundaries?.[decoratorBoundaryKey(d)]
      return override === undefined ? d : { ...d, boundary: override }
    })
    return {
      candidate: {
        ...candidate,
        extKind: (result.extKind ?? candidate.extKind) as ExtKind,
        decorators,
        derivedBy: mergeDerivedBy(candidate.derivedBy, result.derivedBy),
      },
      confidence: result.confidence ?? "high",
      extKindBy:
        result.extKind === undefined || result.extKind === null
          ? extractedBy
          : framework.manifest.name,
      middleware: (result.middleware ?? [])
        .map(normalizeFingerprintString)
        .filter((name) => name.length > 0),
      calls: (result.calls ?? []).flatMap(frameworkCall),
    }
  }
  return { candidate, confidence: "high", extKindBy: extractedBy, middleware: [], calls: [] }
}

function frameworkCall({ target, line }: FrameworkCall): Call[] {
  const normalized = toNfc(target)
  return normalized.trim().length === 0 ? [] : [{ target: normalized, line, resolved: null }]
}

function mergeDerivedBy(current: readonly string[], addition: string): string[] {
  const parts = addition.split(";").filter((s) => s.length > 0)
  const merged = [...current]
  for (const p of parts) if (!merged.includes(p)) merged.push(p)
  return merged
}

export function decideDropReason(
  candidate: SymbolCandidate<OpaqueAstNode>,
  language: LanguagePlugin,
  frameworks: readonly FrameworkPlugin[],
  ctx: FrameworkClassifyContext,
): string | null {
  const core = decideSymbolDrop(candidate)
  if (core !== null) return core
  for (const framework of frameworks) {
    const hint: DropHint | null = framework.symbolDropHint?.(candidate, ctx) ?? null
    if (hint !== null) return hint.reason
  }
  const hint: DropHint | null = language.symbolDropHint?.(candidate, ctx) ?? null
  return hint?.reason ?? null
}

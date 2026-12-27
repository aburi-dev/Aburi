import type {
  Confidence,
  Decorator,
  DropHint,
  ExtKind,
  FileComponent,
  FilePackage,
  FrameworkCall,
  FrameworkClassifyContext,
  FrameworkPlugin,
  Injection,
  InjectionToken,
  LanguagePlugin,
  OpaqueAstNode,
  PluginManifest,
  ProviderRegistration,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
  VocabRegistry,
} from "@aburi/types"
import { writtenReceiver } from "../call-site"
import { toNfc } from "../codepoints"
import { type FrameworkEvidence, frameworkEvidence } from "../component-manifest"
import {
  describeDeclared,
  isRefused,
  type RefusedDeclarationNote,
  writtenRouteDeclaration,
} from "../endpoints/declarations"
import { normalizeFingerprintString } from "../fingerprint/string"
import { decideSymbolDrop } from "./drop-b"

export interface FrameworkMergeResult {
  candidate: SymbolCandidate<OpaqueAstNode>
  confidence: Confidence
  extKindBy: string | null
  /** The plugin whose classification won, and the `derivedBy` entries it gave; null when none did. */
  classification: { plugin: string; derivedBy: readonly string[] } | null
  middleware: string[]
  calls: FrameworkCall[]
  injections: Injection[]
  providers: ProviderRegistration[]
  routes: RouteDeclaration[]
  /** Each route the plugin declared that the scan leaves out, said as a warning would say it. */
  refusedRoutes: RefusedDeclarationNote[]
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
  if (nearestPackage !== null) {
    const from = nearestPackage.frameworksFrom ?? nearestPackage.root
    if (component === null || isBelow(from, component.root)) return nearestPackage.frameworks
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
  const evidence = frameworkEvidence(registry)
  return frameworks.filter(({ manifest }) => !ruledOut(manifest, recorded, registry, evidence))
}

/**
 * Whether evidence recording `recorded` rules the plugin out. Only silence about a framework
 * detection looks for is evidence, so a plugin providing none, one providing a framework detection
 * never records, a `frameworkHints` entry and a plugin the record names by its own name stay in.
 */
export function isRuledOut(
  manifest: Pick<PluginManifest, "name" | "provides">,
  recorded: readonly string[],
  registry: Pick<VocabRegistry, "isHint" | "listFrameworkDetection" | "listPlugins">,
): boolean {
  return ruledOut(manifest, recorded, registry, frameworkEvidence(registry))
}

function ruledOut(
  manifest: Pick<PluginManifest, "name" | "provides">,
  recorded: readonly string[],
  registry: Pick<VocabRegistry, "isHint">,
  { detected, implied, ofLanguages }: FrameworkEvidence,
): boolean {
  const provided = manifest.provides.frameworks
  if (provided.length === 0 || recorded.every((framework) => ofLanguages.has(framework))) {
    return false
  }
  // The IR keeps a value that names the plugin itself as written, and it still means the plugin.
  if (recorded.includes(manifest.name) || registry.isHint(manifest.name)) return false
  const named = new Set(
    recorded.flatMap((framework) => [framework, ...(implied.get(framework) ?? [])]),
  )
  return provided.every((framework) => detected.has(framework) && !named.has(framework))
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
    const derivedBy = result.derivedBy.split(";").filter((entry) => entry.length > 0)
    return {
      candidate: {
        ...candidate,
        extKind: (result.extKind ?? candidate.extKind) as ExtKind,
        decorators,
        derivedBy: [...new Set([...candidate.derivedBy, ...derivedBy])],
      },
      confidence: result.confidence ?? "high",
      extKindBy:
        result.extKind === undefined || result.extKind === null
          ? extractedBy
          : framework.manifest.name,
      classification: { plugin: framework.manifest.name, derivedBy },
      middleware: (result.middleware ?? [])
        .map(normalizeFingerprintString)
        .filter((name) => name.length > 0),
      calls: (result.calls ?? []).flatMap(frameworkCall),
      injections: (result.injections ?? []).flatMap(writtenInjection),
      providers: (result.providers ?? []).flatMap(writtenProvider),
      ...writtenRoutes(result.routes, framework.manifest.name, candidate.id),
    }
  }
  return {
    candidate,
    confidence: "high",
    extKindBy: extractedBy,
    classification: null,
    middleware: [],
    calls: [],
    injections: [],
    providers: [],
    routes: [],
    refusedRoutes: [],
  }
}

// A route outside the grammar is left out rather than matched as something it does not say, and
// said, since nothing else would tell the plugin's author why it serves nothing.
function writtenRoutes(
  routes: unknown,
  plugin: string,
  symbol: string,
): Pick<FrameworkMergeResult, "routes" | "refusedRoutes"> {
  if (routes === undefined) return { routes: [], refusedRoutes: [] }
  if (!Array.isArray(routes)) {
    return {
      routes: [],
      refusedRoutes: [
        {
          plugin,
          message: `Plugin ${plugin} declared routes on ${symbol} that are no list, so the scan leaves them out: ${describeDeclared(routes)}.`,
        },
      ],
    }
  }
  const written: RouteDeclaration[] = []
  const refusedRoutes: RefusedDeclarationNote[] = []
  for (const route of routes as readonly unknown[]) {
    const read = writtenRouteDeclaration(route)
    if (!isRefused(read)) written.push(read)
    else {
      refusedRoutes.push({
        plugin,
        message: `Plugin ${plugin} declared a route on ${symbol} that the scan leaves out, since ${read.refused}: ${describeDeclared(route)}.`,
      })
    }
  }
  return { routes: written, refusedRoutes }
}

// What a plugin names is read where the language plugin's names are, so it is spelled in NFC as
// they are. A name or a member left empty names nothing a binding could find.
function writtenInjection({ member, token }: Injection): Injection[] {
  const written = writtenToken(token)
  const name = typeof member === "string" ? toNfc(member) : ""
  return written === null || name.length === 0 ? [] : [{ member: name, token: written }]
}

function writtenProvider({ token, provides }: ProviderRegistration): ProviderRegistration[] {
  const written = writtenToken(token)
  return written === null ? [] : [{ token: written, provides: writtenProvided(provides) }]
}

// A registration whose class or token names nothing hands what no name says, as a value does.
function writtenProvided(
  provides: ProviderRegistration["provides"],
): ProviderRegistration["provides"] {
  if (provides === null || typeof provides !== "object") return null
  if (provides.class !== undefined) {
    const name = typeof provides.class === "string" ? toNfc(provides.class) : ""
    return name.length === 0 ? null : { class: name }
  }
  const token = provides.token === undefined ? null : writtenToken(provides.token)
  return token === null ? null : { token }
}

function writtenToken(token: InjectionToken): InjectionToken | null {
  if (typeof token !== "object" || token === null) return null
  if ("literal" in token && typeof token.literal === "string")
    return { literal: toNfc(token.literal) }
  if ("name" in token && typeof token.name === "string" && token.name.length > 0) {
    return { name: toNfc(token.name) }
  }
  return null
}

function frameworkCall({ target, line, ...receiver }: FrameworkCall): FrameworkCall[] {
  const normalized = toNfc(target)
  return normalized.trim().length === 0
    ? []
    : [{ target: normalized, line, ...writtenReceiver(receiver) }]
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

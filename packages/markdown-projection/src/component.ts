import type { Component, ComponentId, Dependency, IR, Symbol as IRSymbol } from "@aburi/types"
import {
  appendAll,
  callTargetsInline,
  compareEffectIdentity,
  compareStrings,
  decoratorRows,
  droppedFoldout,
  effectRow,
  fingerprintLine,
  groupedCallRows,
  inlineCode,
  isSymbolEdge,
  isSymbolIdEndpoint,
  joinCode,
  orderEffects,
  orderFilesAscending,
  orderSymbolsWithinFile,
  overloadRows,
  propagatedFromSuffix,
  type Revision,
  renderDocument,
  requireDropReason,
  ruleRow,
  signatureLine,
  sortDependencies,
  symbolHeading,
} from "./format"

export interface ProjectComponentInput {
  component: Component
  symbols: readonly IRSymbol[]
  dependencies: readonly Dependency[]
}

/**
 * Each Component's page input, in the IR's Component order: its Symbols and the dependencies its
 * page lists, gathered in one pass over the IR where filtering it for each Component would cost
 * the IR's size once per Component.
 */
export function componentPageInputs(
  ir: Pick<IR, "components" | "symbols" | "dependencies">,
): ProjectComponentInput[] {
  const symbolsOf = new Map<string, IRSymbol[]>()
  const dependenciesOf = new Map<string, Dependency[]>()
  for (const { id } of ir.components) {
    symbolsOf.set(id, [])
    dependenciesOf.set(id, [])
  }
  const keptIn = new Map<string, ComponentId>()
  for (const symbol of ir.symbols) {
    if (symbol.component == null) continue
    symbolsOf.get(symbol.component)?.push(symbol)
    if (!symbol.dropped) keptIn.set(symbol.id, symbol.component)
  }
  for (const dependency of ir.dependencies) {
    for (const id of pagesListing(dependency, keptIn)) dependenciesOf.get(id)?.push(dependency)
  }
  return ir.components.map((component) => ({
    component,
    symbols: symbolsOf.get(component.id) ?? [],
    dependencies: dependenciesOf.get(component.id) ?? [],
  }))
}

/**
 * The Components whose page lists a dependency: an edge between Components on both of theirs, an
 * edge with a Symbol at either end on the page of each end's kept Symbol.
 */
function pagesListing(dependency: Dependency, keptIn: ReadonlyMap<string, ComponentId>): string[] {
  const { from, to } = dependency
  if (!isSymbolEdge(dependency)) return from === to ? [from] : [from, to]
  const pages = new Set<string>()
  for (const end of [from, to]) {
    const component = isSymbolIdEndpoint(end) ? keptIn.get(end) : undefined
    if (component !== undefined) pages.add(component)
  }
  return [...pages]
}

export function projectComponent(input: ProjectComponentInput): string {
  const { component, symbols, dependencies } = input
  const keptSymbols = symbols.filter((s) => !s.dropped)
  const droppedSymbols = symbols.filter((s) => s.dropped)

  const lines: string[] = []
  lines.push(componentHeading(component.id))
  lines.push("")
  lines.push(`**Name**: ${inlineCode(component.name)}`)
  lines.push(`**Roots**: ${joinCode(component.roots)}`)
  lines.push(`**Languages**: ${component.languages.join(", ")}`)
  if ((component.frameworks ?? []).length > 0) {
    lines.push(`**Frameworks**: ${(component.frameworks ?? []).join(", ")}`)
  }
  lines.push(`**Symbols**: ${keptSymbols.length} kept · ${droppedSymbols.length} dropped`)
  lines.push("")

  if ((component.publicApi ?? []).length > 0) {
    lines.push("## Public API")
    lines.push("")
    for (const entry of component.publicApi ?? []) lines.push(`- ${inlineCode(entry)}`)
    lines.push("")
  }

  const keptIn = new Map(keptSymbols.map((s) => [s.id, component.id]))
  const listed = dependencies.filter((d) => pagesListing(d, keptIn).includes(component.id))
  const componentLevelDeps = listed.filter((d) => !isSymbolEdge(d))
  const symbolLevelDeps = listed.filter(isSymbolEdge)
  if (componentLevelDeps.length > 0 || symbolLevelDeps.length > 0) {
    lines.push("## Dependencies")
    lines.push("")
    for (const d of sortDependencies(componentLevelDeps)) {
      const effectTag = d.effect === null ? "" : ` [${d.effect}]`
      lines.push(
        `- ${inlineCode(d.from)} → ${inlineCode(d.to)} (via ${inlineCode(d.via)})${effectTag}`,
      )
    }
    if (symbolLevelDeps.length > 0) {
      if (componentLevelDeps.length > 0) lines.push("")
      lines.push("### Symbol edges")
      for (const d of sortDependencies(symbolLevelDeps)) {
        lines.push(`- ${inlineCode(d.from)} → ${inlineCode(d.to)} (via ${inlineCode(d.via)})`)
      }
    }
    lines.push("")
  }

  appendAll(lines, renderBoundaryEffectSurface(keptSymbols))

  if (keptSymbols.length > 0) {
    lines.push("## Symbols")
    lines.push("")
    appendAll(lines, renderSymbolsGroupedByFile(keptSymbols))
  }

  if (droppedSymbols.length > 0) {
    lines.push(
      droppedFoldout(
        [...droppedSymbols]
          .sort((a, b) => compareStrings(a.id, b.id))
          .map((s) => `${inlineCode(s.id)} — ${inlineCode(requireDropReason(s))}`),
      ),
    )
  }
  return renderDocument(lines)
}

export function componentHeading(id: ComponentId): string {
  return `# Component: ${id}`
}

function renderBoundaryEffectSurface(symbols: readonly IRSymbol[]): string[] {
  const boundaries = symbols
    .filter(
      (s) =>
        s.decorators.some((d) => d.boundary === true) ||
        (s.extKind?.startsWith("framework:") ?? false),
    )
    .filter((s) => s.effects.length > 0)
    .sort((a, b) => compareStrings(a.id, b.id))
  if (boundaries.length === 0) return []
  const lines: string[] = ["## Boundary effect surface", ""]
  for (const s of boundaries) {
    const cells = [...s.effects].sort(compareEffectIdentity).map((e) => {
      const base = `${e.id}(${inlineCode(e.target)})`
      if (e.propagated === true) {
        return `${base} ${propagatedFromSuffix(e.derivedFrom ?? [])}`
      }
      return base
    })
    lines.push(`- ${inlineCode(s.name)} — ${cells.join(", ")}`)
  }
  lines.push("")
  return lines
}

function renderSymbolsGroupedByFile(symbols: readonly IRSymbol[]): string[] {
  const byFile = new Map<string, IRSymbol[]>()
  for (const s of symbols) {
    const bucket = byFile.get(s.source.file) ?? []
    bucket.push(s)
    byFile.set(s.source.file, bucket)
  }
  const lines: string[] = []
  for (const file of orderFilesAscending([...byFile.keys()])) {
    lines.push(`### ${inlineCode(file)}`)
    lines.push("")
    const inFile = orderSymbolsWithinFile(byFile.get(file) ?? [])
    for (const s of inFile) {
      lines.push(...renderSymbolBlock(s))
      lines.push("")
    }
  }
  return lines
}

export interface SymbolBlockOptions {
  readonly fingerprint?: boolean
  /** `inline` writes the calls on the **Calls** line, each target once and without its lines. */
  readonly calls?: "rows" | "inline"
  /** The revision the Symbol was read in, whose line numbers the block writes. */
  readonly revision?: Revision
}

export function renderSymbolBlock(symbol: IRSymbol, options: SymbolBlockOptions = {}): string[] {
  const { revision = "head" } = options
  const rows: string[] = []
  let afterList = false
  const push = (row: string) => {
    if (afterList) rows.push("")
    afterList = false
    rows.push(row)
  }
  const pushList = (label: string, items: readonly string[]) => {
    push(label)
    rows.push(...items)
    afterList = true
  }
  rows.push(symbolHeading(symbol))
  rows.push(...decoratorRows(symbol.decorators))
  const sig = signatureLine(symbol.signature)
  if (sig !== null) rows.push(`**Signature**: ${sig}`)
  const overloads = overloadRows(symbol.signature)
  if (overloads.length > 0) pushList("**Overloads**:", overloads)
  const middleware = symbol.middleware ?? []
  if (middleware.length > 0) push(`**Middleware**: ${joinCode(middleware)}`)
  if (symbol.rules.length > 0) {
    pushList(
      "**Rules**:",
      [...symbol.rules].sort((a, b) => a.line - b.line).flatMap((r) => ruleRow(r, revision)),
    )
  }
  if (symbol.effects.length > 0) {
    pushList(
      "**Effects**:",
      orderEffects(symbol.effects).map((e) => effectRow(e, revision)),
    )
  }
  if (symbol.calls.length > 0) {
    if (options.calls === "inline") push(`**Calls**: ${callTargetsInline(symbol.calls)}`)
    else pushList("**Calls**:", groupedCallRows(symbol.calls, revision))
  }
  const fp = options.fingerprint === false ? null : fingerprintLine(symbol.fingerprint)
  if (fp !== null) push(fp)
  return rows
}

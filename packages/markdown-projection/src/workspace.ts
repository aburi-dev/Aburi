import type { Dependency, IR } from "@aburi/types"
import {
  appendAll,
  compareStrings,
  inlineCode,
  isSymbolEdge,
  joinCode,
  LINE_ENDING,
  lineNumber,
  ownEffectIds,
  parseErrors,
  renderDocument,
  sortDependencies,
  tableHeader,
  tableRow,
} from "./format"

/** Nodes above this render as text-only fallback so GitHub mermaid does not choke. */
export const MERMAID_NODE_LIMIT = 100

/** Ten rows keep the effect surface table short enough for a PR comment. */
export const EFFECT_SURFACE_TOP_N = 10

const NO_COMPONENT_EDGES = "_No Component edges recorded._"

/** The shape of a ComponentId. An edge's endpoint may be any text, a line that closes the fence included. */
const COMPONENT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export interface ProjectWorkspaceOptions {
  readonly suppressTimestamp?: boolean
  /** `false` lists the Component dependencies without drawing them as a Mermaid graph. */
  readonly mermaid?: boolean
}

export function projectWorkspace(ir: IR, options: ProjectWorkspaceOptions = {}): string {
  const lines: string[] = []
  lines.push(`# Workspace`)
  lines.push("")
  lines.push(`**Languages**: ${[...ir.workspace.languages].sort().join(", ")}`)
  lines.push(`**Managers**: ${renderManagers(ir)}`)
  lines.push(`**Symbols**: ${renderSymbolCounts(ir)}`)
  const generator = `${inlineCode(ir.generator.name)} ${inlineCode(ir.generator.version)}`
  if (!options.suppressTimestamp && ir.generatedAt !== undefined) {
    lines.push(`**Generated**: ${generator} at ${inlineCode(ir.generatedAt)}`)
  } else {
    lines.push(`**Generated**: ${generator}`)
  }
  lines.push("")

  lines.push("## Components")
  lines.push("")
  appendAll(lines, renderComponentsTable(ir))
  lines.push("")

  lines.push("## Component dependencies")
  lines.push("")
  appendAll(lines, renderDependencies(ir, options.mermaid ?? true))
  lines.push("")

  const skipped = renderSkippedFiles(ir)
  if (skipped.length > 0) {
    lines.push("## Files not analysed")
    lines.push("")
    appendAll(lines, skipped)
    lines.push("")
  }

  const partlyRead = renderPartlyReadFiles(ir)
  if (partlyRead.length > 0) {
    lines.push("## Files read in part")
    lines.push("")
    appendAll(lines, partlyRead)
    lines.push("")
  }

  const effectSurface = renderEffectSurface(ir)
  if (effectSurface.length > 0) {
    lines.push(`## Effect surface (top ${EFFECT_SURFACE_TOP_N} by count)`)
    lines.push("")
    lines.push(...effectSurface)
    lines.push("")
  }

  return renderDocument(lines)
}

function renderSymbolCounts(ir: IR): string {
  const { keptSymbols, droppedSymbols, totalFiles, parsedFiles } = ir.stats
  const counts = `${keptSymbols} kept · ${droppedSymbols} dropped`
  if (parsedFiles >= totalFiles) return `${counts} (across ${totalFiles} files)`
  return `${counts} (across ${parsedFiles} of ${totalFiles} files; ${totalFiles - parsedFiles} not analysed)`
}

function renderSkippedFiles(ir: IR): string[] {
  const skipped = ir.stats.skippedFiles ?? []
  if (skipped.length === 0) return []

  const byReason = new Map<string, string[]>()
  for (const file of skipped) {
    const paths = byReason.get(file.reason)
    if (paths === undefined) byReason.set(file.reason, [file.path])
    else paths.push(file.path)
  }

  const rows: string[] = [
    `${skipped.length} of ${ir.stats.totalFiles} file(s) were not analysed.`,
    "",
  ]
  for (const reason of [...byReason.keys()].sort(compareStrings)) {
    const paths = byReason.get(reason) ?? []
    rows.push(`- **${reason}** (${paths.length}):`)
    for (const path of paths) rows.push(`  - ${inlineCode(path)}`)
  }
  return rows
}

function renderPartlyReadFiles(ir: IR): string[] {
  const files = ir.stats.partlyReadFiles ?? []
  if (files.length === 0) return []
  return [
    `The parser could not read all of ${files.length} file(s), so a Symbol of theirs can be missing or cut short.`,
    "",
    ...files.map(
      ({ path, errorCount, firstErrorLine }) =>
        `- ${inlineCode(path)} — ${parseErrors(errorCount, lineNumber(firstErrorLine))}`,
    ),
  ]
}

function renderManagers(ir: IR): string {
  if (ir.workspace.managers.length === 0) return "—"
  return [...ir.workspace.managers]
    .sort((a, b) => compareStrings(a.tool, b.tool))
    .map((m) => `${m.tool} (${joinCode(m.roots)})`)
    .join(", ")
}

function renderComponentsTable(ir: IR): string[] {
  if (ir.components.length === 0) {
    return ["_No components defined._"]
  }
  const rows: string[] = [...tableHeader(["id", "roots", "languages", "frameworks", "symbols"])]
  const symbolCountsByComponent = countSymbolsPerComponent(ir)
  for (const c of [...ir.components].sort((a, b) => compareStrings(a.id, b.id))) {
    const roots = joinCode(c.roots)
    const languages = c.languages.join(", ")
    const frameworks = (c.frameworks ?? []).length > 0 ? (c.frameworks ?? []).join(", ") : "—"
    const symbolCount = symbolCountsByComponent.get(c.id) ?? 0
    rows.push(tableRow([c.id, roots, languages, frameworks, String(symbolCount)]))
  }
  return rows
}

function countSymbolsPerComponent(ir: IR): Map<string, number> {
  const counts = new Map<string, number>()
  for (const s of ir.symbols) {
    if (s.component === null || s.component === undefined) continue
    if (s.dropped) continue
    counts.set(s.component, (counts.get(s.component) ?? 0) + 1)
  }
  return counts
}

function renderDependencies(ir: IR, mermaid: boolean): string[] {
  const componentDeps = ir.dependencies.filter((d) => !isSymbolEdge(d))
  const sortedComponents = [...ir.components].sort((a, b) => compareStrings(a.id, b.id))
  const drawnDeps = componentDeps.filter(
    (d) => COMPONENT_ID.test(d.from) && COMPONENT_ID.test(d.to),
  )
  const nodeCount = new Set<string>([
    ...sortedComponents.map((c) => c.id),
    ...drawnDeps.flatMap((d) => [d.from, d.to]),
  ]).size
  if (!mermaid || nodeCount === 0) return dependencyList(componentDeps)

  const rows: string[] = []
  if (nodeCount <= MERMAID_NODE_LIMIT) {
    rows.push("```mermaid")
    rows.push("graph LR")
    for (const c of sortedComponents) {
      rows.push(`  ${sanitizeMermaidId(c.id)}["${escapeMermaidLabel(c.name)}"]`)
    }
    const seenEdge = new Set<string>()
    for (const d of sortDependencies(drawnDeps)) {
      const key = `${d.from}->${d.to}`
      if (seenEdge.has(key)) continue
      seenEdge.add(key)
      rows.push(`  ${sanitizeMermaidId(d.from)} --> ${sanitizeMermaidId(d.to)}`)
    }
    rows.push("```")
  } else {
    rows.push(
      `_Component graph omitted: ${nodeCount} nodes exceeds the render limit (${MERMAID_NODE_LIMIT}). See list below._`,
    )
  }
  return [...rows, "", "Fallback list:", "", ...dependencyList(componentDeps)]
}

function dependencyList(componentDeps: readonly Dependency[]): string[] {
  if (componentDeps.length === 0) return [NO_COMPONENT_EDGES]
  return sortDependencies(componentDeps).map(
    (d) => `- ${inlineCode(d.from)} → ${inlineCode(d.to)} (via ${inlineCode(d.via)})`,
  )
}

/** Prefixed rather than checked against a keyword list, which changes with mermaid releases. */
function sanitizeMermaidId(id: string): string {
  return `c_${id.replace(/-/g, "_")}`
}

function escapeMermaidLabel(label: string): string {
  return label
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\]/g, "&rbrack;")
    .replace(new RegExp(LINE_ENDING, "g"), "<br/>")
}

function renderEffectSurface(ir: IR): string[] {
  interface Row {
    effect: string
    count: number
    components: Set<string>
  }
  const rowsByEffect = new Map<string, Row>()
  for (const s of ir.symbols) {
    if (s.dropped) continue
    for (const id of ownEffectIds(s)) {
      const row = rowsByEffect.get(id) ?? { effect: id, count: 0, components: new Set() }
      row.count++
      if (s.component !== null && s.component !== undefined) row.components.add(s.component)
      rowsByEffect.set(id, row)
    }
  }
  if (rowsByEffect.size === 0) return []
  const sorted = [...rowsByEffect.values()].sort(
    (a, b) => b.count - a.count || compareStrings(a.effect, b.effect),
  )
  const top = sorted.slice(0, EFFECT_SURFACE_TOP_N)
  const out: string[] = [...tableHeader(["effect", "count", "components"])]
  for (const r of top) {
    const components = r.components.size === 0 ? "—" : [...r.components].sort().join(", ")
    out.push(tableRow([r.effect, String(r.count), components]))
  }
  return out
}

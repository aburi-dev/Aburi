import type { Dependency, DependencyUnknown, DiffResult } from "@aburi/types"
import { compareStrings, counted, inlineCode, isSymbolEdge, symbolIdParts } from "../format"

/**
 * `listed` counts the call edges left out because their caller's entry writes the call; `entries`
 * says whether the report shows each of those entries whole.
 */
export function renderDependencyChanges(
  dependencies: DiffResult["dependencies"],
  listed = 0,
  entries: "whole" | "shortened" = "whole",
): string[] {
  const { added, removed } = dependencies
  const rows: string[] = []
  appendDependencyGroup(
    rows,
    "Component-level added",
    added.filter((d) => !isSymbolEdge(d)),
  )
  appendDependencyGroup(
    rows,
    "Component-level removed",
    removed.filter((d) => !isSymbolEdge(d)),
  )
  appendFoldedGroup(rows, "Symbol-level added", added.filter(isSymbolEdge))
  appendFoldedGroup(rows, "Symbol-level removed", removed.filter(isSymbolEdge))
  appendUnknownDependencies(rows, dependencies.unknown ?? [])
  if (rows.length === 0 || listed === 0) return rows
  const where =
    entries === "whole" ? "" : ", in the full report if the size cap shortened its section here"
  return [
    `_${counted(listed, "call edge is", "call edges are")} left out: each caller's entry writes the call${where}. \`diff.json\` holds every edge._`,
    "",
    ...rows,
  ]
}

function appendDependencyGroup(rows: string[], heading: string, deps: readonly Dependency[]): void {
  if (deps.length === 0) return
  rows.push(`### ${heading}`, ...dependencyRows(deps), "")
}

/**
 * Most of these edges are calls, which their callers' `call` lines and the Slice View name already;
 * the imports and heritage among them matter for the files they join, which the fold keeps.
 */
function appendFoldedGroup(rows: string[], heading: string, deps: readonly Dependency[]): void {
  if (deps.length === 0) return
  rows.push(
    `### ${heading}`,
    "",
    "<details>",
    `<summary>${counted(deps.length, "edge", "edges")}</summary>`,
    "",
    ...dependencyRows(deps),
    "",
    "</details>",
    "",
  )
}

function appendUnknownDependencies(rows: string[], unknown: readonly DependencyUnknown[]): void {
  if (unknown.length === 0) return
  rows.push("### Unknown — the other revision never read one end")
  for (const entry of unknown) {
    const lost = entry.lostFiles.map((f) => `${inlineCode(f.path)} (${f.reason})`).join(", ")
    rows.push(`- ${edge(entry.dependency)} — the ${entry.absentFrom} scan skipped ${lost}`)
  }
  rows.push("")
}

interface FilePair {
  readonly from: string
  readonly to: string
  readonly via: Dependency["via"]
  readonly callees: Map<string, string[]>
}

/**
 * Layering is a question of which file reaches which, so the edges between two Symbols are written
 * one row per pair of files, each path once; an edge with a Component end has no file pair.
 */
export function dependencyRows(deps: readonly Dependency[]): string[] {
  const componentEdges: string[] = []
  const pairs = new Map<string, FilePair>()
  for (const dependency of deps) {
    const from = symbolIdParts(dependency.from)
    const to = symbolIdParts(dependency.to)
    if (from === null || to === null) {
      componentEdges.push(`- ${edge(dependency)}`)
      continue
    }
    const key = JSON.stringify([from.file, to.file, dependency.via])
    let pair = pairs.get(key)
    if (pair === undefined) {
      pair = { from: from.file, to: to.file, via: dependency.via, callees: new Map() }
      pairs.set(key, pair)
    }
    const callees = pair.callees.get(from.name) ?? []
    callees.push(to.name)
    pair.callees.set(from.name, callees)
  }
  return [...[...pairs.values()].sort(byFilePair).flatMap(filePairRows), ...componentEdges]
}

/** A file's calls within itself first, then the files it reaches. */
function byFilePair(a: FilePair, b: FilePair): number {
  const within = (pair: FilePair) => (pair.from === pair.to ? 0 : 1)
  return (
    compareStrings(a.from, b.from) ||
    within(a) - within(b) ||
    compareStrings(a.to, b.to) ||
    compareStrings(a.via, b.via)
  )
}

/** The verb says how one end reaches the other, so no arrow is left to read as a change. */
const VIA_VERB: Readonly<Record<Dependency["via"], string>> = {
  import: "imports",
  call: "calls",
  inherit: "extends",
  implement: "implements",
  compose: "composes",
  http: "sends HTTP requests to",
  event: "sends events to",
  sql: "queries",
}

/** A pair with one caller stays on its row; each of several gets a row of its own beneath it. */
function filePairRows({ from, to, via, callees }: FilePair): string[] {
  const files =
    from === to ? `within ${inlineCode(from)}` : `from ${inlineCode(from)} into ${inlineCode(to)}`
  const calls = [...callees].map(
    ([caller, names]) =>
      `${inlineCode(caller)} ${VIA_VERB[via]} ${names.map(inlineCode).join(", ")}`,
  )
  const [only] = calls
  if (only !== undefined && calls.length === 1) return [`- ${files}: ${only}`]
  return [`- ${files}:`, ...calls.map((call) => `  - ${call}`)]
}

/** A Symbol id repeats its language on every end, and an edge inside one file writes the path twice. */
function edge(d: Dependency): string {
  const from = symbolIdParts(d.from)
  const to = symbolIdParts(d.to)
  const verb = VIA_VERB[d.via]
  if (from !== null && to !== null && from.file === to.file) {
    return `${inlineCode(from.name)} ${verb} ${inlineCode(to.name)} in ${inlineCode(from.file)}`
  }
  return `${endpoint(d.from)} ${verb} ${endpoint(d.to)}`
}

function endpoint(id: Dependency["from"]): string {
  const parts = symbolIdParts(id)
  return parts === null ? inlineCode(id) : `${inlineCode(parts.name)} in ${inlineCode(parts.file)}`
}

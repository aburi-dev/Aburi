import type {
  DeclinedCall,
  Dependency,
  EndpointProtocol,
  Symbol as IRSymbol,
  UnresolvedCallDiagnostic,
} from "@aburi/types"
import {
  callRowText,
  compareStrings,
  effectRow,
  groupedCallRows,
  inlineCode,
  joinCode,
  orderEffects,
  renderDocument,
  requireDropReason,
  ruleRow,
  signatureLine,
  splitDecorators,
  symbolTitle,
  tableHeader,
  tableRow,
} from "./format"

export interface ProjectSymbolExplainContext {
  dependencies?: readonly Dependency[]
  unresolvedCalls?: readonly UnresolvedCallDiagnostic[]
  /** The IR's `stats.declinedCalls`; the rows naming this Symbol are rendered. */
  declinedCalls?: readonly DeclinedCall[]
}

export function projectSymbolExplain(
  symbol: IRSymbol,
  context: ProjectSymbolExplainContext = {},
): string {
  if (symbol.dropped) return renderDroppedExplain(symbol)
  return renderKeptExplain(symbol, context)
}

function renderKeptExplain(symbol: IRSymbol, context: ProjectSymbolExplainContext): string {
  const lines: string[] = []
  lines.push(`# ${symbolTitle(symbol)}`)
  lines.push("")
  if (symbol.component !== null && symbol.component !== undefined) {
    lines.push(`**Component**: ${symbol.component}`)
  }
  lines.push(
    `**File**: ${inlineCode(`${symbol.source.file}:${symbol.source.startLine}-${symbol.source.endLine}`)}`,
  )
  lines.push(`**Visibility**: ${symbol.visibility}`)
  lines.push(`**Language**: ${symbol.language}`)
  lines.push("")

  const decoratorParts = splitDecorators(symbol.decorators)
  if (decoratorParts.boundary !== null) {
    lines.push("## Boundary")
    lines.push("")
    lines.push(decoratorParts.boundary)
    lines.push("")
  }
  if (decoratorParts.regular !== null) {
    lines.push("## Decorators")
    lines.push("")
    lines.push(decoratorParts.regular)
    lines.push("")
  }

  const sig = signatureLine(symbol.signature)
  if (sig !== null) {
    lines.push("## Signature")
    lines.push("")
    lines.push(sig)
    lines.push("")
  }

  const middleware = symbol.middleware ?? []
  if (middleware.length > 0) {
    lines.push("## Middleware")
    lines.push("")
    lines.push(joinCode(middleware))
    lines.push("")
  }

  if (symbol.routes !== undefined && symbol.routes.length > 0) {
    lines.push("## Routes")
    lines.push("")
    for (const route of symbol.routes) lines.push(`- ${endpointText(route)}`)
    lines.push("")
  }

  lines.push(...membersSection(symbol))

  if (symbol.rules.length > 0) {
    lines.push("## Rules")
    lines.push("")
    for (const r of [...symbol.rules].sort((a, b) => a.line - b.line)) lines.push(...ruleRow(r))
    lines.push("")
  }

  if (symbol.effects.length > 0) {
    lines.push("## Effects")
    lines.push("")
    for (const e of orderEffects(symbol.effects)) lines.push(effectRow(e))
    lines.push("")
  }

  lines.push(...requestsSection(symbol))

  const declined = (context.declinedCalls ?? [])
    .filter((d) => d.symbolId === symbol.id)
    .sort(compareDeclinedCalls)
  if (declined.length > 0) {
    lines.push("## Declined effects")
    lines.push("")
    for (const d of declined) {
      lines.push(`- ${callRowText(d)} [${d.plugin}]: ${inlineCode(d.reason)}`)
    }
    lines.push("")
  }

  if (symbol.calls.length > 0) {
    lines.push("## Calls")
    lines.push("")
    lines.push(...groupedCallRows(symbol.calls))
    lines.push("")
  }

  lines.push(...renderCallResolution(symbol, context.unresolvedCalls))

  const callers = collectSources(symbol, context.dependencies ?? [], "call")
  if (callers.length > 0) {
    lines.push("## Called by")
    lines.push("")
    for (const from of callers) lines.push(`- ${inlineCode(from)}`)
    lines.push("")
  }

  const requesters = collectSources(symbol, context.dependencies ?? [], "http")
  if (requesters.length > 0) {
    lines.push("## Requested by")
    lines.push("")
    for (const from of requesters) lines.push(`- ${inlineCode(from)}`)
    lines.push("")
  }

  if (symbol.derivedBy.length > 0) {
    lines.push("## Derived by")
    lines.push("")
    for (const d of [...symbol.derivedBy].sort()) lines.push(`- ${inlineCode(d)}`)
    lines.push("")
  }

  lines.push("## Fingerprint")
  lines.push("")
  lines.push(`- api: ${inlineCode(symbol.fingerprint.api)}`)
  lines.push(`- logic: ${inlineCode(symbol.fingerprint.logic)}`)
  lines.push(`- syntax: ${inlineCode(symbol.fingerprint.syntax)}`)
  lines.push(...shapeFingerprintRow(symbol))
  lines.push("")

  return renderDocument(lines)
}

function membersSection(symbol: IRSymbol): string[] {
  const members = symbol.shape ?? []
  if (members.length === 0) return []
  return ["## Members", "", ...members.map((member) => `- ${inlineCode(member.text)}`), ""]
}

function shapeFingerprintRow(symbol: IRSymbol): string[] {
  const shape = symbol.fingerprint.shape
  return shape === undefined ? [] : [`- shape: ${inlineCode(shape)}`]
}

function renderCallResolution(
  symbol: IRSymbol,
  diagnostics: readonly UnresolvedCallDiagnostic[] | undefined,
): string[] {
  if (diagnostics === undefined) return []
  const mine = diagnostics.filter((d) => d.symbolId === symbol.id)
  const lines: string[] = ["## Call resolution", ""]
  if (symbol.calls.length === 0) {
    lines.push("_(no call sites)_", "")
    return lines
  }
  const bucketByKey = new Map<string, UnresolvedCallDiagnostic>()
  for (const d of mine) bucketByKey.set(`${d.line}\t${d.target}`, d)

  lines.push(...tableHeader(["line", "target", "resolved", "bucket", "candidates"]))
  for (const call of [...symbol.calls].sort((a, b) => a.line - b.line)) {
    const diagnostic = bucketByKey.get(`${call.line}\t${call.target}`)
    const resolved = call.resolved === null ? "—" : inlineCode(call.resolved)
    const bucket = diagnostic === undefined ? "—" : inlineCode(diagnostic.bucket)
    const candidates =
      diagnostic === undefined || diagnostic.candidates.length === 0
        ? "—"
        : diagnostic.candidates.map((c) => inlineCode(c)).join("<br>")
    lines.push(tableRow([String(call.line), inlineCode(call.target), resolved, bucket, candidates]))
  }
  lines.push("")
  return lines
}

function compareDeclinedCalls(a: DeclinedCall, b: DeclinedCall): number {
  return a.line - b.line || compareStrings(a.target, b.target) || compareStrings(a.plugin, b.plugin)
}

function collectSources(
  symbol: IRSymbol,
  dependencies: readonly Dependency[],
  via: "call" | "http",
): string[] {
  const sources = new Set<string>()
  for (const d of dependencies) {
    if (d.via !== via) continue
    if (d.to !== symbol.id) continue
    sources.add(d.from)
  }
  return [...sources].sort(compareStrings)
}

const PROTOCOL_LABELS: Readonly<Record<EndpointProtocol, string>> = { http: "HTTP", trpc: "tRPC" }

function endpointText(endpoint: {
  readonly protocol: EndpointProtocol
  readonly method: string
  readonly path: string
}): string {
  return `${PROTOCOL_LABELS[endpoint.protocol]} ${inlineCode(`${endpoint.method} ${endpoint.path}`)}`
}

function requestsSection(symbol: IRSymbol): string[] {
  const rows: string[] = []
  const sent = symbol.effects.flatMap(({ request, line }) =>
    request === undefined || line === undefined ? [] : [{ request, line }],
  )
  sent.sort(
    (a, b) =>
      a.line - b.line ||
      compareStrings(a.request.protocol, b.request.protocol) ||
      compareStrings(a.request.method, b.request.method) ||
      compareStrings(a.request.path, b.request.path),
  )
  for (const { request, line } of sent) {
    const servers = request.servedBy ?? []
    const served =
      servers.length === 0 ? "" : ` → ${servers.map((id) => inlineCode(id)).join(", ")}`
    rows.push(`- ${endpointText(request)} (L${line})${served}`)
  }
  return rows.length === 0 ? [] : ["## Requests", "", ...rows, ""]
}

function renderDroppedExplain(symbol: IRSymbol): string {
  const lines: string[] = []
  lines.push(`# ${symbolTitle(symbol)} — dropped`)
  lines.push("")
  if (symbol.component !== null && symbol.component !== undefined) {
    lines.push(`**Component**: ${symbol.component}`)
  }
  lines.push(
    `**File**: ${inlineCode(`${symbol.source.file}:${symbol.source.startLine}-${symbol.source.endLine}`)}`,
  )
  lines.push(`**Drop reason**: ${inlineCode(requireDropReason(symbol))}`)
  lines.push("")
  lines.push(
    "_(dropped symbols carry no rules / effects / calls, and zero api / logic / syntax fingerprints, by IR contract.)_",
  )
  lines.push("")
  const shape = shapeFingerprintRow(symbol)
  if (shape.length > 0) lines.push(...membersSection(symbol), "## Fingerprint", "", ...shape, "")
  return renderDocument(lines)
}

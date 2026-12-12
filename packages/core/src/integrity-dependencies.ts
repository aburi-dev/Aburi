import type { Dependency, DependencyEndpoint, IR, Symbol as IRSymbol } from "@aburi/types"
import { CALL_SITE_KEY_SEPARATOR, callEdgeKey, dependencyKey } from "./call-site"
import { requestDependencies } from "./endpoints/endpoints"
import type { IntegrityViolation } from "./errors"

/**
 * Looser than `isSymbolId`, so a malformed Symbol id is still checked as a Symbol id rather than
 * passed over as a Component id.
 */
const SYMBOL_ID_PATTERN = /^[a-z][a-z0-9]*:[^#]+#.+$/

export function checkDependencyEndpoints(ir: IR, out: IntegrityViolation[]): void {
  const symbolIds = new Set<string>(ir.symbols.map((s) => s.id))
  for (const dep of ir.dependencies) {
    for (const role of ["from", "to"] as const) {
      const endpoint = dep[role]
      if (looksLikeSymbolId(endpoint) && !symbolIds.has(endpoint)) {
        out.push({
          invariant: 4,
          subject: `dependencies[${role}=${endpoint}]`,
          message: `dependency ${role} looks like a Symbol id but does not match any declared Symbol`,
        })
      }
    }
  }
}

export function checkCallEdgeEndpoints(ir: IR, out: IntegrityViolation[]): void {
  const symbolsById = new Map<string, IRSymbol>(ir.symbols.map((s) => [s.id, s]))
  for (const dep of ir.dependencies) {
    if (dep.via !== "call") continue
    for (const role of ["from", "to"] as const) {
      const endpoint = dep[role]
      if (!looksLikeSymbolId(endpoint)) {
        out.push({
          invariant: 12,
          subject: `dependencies[${role}=${endpoint}]`,
          message: `via:"call" dependency ${role} must be a Symbol id, got "${endpoint}"`,
        })
        continue
      }
      const target = symbolsById.get(endpoint)
      if (target === undefined) {
        out.push({
          invariant: 12,
          subject: `dependencies[${role}=${endpoint}]`,
          message: `via:"call" dependency ${role} "${endpoint}" is not a declared Symbol`,
        })
        continue
      }
      if (target.dropped === true) {
        out.push({
          invariant: 12,
          subject: `dependencies[${role}=${endpoint}]`,
          message: `via:"call" dependency ${role} "${endpoint}" points at a dropped Symbol`,
        })
      }
    }
  }
}

export function checkDependencyTupleUniqueness(ir: IR, out: IntegrityViolation[]): void {
  const seen = new Set<string>()
  for (const dep of ir.dependencies) {
    const key = dependencyKey(dep.from, dep.to, dep.via)
    if (seen.has(key)) {
      out.push({
        invariant: 13,
        subject: `dependencies[from=${dep.from},to=${dep.to},via=${dep.via}]`,
        message: "duplicate (from, to, via) triple in dependencies[]",
      })
      continue
    }
    seen.add(key)
  }
}

export function checkCallGraphProjectionAgrees(ir: IR, out: IntegrityViolation[]): void {
  const expectedFromCalls = new Set<string>()
  for (const symbol of ir.symbols) {
    for (const call of symbol.calls) {
      if (call.resolved === null) continue
      expectedFromCalls.add(callEdgeKey(symbol.id, call.resolved))
    }
  }

  const foundInDeps = new Set<string>()
  for (const dep of ir.dependencies) {
    if (dep.via !== "call") continue
    foundInDeps.add(callEdgeKey(dep.from, dep.to))
  }

  for (const key of expectedFromCalls) {
    if (!foundInDeps.has(key)) {
      const [from, to] = key.split(CALL_SITE_KEY_SEPARATOR)
      out.push({
        invariant: 14,
        subject: `dependencies[from=${from},to=${to},via=call]`,
        message: `Symbol.calls[].resolved -> ${to} has no matching via:"call" Dependency`,
      })
    }
  }
  for (const key of foundInDeps) {
    if (!expectedFromCalls.has(key)) {
      const [from, to] = key.split(CALL_SITE_KEY_SEPARATOR)
      out.push({
        invariant: 14,
        subject: `symbols[id=${from}].calls[resolved=${to}]`,
        message: `via:"call" Dependency ${from} -> ${to} has no matching Symbol.calls[].resolved entry`,
      })
    }
  }
}

function looksLikeSymbolId(endpoint: DependencyEndpoint): boolean {
  return SYMBOL_ID_PATTERN.test(endpoint)
}

export function checkRequestsAndRoutes(ir: IR, out: IntegrityViolation[]): void {
  const symbolsById = new Map<string, IRSymbol>(ir.symbols.map((s) => [s.id, s]))
  const report = (subject: string, message: string) => out.push({ invariant: 26, subject, message })
  for (const symbol of ir.symbols) {
    if (symbol.routes !== undefined) {
      if (symbol.dropped) report(symbol.id, "a dropped Symbol carries routes; it serves none")
      else if (symbol.routes.length === 0) {
        report(symbol.id, "routes is empty; a Symbol that serves no endpoint carries none")
      }
    }
    for (const [index, effect] of symbol.effects.entries()) {
      const at = `${symbol.id} effects[${index}]`
      if (effect.request === undefined) continue
      if (effect.propagated === true) {
        report(at, "a propagated effect carries a request; a request is matched where it is sent")
      }
      const servedBy = effect.request.servedBy
      if (servedBy === undefined) continue
      if (symbol.dropped) report(at, "a dropped Symbol's request lists what serves it")
      if (servedBy.length === 0)
        report(at, "request.servedBy is empty; a request nothing serves carries none")
      for (const [position, server] of servedBy.entries()) {
        const previous = servedBy[position - 1]
        if (previous !== undefined && previous >= server) {
          report(at, `request.servedBy is not ascending and unique at "${server}"`)
        }
        const target = symbolsById.get(server)
        const fault =
          server === symbol.id
            ? "names the Symbol that sends it"
            : target === undefined
              ? "names no Symbol in the Document"
              : target.dropped
                ? "names a dropped Symbol"
                : target.routes === undefined
                  ? "names a Symbol that serves no route"
                  : null
        if (fault !== null) report(at, `request.servedBy ${fault}: ${server}`)
      }
    }
  }

  const expected = new Map<string, Dependency>()
  for (const dep of requestDependencies(ir.symbols)) {
    expected.set(dependencyKey(dep.from, dep.to, dep.via), dep)
  }
  for (const dep of ir.dependencies) {
    if (dep.via !== "http") continue
    const key = dependencyKey(dep.from, dep.to, dep.via)
    const subject = `dependencies[from=${dep.from},to=${dep.to},via=http]`
    const said = expected.get(key)
    expected.delete(key)
    if (said === undefined) {
      report(subject, "no request of its from Symbol lists its to Symbol as serving it")
    } else if (dep.direction !== "outbound" || dep.effect !== said.effect) {
      report(
        subject,
        `expected direction "outbound" and effect "${said.effect}", the least effect among the requests it is drawn for`,
      )
    }
  }
  for (const dep of expected.values()) {
    report(
      `dependencies[from=${dep.from},to=${dep.to},via=http]`,
      "a request of its from Symbol lists its to Symbol as serving it, but the Dependency is missing",
    )
  }
}

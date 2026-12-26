import type { IR, Symbol as IRSymbol } from "@aburi/types"
import { dependencyKey } from "./call-site"
import { compareRoutes } from "./endpoints/endpoints"
import type { IntegrityViolation } from "./errors"
import {
  compareCodeUnit,
  compareDeclinedCalls,
  comparePublicNames,
  compareShapeMembers,
} from "./order"

export function checkArraySortOrder(ir: IR, out: IntegrityViolation[]): void {
  assertSorted(
    ir.components.map((c) => c.id),
    "components[]",
    out,
  )
  for (const component of ir.components) {
    assertSortedOnce(component.publicApi ?? [], `components[id=${component.id}].publicApi[]`, out)
    const modules = `components[id=${component.id}].publicModules[]`
    assertSortedOnce(
      (component.publicModules ?? []).map(({ file }) => file),
      modules,
      out,
    )
    for (const { file, names } of component.publicModules ?? []) {
      reportFirstDescent(
        names,
        // An entry beside its equal says one thing twice.
        (a, b) => comparePublicNames(a, b) || 1,
        `components[id=${component.id}].publicModules[file=${file}].names[]`,
        out,
        (prev, curr) =>
          comparePublicNames(prev, curr) === 0
            ? `"${curr.name}" appears twice`
            : `"${prev.name}" precedes "${curr.name}"`,
      )
    }
  }
  assertSorted(
    ir.symbols.map((s) => s.id),
    "symbols[]",
    out,
  )
  assertSorted(
    (ir.stats.skippedFiles ?? []).map((f) => f.path),
    "stats.skippedFiles[]",
    out,
  )
  assertSorted(
    (ir.stats.partlyReadFiles ?? []).map((f) => f.path),
    "stats.partlyReadFiles[]",
    out,
  )
  assertSortedOnce(
    (ir.moduleDirectives ?? []).map(({ file }) => file),
    "moduleDirectives[]",
    out,
  )
  for (const { file, directives } of ir.moduleDirectives ?? []) {
    assertSortedOnce(directives, `moduleDirectives[file=${file}].directives[]`, out)
  }
  reportFirstDescent(
    ir.stats.declinedCalls ?? [],
    compareDeclinedCalls,
    "stats.declinedCalls[]",
    out,
    (prev, curr) =>
      `${prev.symbolId} ${prev.target} (L${prev.line}) [${prev.plugin}] precedes ${curr.symbolId} ${curr.target} (L${curr.line}) [${curr.plugin}]`,
  )
  assertSorted(
    ir.dependencies.map((d) => dependencyKey(d.from, d.to, d.via)),
    "dependencies[]",
    out,
  )
  for (const symbol of ir.symbols) {
    const at = `symbols[id=${symbol.id}]`
    reportFirstDescent(
      symbol.shape ?? [],
      compareShapeMembers,
      `${at}.shape[]`,
      out,
      (prev, curr) => `${prev.name} "${prev.text}" precedes ${curr.name} "${curr.text}"`,
    )
    reportFirstDescent(
      symbol.fields ?? [],
      compareShapeMembers,
      `${at}.fields[]`,
      out,
      (prev, curr) => `${prev.name} "${prev.text}" precedes ${curr.name} "${curr.text}"`,
    )
    reportFirstDescent(
      symbol.routes ?? [],
      (a, b) => compareRoutes(a, b) || 1,
      `${at}.routes[]`,
      out,
      (prev, curr) =>
        compareRoutes(prev, curr) === 0
          ? `${curr.protocol} ${curr.method} ${curr.path} appears twice`
          : `${prev.protocol} ${prev.method} ${prev.path} precedes ${curr.protocol} ${curr.method} ${curr.path}`,
    )
    assertLinesSorted(
      symbol.decorators.map((d) => d.line),
      `${at}.decorators[].line`,
      out,
    )
    assertLinesSorted(
      symbol.rules.map((r) => r.line),
      `${at}.rules[].line`,
      out,
    )
    assertEffectSegmentation(symbol, out)
    assertLinesSorted(
      symbol.calls.map((c) => c.line),
      `${at}.calls[].line`,
      out,
    )
  }
}

function assertSorted(
  values: readonly string[],
  collection: string,
  out: IntegrityViolation[],
): void {
  reportFirstDescent(
    values,
    compareCodeUnit,
    collection,
    out,
    (prev, curr) => `"${prev}" precedes "${curr}"`,
  )
}

function assertSortedOnce(
  values: readonly string[],
  collection: string,
  out: IntegrityViolation[],
): void {
  reportFirstDescent(
    values,
    (a, b) => (a === b ? 1 : compareCodeUnit(a, b)),
    collection,
    out,
    (prev, curr) => (prev === curr ? `"${curr}" appears twice` : `"${prev}" precedes "${curr}"`),
  )
}

function assertLinesSorted(
  lines: readonly number[],
  collection: string,
  out: IntegrityViolation[],
): void {
  reportFirstDescent(
    lines,
    (a, b) => a - b,
    collection,
    out,
    (prev, curr) => `line ${prev} precedes ${curr}`,
  )
}

function reportFirstDescent<T>(
  values: readonly T[],
  compare: (a: T, b: T) => number,
  collection: string,
  out: IntegrityViolation[],
  describePair: (prev: T, curr: T) => string,
): void {
  for (let i = 1; i < values.length; i++) {
    const prev = values[i - 1] as T
    const curr = values[i] as T
    if (compare(prev, curr) <= 0) continue
    out.push({
      invariant: 11,
      subject: collection,
      message: `${collection} not sorted: ${describePair(prev, curr)}`,
    })
    return
  }
}

function assertEffectSegmentation(symbol: IRSymbol, out: IntegrityViolation[]): void {
  const subject = `symbols[id=${symbol.id}].effects[]`
  const report = (message: string) =>
    out.push({ invariant: 11, subject, message: `${subject}: ${message}` })
  const firstPropagated = symbol.effects.findIndex((e) => e.propagated === true)
  const localAfterPropagated =
    firstPropagated < 0
      ? undefined
      : symbol.effects.slice(firstPropagated + 1).find((e) => e.propagated !== true)
  if (localAfterPropagated !== undefined) {
    report(
      `locally-detected entry appears after a propagated entry (${localAfterPropagated.id}/${localAfterPropagated.target})`,
    )
  }
  const localLines: number[] = []
  const propagatedKeys: string[] = []
  for (const [index, effect] of symbol.effects.entries()) {
    const pair = `${effect.id}/${effect.target}`
    assertSorted(effect.clauses ?? [], `symbols[id=${symbol.id}].effects[${index}].clauses[]`, out)
    if (effect.clauses?.length === 0) {
      report(`entry (${pair}) carries no clause in clauses; an effect that names none omits them`)
    }
    if (effect.propagated === true) {
      if (effect.clauses !== undefined) {
        report(`propagated entry (${pair}) carries clauses; propagated entries must omit them`)
      }
      if (effect.line !== undefined) {
        report(
          `propagated entry (${pair}) carries line=${effect.line}; propagated entries must omit line`,
        )
      }
      if (effect.derivedFrom === undefined || effect.derivedFrom.length === 0) {
        report(`propagated entry (${pair}) missing non-empty derivedFrom`)
      }
      propagatedKeys.push(`${effect.id}\t${effect.target}`)
    } else if (effect.line === undefined) {
      report(`locally-detected entry (${pair}) missing line`)
    } else {
      localLines.push(effect.line)
    }
  }
  assertLinesSorted(localLines, `${subject}/local.line`, out)
  assertSorted(propagatedKeys, `${subject}/propagated(id,target)`, out)
}

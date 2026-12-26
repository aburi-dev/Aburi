import { compareCodeUnit } from "@aburi/core"
import { throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { ReturnedValue, Signature } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { constructedClassOf, namedTypeOf } from "./annotations"
import { dottedName, isLoneString, statementsOf } from "./ast"
import { callSiteOf } from "./calls"
import { canonicalText } from "./canonical-text"
import {
  boundAsAtModule,
  classConstructedThroughReceiver,
  importOf,
  lookupName,
  parameterName,
  receiverParameter,
  scopesOf,
  splatOf,
} from "./scopes"
import { stringValueOf } from "./strings"

/** A definition's signature; `dropsReceiver` leaves out the parameter a method's `self` or `cls` binds. */
export function buildSignature(definition: Node, dropsReceiver: boolean): Signature {
  const parameters = definition.childForFieldName("parameters")
  const written = parameters === null ? [] : writtenChildren(parameters)
  const receiver = dropsReceiver ? receiverParameter(definition) : null
  const collector = written.findIndex(endsPositional)
  const inputs = written.flatMap((parameter, index) =>
    parameter.id === receiver?.id
      ? []
      : readParameter(parameter, collector !== -1 && index > collector),
  )
  const returnType = definition.childForFieldName("return_type")
  const body = definition.childForFieldName("body")
  return {
    inputs,
    outputs: returnType === null ? [] : [canonicalText(returnType)],
    throws: definition.type === "function_definition" ? readThrows(definition) : [],
    async: isAsync(definition),
    generator: body !== null && yieldsIn(body),
    typeParameters: typeParametersOf(definition),
  }
}

/** Whether it is a bare `*` or `*args`, after which every parameter is passed by keyword. */
function endsPositional(parameter: Node): boolean {
  return parameter.type === "keyword_separator" || splatOf(parameter) === "list_splat_pattern"
}

function readParameter(parameter: Node, afterPositional: boolean): Signature["inputs"] {
  const name = parameterName(parameter)
  if (name === null) return []
  const annotation = parameter.childForFieldName("type")
  const input: Signature["inputs"][number] = {
    name,
    type: annotation === null ? "" : canonicalText(annotation),
  }
  if (parameter.childForFieldName("value") !== null) input.optional = true
  const splat = splatOf(parameter)
  if (splat !== null) input.rest = true
  if (afterPositional || splat === "dictionary_splat_pattern") input.keywordOnly = true
  return [input]
}

export function isAsync(definition: Node): boolean {
  return definition.child(0)?.type === "async"
}

/** Whether the body yields, a nested function's or class's body aside. */
export function yieldsIn(body: Node): boolean {
  const unread = new Unread(writtenChildren(body))
  for (const node of unread) {
    if (node.type === "yield") return true
    if (!NESTED_SCOPES.has(node.type)) unread.add(writtenChildren(node))
  }
  return false
}

const NESTED_SCOPES: ReadonlySet<string> = new Set([
  "function_definition",
  "class_definition",
  "lambda",
])

function typeParametersOf(definition: Node): string[] {
  const parameters = definition.childForFieldName("type_parameters")
  return parameters === null ? [] : writtenChildren(parameters).map((type) => canonicalText(type))
}

function readThrows(definition: Node): string[] {
  const body = definition.childForFieldName("body")
  if (body === null) return []
  const seen = new Set<string>()
  for (const raised of raisesIn(body)) seen.add(raised)
  for (const documented of documentedRaises(body)) seen.add(documented)
  return [...seen].sort(compareCodeUnit)
}

// A name the function binds itself, a parameter, an `except … as` or a local, says nothing a caller
// can rely on, and renaming one is no api change.
function raisesIn(body: Node): string[] {
  const scopes = scopesOf(body.tree)
  const out: string[] = []
  const unread = new Unread([body])
  for (const node of unread) {
    if (NESTED_SCOPES.has(node.type)) continue
    if (node.type === "raise_statement") {
      const cause = node.childForFieldName("cause")
      const [raised] = writtenChildren(node).filter((child) => child.id !== cause?.id)
      const name = raised === undefined ? null : raisedName(raised)
      const head = name?.split(".")[0]
      if (raised !== undefined && name !== null && head !== undefined) {
        const found = lookupName(scopes, raised, head)
        if (found.where !== "local" || importOf(found.bindings) !== null) out.push(name)
      }
    }
    unread.add(writtenChildren(node))
  }
  return out
}

function raisedName(raised: Node): string | null {
  const value = throughParentheses(raised)
  if (value.type === "call") {
    const callee = value.childForFieldName("function")
    return callee === null ? null : dottedName(throughParentheses(callee))
  }
  return dottedName(value)
}

const EXCEPTION_NAME = /^[\p{L}_][\p{L}\p{Nd}_]*(?:\.[\p{L}_][\p{L}\p{Nd}_]*)*$/u

// The exceptions a docstring documents: a Google-style `Raises:` section, a NumPy-style `Raises`
// section underlined with dashes, and Sphinx's `:raises X:` fields.
function documentedRaises(body: Node): string[] {
  const [first] = statementsOf(body)
  if (first === undefined || !isLoneString(first)) return []
  const [docstring] = writtenChildren(first)
  const text = docstring === undefined ? null : stringValueOf(docstring)
  if (text === null) return []
  const out: string[] = []
  for (const match of text.matchAll(/:raises?\s+([^:]+):/g)) {
    for (const name of (match[1] ?? "").split(/[\s,]+/)) {
      if (EXCEPTION_NAME.test(name)) out.push(name)
    }
  }
  const lines = text.split(/\r?\n/)
  for (const [index, written] of lines.entries()) {
    const heading = /^(\s*)Raises(:?)\s*$/.exec(written)
    if (heading === null) continue
    const google = heading[2] === ":"
    if (!google && !isUnderline(lines[index + 1])) continue
    out.push(
      ...sectionEntries(lines.slice(index + (google ? 1 : 2)), heading[1]?.length ?? 0, google),
    )
  }
  return out
}

function isUnderline(text: string | undefined): boolean {
  return text !== undefined && /^\s*-{3,}\s*$/.test(text)
}

// A Google-style entry is indented under its heading, a NumPy-style one written level with it, and
// each one's description is indented under the entry. A NumPy section ends where the next begins.
function sectionEntries(lines: readonly string[], headingDepth: number, google: boolean): string[] {
  const out: string[] = []
  let entryDepth: number | null = null
  for (const [index, entry] of lines.entries()) {
    if (entry.trim().length === 0) continue
    const depth = entry.length - entry.trimStart().length
    if (google ? depth <= headingDepth : depth < headingDepth) break
    entryDepth ??= google ? depth : headingDepth
    if (depth > entryDepth) continue
    if (depth < entryDepth || (!google && isUnderline(lines[index + 1]))) break
    const name = /^\s*([^\s:]+)\s*(?::.*)?$/.exec(entry)?.[1]
    if (name !== undefined && EXCEPTION_NAME.test(name)) out.push(name)
  }
  return out
}

/**
 * What a call of a function gives back, where its declaration says: its return annotation, `Self`
 * on a method, or, unannotated, the one value its body returns when that is its receiver, a value a
 * class method constructs through its receiver, a class constructed, or a call. Absent for what gives back another value than its body returns, and for a
 * type whose name the module reads as another.
 */
export function returnedValueOf(definition: Node, receiver: string | null): ReturnedValue | null {
  const scopes = scopesOf(definition.tree)
  const returnedType = (at: Node, name: string): ReturnedValue | null => {
    const type = boundAsAtModule(scopes, at, name)
    return type === null ? null : { type }
  }
  const annotation = definition.childForFieldName("return_type")
  if (annotation !== null) {
    const type = namedTypeOf(annotation)
    if (type === null) return null
    if (type.slice(type.lastIndexOf(".") + 1) === "Self")
      return receiver === null ? null : { self: true }
    return returnedType(definition, type)
  }
  const body = definition.childForFieldName("body")
  const returned = body === null ? [] : returnedValues(body)
  const [only, ...more] = returned
  if (only === undefined || more.length > 0) return null
  const value = throughParentheses(only)
  if (receiver !== null && value.type === "identifier" && value.text === receiver)
    return { self: true }
  const constructed = constructedClassOf(value)
  if (constructed !== null) return returnedType(value, constructed)
  if (value.type !== "call") return null
  if (receiver !== null && classConstructedThroughReceiver(scopes, value) !== null)
    return { self: true }
  const call = callSiteOf(value)
  return call === null ? null : { call }
}

function returnedValues(body: Node): Node[] {
  const out: Node[] = []
  const unread = new Unread([body])
  for (const node of unread) {
    if (NESTED_SCOPES.has(node.type)) continue
    const children = writtenChildren(node)
    if (node.type === "return_statement") out.push(children[0] ?? node)
    else unread.add(children)
  }
  return out
}

import { Unread } from "@aburi/tree-sitter-support"
import type { ReturnedValue, SymbolCandidate } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import {
  firstNonCommentChild,
  functionBodyOf,
  hasChildOfType,
  throughParentheses,
} from "./ast-helpers"
import { callSiteOf } from "./callee"
import {
  constructedClass,
  initializingCall,
  instanceClassOf,
  nameTypeOf,
  returnAnnotationOf,
} from "./receiver-type"
import { arrowReadingOf, callOf } from "./typed-tag"

const FUNCTIONS: ReadonlySet<string> = new Set([
  "function_declaration",
  "function_expression",
  "arrow_function",
  "method_definition",
])

const SIGNATURES: ReadonlySet<string> = new Set(["function_signature", "method_signature"])

// A function or class written in the body returns from itself, not from the body.
const NESTED_SCOPES: ReadonlySet<string> = new Set([
  ...FUNCTIONS,
  "generator_function",
  "generator_function_declaration",
  "class",
  "class_declaration",
  "abstract_class_declaration",
])

export function returnedValueOf(candidate: SymbolCandidate<Node>): ReturnedValue | null {
  if (candidate.kind !== "function" && candidate.kind !== "method") return null
  const declarations = [
    candidate.fullNode,
    ...(candidate.mergedDeclarations ?? []).map((merged) => merged.fullNode),
  ]
  // A caller sees only the overloads, never the signature their implementation is written with.
  const overloads = declarations.filter((node) => SIGNATURES.has(node.type))
  if (overloads.length > 0) return sameReturned(overloads.map(returnAnnotationOf))
  const [fn, ...others] = declarations.filter((node) => FUNCTIONS.has(node.type))
  return fn === undefined || others.length > 0 ? null : returnedByFunction(fn)
}

// A call gives back one value only where every way the function returns names the same one.
function sameReturned(values: readonly (ReturnedValue | null)[]): ReturnedValue | null {
  const [first, ...others] = values
  if (first === undefined || first === null) return null
  return others.every((value) => value !== null && sameValue(value, first)) ? first : null
}

function sameValue(a: ReturnedValue, b: ReturnedValue): boolean {
  if (a.self === true || b.self === true) return a.self === b.self
  return a.type !== undefined && a.type === b.type
}

// An `async` function gives back a promise, a generator an iterator, and an accessor's call is a
// call of the value it reads.
function returnedByFunction(fn: Node): ReturnedValue | null {
  if (hasChildOfType(fn, "async") || hasChildOfType(fn, "*")) return null
  if (["get", "set"].some((keyword) => hasChildOfType(fn, keyword))) return null
  if (fn.childForFieldName("name")?.text === "constructor") return null
  if (fn.childForFieldName("return_type") !== null) return returnAnnotationOf(fn)
  const body = functionBodyOf(fn)
  if (body === null) return null
  if (arrowReadingOf(body) !== null)
    return returnedByCall(body.type === "call_expression" ? body : null)
  return body.type === "statement_block" ? returnedByBlock(body) : returnedByValue(body)
}

// A bare `return`, `null` or `undefined` leaves no value to call a member of.
function returnedByBlock(body: Node): ReturnedValue | null {
  const values = returnedValues(body).filter((value) => !isNullish(value))
  if (values.length === 1 && values[0] !== undefined) return returnedByValue(values[0])
  return sameReturned(values.map(returnedInstance))
}

function returnedByValue(written: Node): ReturnedValue | null {
  const value = throughParentheses(written)
  const call = callOf(value) ?? (value.type === "identifier" ? initializingCall(value) : null)
  return call === null ? returnedInstance(value) : returnedByCall(call)
}

function returnedByCall(call: Node | null): ReturnedValue | null {
  const site = call === null ? null : callSiteOf(call)
  return site === null ? null : { call: site }
}

// `this` in an instance member is the receiver, a value of the class or of a subclass.
function returnedInstance(written: Node): ReturnedValue | null {
  const value = throughParentheses(written)
  if (value.type === "this") return instanceClassOf(value) === null ? null : { self: true }
  const type =
    value.type === "new_expression"
      ? constructedClass(value)
      : value.type === "identifier"
        ? nameTypeOf(value)
        : null
  return type === null ? null : { type }
}

/** What the `return`s of a function's `body` give back, those of the functions in it left out. */
export function returnedValues(body: Node): Node[] {
  const values: Node[] = []
  const unread = new Unread(body.namedChildren)
  for (const node of unread) {
    if (NESTED_SCOPES.has(node.type)) continue
    if (node.type !== "return_statement") {
      unread.add(node.namedChildren)
      continue
    }
    const value = firstNonCommentChild(node)
    if (value !== null) values.push(value)
  }
  return values
}

function isNullish(written: Node): boolean {
  const value = throughParentheses(written)
  return value.type === "null" || value.type === "undefined"
}

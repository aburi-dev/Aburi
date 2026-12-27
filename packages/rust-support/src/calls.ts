import { type Descent, descend, resultOf } from "@aburi/core"
import {
  line,
  oncePerNode,
  throughParentheses,
  walkedOnce,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import {
  type CallCandidate,
  type CallSiteRef,
  COMPUTED_TARGET_SEGMENT,
  type PassedReference,
  type ReceiverReading,
  type VocabRegistry,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { identifierName, nameIn, parentThroughParentheses } from "./ast"
import { inlineModulesAround, PATH_SEPARATOR } from "./imports"
import {
  type Binding,
  lookupName,
  type NameLookup,
  qualifiedIn,
  type Scopes,
  scopesOf,
} from "./scopes"
import { charValueOf, stringValueOf } from "./strings"
import {
  namedTypeOf,
  PRELUDE_VALUES,
  pathSegments,
  placedPath,
  selfTypeOf,
  type TypeReading,
  typeContextOf,
  withoutCratesRoot,
} from "./types"

/** How a callee reads as a target: its segments, and what its receiver starts from. */
export interface CalleeReading {
  readonly segments: readonly string[]
  /** The receiver, or the callee itself, is an expression no name spells. */
  readonly dynamic: boolean
  /** The name the target starts from; null where it starts from an expression or a module path. */
  readonly head: Node | null
  /** The call the callee's receiver is the value of. */
  readonly receiverCall: Node | null
  /** The type the target starts from, where the source says: `self`'s, `Self`'s, a struct literal's. */
  readonly startType: string | null
}

/** A macro's target ends in `!`, which no Symbol's name holds: a macro is no function to resolve. */
export const MACRO_MARK = "!"

/**
 * Whether the node runs a function or a macro: `Some(x)`, `Ok(x)` and `Err(e)` build the
 * prelude's values, and an enum's variant its own, and run nothing.
 */
export function isRecordedCall(node: Node): boolean {
  if (node.type === "macro_invocation") return true
  if (node.type !== "call_expression") return false
  const callee = node.childForFieldName("function")
  if (callee?.type === "identifier") return !PRELUDE_VARIANTS.has(identifierName(callee))
  return !constructsVariant(node)
}

// `Shape::Circle(1.0)` builds a value of the enum, as a struct literal does.
function constructsVariant(call: Node): boolean {
  const segments = pathSegments(call.childForFieldName("function"))
  const [owner, variant] = segments?.slice(-2) ?? []
  return owner !== undefined && variant !== undefined && startsUpper(owner) && startsUpper(variant)
}

const PRELUDE_VARIANTS: ReadonlySet<string> = new Set(["Some", "Ok", "Err"])

export function readCallee(call: Node): CalleeReading | null {
  if (call.type === "macro_invocation") return readMacro(call)
  const callee = call.childForFieldName("function")
  return callee === null ? null : descend(readCalled(callee))
}

// `(self.f)()` calls the value the field holds, which is no method of the type.
function* readCalled(callee: Node): Descent<CalleeReading> {
  const callsField =
    callee.type === "parenthesized_expression" &&
    throughParentheses(callee).type === "field_expression"
  return callsField ? computed() : yield* resultOf(readExpression(callee))
}

function readMacro(call: Node): CalleeReading | null {
  const macro = call.childForFieldName("macro")
  const segments = macro === null ? null : pathSegments(macro)
  const last = segments?.at(-1)
  if (segments === null || last === undefined) return null
  const head = macro?.type === "identifier" ? macro : (leftmostName(macro) ?? null)
  return {
    segments: [...segments.slice(0, -1), `${last}${MACRO_MARK}`],
    dynamic: false,
    head,
    receiverCall: null,
    startType: null,
  }
}

export function callSiteOf(call: Node): CallSiteRef | null {
  const reading = readCallee(call)
  return reading === null ? null : { target: reading.segments.join("."), line: line(call) }
}

const readExpression = walkedOnce(expressionReading)

function* expressionReading(written: Node): Descent<CalleeReading> {
  const node = throughParentheses(written)
  switch (node.type) {
    case "identifier":
      return named(node, [qualifiedHead(node, identifierName(node))])
    case "self":
      return { ...named(node, ["self"]), startType: selfTypeOf(node) }
    case "scoped_identifier":
      return readPath(node)
    case "generic_function": {
      const inner = node.childForFieldName("function")
      return inner === null ? computed() : yield* resultOf(readExpression(inner))
    }
    case "field_expression": {
      const value = node.childForFieldName("value")
      const field = node.childForFieldName("field")
      if (value === null || field === null) return computed()
      const inner = yield* resultOf(readExpression(value))
      const receiver = transparentValueOf(value)
      return {
        ...inner,
        segments: [...inner.segments, identifierName(field)],
        receiverCall: receiver.type === "call_expression" ? heldCall(receiver) : null,
      }
    }
    case "call_expression": {
      const callee = node.childForFieldName("function")
      const inner = callee === null ? computed() : yield* resultOf(readCalled(callee))
      return { ...inner, dynamic: true, receiverCall: null }
    }
    case "try_expression":
    case "await_expression":
    case "reference_expression":
    case "unary_expression": {
      const [inner] = writtenChildren(node).filter((child) => child.type !== "mutable_specifier")
      if (node.type === "unary_expression" && !node.text.startsWith("*")) return computed()
      return inner === undefined ? computed() : yield* resultOf(readExpression(inner))
    }
    case "struct_expression": {
      const type = constructedTypeOf(node)
      return type === null ? computed() : { ...named(null, type.split(".")), startType: type }
    }
    case "index_expression": {
      const [operand] = writtenChildren(node)
      const inner = operand === undefined ? computed() : yield* resultOf(readExpression(operand))
      return {
        ...inner,
        segments: [...inner.segments, COMPUTED_TARGET_SEGMENT],
        dynamic: true,
        receiverCall: null,
      }
    }
    default:
      return computed()
  }
}

// `a::b::f`, `Self::new`, `crate::db::query` and `self::f`, each as the file's module would spell it.
function readPath(node: Node): CalleeReading {
  const segments = pathSegments(node)
  const [head, ...rest] = segments ?? []
  if (segments === null || head === undefined) return computed()
  if (head === "Self") {
    const self = selfTypeOf(node)
    return self === null
      ? named(null, segments)
      : { ...named(null, [self, ...rest]), startType: self }
  }
  if (head === "super" || head === "self") {
    return named(null, placedPath(segments, inlineModulesAround(node)).segments)
  }
  const name = leftmostName(node)
  return named(name, name === null ? segments : [qualifiedHead(name, head), ...rest])
}

function leftmostName(node: Node | null): Node | null {
  let at = node
  while (at?.type === "scoped_identifier") at = at.childForFieldName("path")
  return at?.type === "identifier" ? at : null
}

// An inline module's own item is a Symbol under the module's name: `m.f` for `f` in `mod m`.
function qualifiedHead(node: Node, name: string): string {
  const found = lookupName(scopesOf(node.tree), node, name)
  return found.where === "item" && found.module.path.length > 0
    ? qualifiedIn(found.module, name)
    : name
}

function named(head: Node | null, segments: readonly string[]): CalleeReading {
  return { segments, dynamic: false, head, receiverCall: null, startType: null }
}

function computed(): CalleeReading {
  return {
    segments: [COMPUTED_TARGET_SEGMENT],
    dynamic: true,
    head: null,
    receiverCall: null,
    startType: null,
  }
}

/**
 * The type a value is constructed as: a struct literal's, `User { … }` and `Self { … }`; a tuple
 * struct's the module declares, `Meters(1.0)`; an enum's variant's, `Shape::Circle(1.0)`.
 */
export function constructedTypeOf(node: Node): string | null {
  if (node.type === "call_expression") return constructedByPath(node.childForFieldName("function"))
  if (node.type === "scoped_identifier") return constructedByPath(node, true)
  if (node.type !== "struct_expression") return null
  const name = node.childForFieldName("name")
  const segments = name?.type === "generic_type_with_turbofish" ? null : pathSegments(name)
  if (segments === null || segments.length === 0) return null
  if (segments[0] === "Self") return selfTypeOf(node)
  return namedTypeOf(name, typeContextOf(node))
}

// By the naming every crate follows, an upper-case name constructs: `Meters(1.0)` a tuple struct,
// `Shape::Circle(1.0)` and `Shape::Unit` an enum's variant.
function constructedByPath(path: Node | null, unit = false): string | null {
  const segments = path === null ? null : pathSegments(path)
  if (path === null || segments === null) return null
  const [first, second, ...rest] = segments
  if (first === undefined || rest.length > 0 || !startsUpper(first)) return null
  if (second === undefined) return unit || PRELUDE_VARIANTS.has(first) ? null : first
  if (!startsUpper(second)) return null
  return first === "Self" ? selfTypeOf(path) : first
}

function startsUpper(name: string): boolean {
  return /^\p{Lu}/u.test(name)
}

// What `?`, `.await` and `&` leave of a value: the expression they read through.
function transparentValueOf(written: Node): Node {
  let node = throughParentheses(written)
  for (;;) {
    if (TRANSPARENT.has(node.type)) {
      const [inner] = writtenChildren(node).filter((child) => child.type !== "mutable_specifier")
      if (inner === undefined) return node
      node = throughParentheses(inner)
      continue
    }
    return node
  }
}

const TRANSPARENT: ReadonlySet<string> = new Set([
  "try_expression",
  "await_expression",
  "reference_expression",
])

// The methods that give back what an `Option` or a `Result` holds, or panic.
const UNWRAPPING: ReadonlySet<string> = new Set([
  "unwrap",
  "expect",
  "unwrap_or_default",
  "unwrap_unchecked",
])

/** The call whose value an expression holds, read through `?`, `.await` and `unwrap()`. */
export function heldCall(written: Node): Node | null {
  let node = transparentValueOf(written)
  while (node.type === "call_expression") {
    const callee = node.childForFieldName("function")
    const field = callee?.type === "field_expression" ? callee.childForFieldName("field") : null
    const value = callee?.childForFieldName("value") ?? null
    if (field === null || value === null || !UNWRAPPING.has(identifierName(field))) return node
    const inner = transparentValueOf(value)
    if (inner.type !== "call_expression") return node
    node = inner
  }
  return null
}

/** A function or a method, by the target a call to it there would have. */
export interface NamedFunction extends Readonly<ReceiverReading> {
  readonly target: string
}

/** The function an expression names without calling it, `users::show`; null where no name does. */
export function referredFunction(written: Node): NamedFunction | null {
  const node = throughParentheses(written)
  return NAMES.has(node.type) ? functionNamed(descend(readExpression(node)), node) : null
}

const NAMES: ReadonlySet<string> = new Set(["identifier", "scoped_identifier", "generic_function"])

/** The function or the method a call calls; null where no name says which. */
export function calledFunction(call: Node): NamedFunction | null {
  const isCall = call.type === "call_expression" && isRecordedCall(call)
  const callee = isCall ? readCallee(call) : null
  return callee === null ? null : functionNamed(callee, call)
}

function functionNamed(callee: CalleeReading, at: Node): NamedFunction | null {
  if (callee.dynamic && callee.receiverCall === null) return null
  const { localHead, receiverType, receiverCall } = receiverOf(at, callee, scopesOf(at.tree))
  // Nothing says what a value the code holds is, so the file's namesake of it is another's.
  if (localHead === true && receiverType === undefined && receiverCall === undefined) return null
  return {
    target: callee.segments.join("."),
    ...(receiverType === undefined ? {} : { receiverType }),
    ...(receiverCall === undefined ? {} : { receiverCall }),
  }
}

export function readCall(call: Node): CallCandidate | null {
  const callee = readCallee(call)
  if (callee === null) return null
  const scopes = scopesOf(call.tree)
  const args = argumentsOf(call)
  const objects = args.map(objectOf)
  const awaited = parentThroughParentheses(call)?.type === "await_expression"
  return {
    target: callee.segments.join("."),
    line: line(call),
    argumentCount: args.length,
    inAwait: awaited,
    inNew: false,
    literalArgs: args.map(literalOf),
    ...(objects.some((object) => object !== null) ? { objectArgs: objects } : {}),
    ...(callee.dynamic ? { dynamicReceiver: true } : {}),
    ...receiverOf(call, callee, scopes),
    ...chainedCallsOf(call),
  }
}

/**
 * The function a path names, as a call through it would be read. Null for any other value, a method
 * read off a value being no path, and for a name the function itself binds.
 */
export function readReference(value: Node): PassedReference | null {
  if (!FUNCTION_PATHS.has(value.type)) return null
  const callee = descend(readExpression(value))
  if (callee.dynamic) return null
  const receiver = receiverOf(value, callee, scopesOf(value.tree))
  if (receiver.unboundHead === true || receiver.localHead === true) return null
  return { target: callee.segments.join("."), line: line(value), ...receiver }
}

const FUNCTION_PATHS: ReadonlySet<string> = new Set([
  "generic_function",
  "identifier",
  "scoped_identifier",
])

type ReceiverFields = Pick<
  CallCandidate,
  "receiverType" | "importedReceiver" | "receiverCall" | "unboundHead" | "localHead"
>

function receiverOf(call: Node, callee: CalleeReading, scopes: Scopes): ReceiverFields {
  const inline = callee.receiverCall === null ? null : callSiteOf(callee.receiverCall)
  const member = callee.segments.length > 1
  if (callee.startType !== null) {
    const type = member ? memberTypeOf(callee, scopes, call) : null
    const local = callee.head?.type === "self" ? { localHead: true as const } : {}
    if (type !== null) return { ...local, receiverType: type }
    return inline === null ? local : { ...local, receiverCall: inline }
  }
  const head = callee.head
  if (head === null) return inline === null ? {} : { receiverCall: inline }
  const found = lookupName(scopes, head, identifierName(head))
  // A member of a call's result is read through what the call gives back, not the name it starts from.
  const flags = headFlags(
    found,
    identifierName(head),
    member && inline === null,
    call.type === "macro_invocation",
  )
  const declared = found.where === "local" ? bindingTypeOf(found.binding, head) : null
  const type = member && declared !== null ? fieldChainType(declared, callee, scopes, head) : null
  if (type !== null) return { ...flags, receiverType: type }
  if (inline !== null) return { ...flags, receiverCall: inline }
  const held =
    callee.segments.length === 2 && found.where === "local" ? heldCallOf(found.binding) : null
  const site = held === null ? null : callSiteOf(held)
  return site === null ? flags : { ...flags, receiverCall: site }
}

function headFlags(
  found: NameLookup,
  name: string,
  member: boolean,
  macro: boolean,
): ReceiverFields {
  switch (found.where) {
    case "local":
      return { localHead: true }
    case "import":
      return member ? { importedReceiver: true } : {}
    case "item":
      return {}
    case "unbound":
      // A macro's name is its crate's to export, as the prelude's are: no file declares one.
      return macro || PRELUDE_VALUES.has(name) ? { unboundHead: true } : {}
  }
}

// `self.repo.find()` reads `repo` off the type `self` is; `Self::new()` names the type itself.
function memberTypeOf(callee: CalleeReading, scopes: Scopes, at: Node): string | null {
  const start = callee.startType
  if (start === null) return null
  if (callee.head?.type !== "self") return start
  return fieldChainType(start, callee, scopes, at)
}

function fieldChainType(
  start: string,
  callee: CalleeReading,
  scopes: Scopes,
  at: Node,
): string | null {
  if (callee.segments.length === 2) return start
  const field = callee.segments[1]
  if (callee.segments.length !== 3 || field === undefined) return null
  return fieldTypeOf(scopes, at, start, field)
}

/** The type a name is declared with, or constructed as: a parameter's, a `let`'s, `self`'s. */
function bindingTypeOf(binding: Binding, at: Node): string | null {
  const context = typeContextOf(at)
  if (binding.kind === "self") return context.self
  if (binding.type !== null) return namedTypeOf(binding.type, context)
  const value = binding.value === null ? null : transparentValueOf(binding.value)
  return value === null ? null : constructedTypeOf(value)
}

/** The type a name or a field of one is declared with, or constructed as; null for any other value. */
export function typeOf(written: Node): string | null {
  const node = throughParentheses(written)
  if (node.type === "self") return selfTypeOf(node)
  const scopes = scopesOf(node.tree)
  if (node.type === "identifier") {
    const found = lookupName(scopes, node, identifierName(node))
    return found.where === "local" ? bindingTypeOf(found.binding, node) : null
  }
  const value = node.type === "field_expression" ? node.childForFieldName("value") : null
  const field = node.childForFieldName("field")
  const owner = value === null || value.type === "field_expression" ? null : typeOf(value)
  return owner === null || field === null
    ? null
    : fieldTypeOf(scopes, node, owner, identifierName(field))
}

function heldCallOf(binding: Binding): Node | null {
  if (binding.type !== null || binding.value === null) return null
  return heldCall(binding.value)
}

/** The type the file's struct `owner` declares its field `field` with, read as a receiver's. */
export function fieldTypeOf(scopes: Scopes, at: Node, owner: string, field: string): string | null {
  const declarations = scopes.moduleOf(at).items.get(owner) ?? []
  const [struct, ...more] = declarations
  if (struct?.type !== "struct_item" || more.length > 0) return null
  const list = struct.childForFieldName("body")
  if (list?.type !== "field_declaration_list") return null
  const context: TypeReading = typeContextOf(struct)
  for (const declaration of writtenChildren(list)) {
    if (nameIn(declaration) !== field) continue
    return namedTypeOf(declaration.childForFieldName("type"), context)
  }
  return null
}

function chainedCallsOf(call: Node): Pick<CallCandidate, "chainedCalls"> {
  const names: string[] = []
  for (let link = chainLinkOf(call); link !== null; link = chainLinkOf(link.next)) {
    names.push(link.name)
  }
  return names.length === 0 ? {} : { chainedCalls: names }
}

interface ChainLink {
  readonly name: string
  readonly next: Node
}

const chainLinkOf = oncePerNode((call): ChainLink | null => {
  const member = parentThroughTransparent(call)
  if (member?.type !== "field_expression") return null
  const next = parentThroughParentheses(member)
  const field = member.childForFieldName("field")
  if (next?.type !== "call_expression" || field === null) return null
  if (next.childForFieldName("function")?.id !== member.id) return null
  return { name: identifierName(field), next }
})

function parentThroughTransparent(node: Node): Node | null {
  let parent = parentThroughParentheses(node)
  while (
    parent !== null &&
    (parent.type === "try_expression" || parent.type === "await_expression")
  ) {
    parent = parentThroughParentheses(parent)
  }
  return parent
}

/** What a call or a macro is given, an attribute written on one aside. */
export function argumentsOf(call: Node): Node[] {
  if (call.type === "macro_invocation") return macroArguments(call)
  const list = call.childForFieldName("arguments")
  return list === null ? [] : writtenChildren(list).filter((arg) => arg.type !== "attribute_item")
}

// A macro's input is tokens, not expressions: an argument is a run of them between top-level
// commas, read as a literal where it is one token.
function macroArguments(call: Node): Node[] {
  const tree = writtenChildren(call).find((child) => child.type === "token_tree")
  if (tree === undefined) return []
  const groups: Node[][] = [[]]
  for (const child of tree.children) {
    if (child === null) continue
    if (child.type === ",") groups.push([])
    else if (child.isNamed) groups.at(-1)?.push(child)
  }
  return groups.flatMap((group) => {
    const [only] = group
    return group.length === 0 ? [] : group.length === 1 && only !== undefined ? [only] : [tree]
  })
}

/** A literal's value as a call's argument spells it: a string's or a character's value, a number or a boolean as written. */
export function literalOf(written: Node): string | null {
  const node = throughParentheses(written)
  switch (node.type) {
    case "integer_literal":
    case "float_literal":
    case "boolean_literal":
      return node.text
    case "char_literal":
      return charValueOf(node)
    case "string_literal":
    case "raw_string_literal":
      return stringValueOf(node)
    default:
      return null
  }
}

// A struct literal by the fields it writes; null for one with `..base`, which can hold any field.
function objectOf(written: Node): Readonly<Record<string, string | null>> | null {
  const node = transparentValueOf(written)
  if (node.type !== "struct_expression") return null
  const body = node.childForFieldName("body")
  const fields = body === null ? [] : writtenChildren(body)
  if (fields.length === 0) return null
  const members: Record<string, string | null> = {}
  for (const field of fields) {
    if (field.type === "shorthand_field_initializer") {
      const [name] = writtenChildren(field)
      if (name === undefined) return null
      members[identifierName(name)] = null
      continue
    }
    if (field.type !== "field_initializer") return null
    const name = field.childForFieldName("field")
    const value = field.childForFieldName("value")
    if (name === null || value === null) return null
    members[identifierName(name)] = literalOf(value)
  }
  return members
}

/** The path a callee names through the `use` that binds its head, and the member it calls: `std::process` and `exit`. */
export function importedCalleeOf(call: Node): { path: string; member: string } | null {
  const callee = readCallee(call)
  const head = callee?.head
  if (callee === null || callee === undefined || head === null || head === undefined) return null
  const found = lookupName(scopesOf(call.tree), head, identifierName(head))
  if (found.where !== "import") return null
  const bound = found.binding.path
  // `use std::process::exit as quit` calls `exit` as `quit()`.
  const path =
    callee.segments.length === 1 ? bound.slice(0, -1) : [...bound, ...callee.segments.slice(1, -1)]
  const member = callee.segments.length === 1 ? bound.at(-1) : callee.segments.at(-1)
  return member === undefined ? null : { path: path.join(PATH_SEPARATOR), member }
}

// What a call may read as an exit: the runtime's own, and what a configured plugin declares.
const EXITING_FUNCTIONS: ReadonlySet<string> = new Set([
  "std::process\0exit",
  "std::process\0abort",
])

/** The macros that never return to their caller: each panics. */
export const PANICKING_MACROS: ReadonlySet<string> = new Set([
  "panic",
  "unreachable",
  "todo",
  "unimplemented",
])

/** Whether the call never returns to its caller. */
export function callsExit(call: Node, exitCalls: Pick<VocabRegistry, "isExitCall">): boolean {
  if (call.type === "macro_invocation") return panickingMacro(call) !== null
  if (call.type !== "call_expression") return false
  const callee = readCallee(call)
  if (callee === null) return false
  const [head, ...rest] = callee.segments
  const written = [withoutCratesRoot(head ?? ""), ...rest].join(PATH_SEPARATOR)
  if (written === "std::process::exit" || written === "std::process::abort") return true
  const imported = importedCalleeOf(call)
  if (imported === null) return false
  if (EXITING_FUNCTIONS.has(`${imported.path}\0${imported.member}`)) return true
  return exitCalls.isExitCall(imported.path, imported.member)
}

/** The name a macro is run by, its path aside; null for a call that runs none. */
export function macroNameOf(call: Node): string | null {
  if (call.type !== "macro_invocation") return null
  return pathSegments(call.childForFieldName("macro"))?.at(-1) ?? null
}

/** The name of the panicking macro a call is, or null: `panic!`, `std::panic!` and the rest. */
export function panickingMacro(call: Node): string | null {
  if (call.type !== "macro_invocation") return null
  const segments = pathSegments(call.childForFieldName("macro"))
  const name = segments?.at(-1)
  if (name === undefined || !PANICKING_MACROS.has(name)) return null
  const crate = withoutCratesRoot(segments?.[0] ?? "")
  return segments?.length === 1 || crate === "std" || crate === "core" ? name : null
}

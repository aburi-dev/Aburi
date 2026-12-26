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
  type VocabRegistry,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { declaredNames, expressionsOf, parentThroughParentheses } from "./ast"
import {
  type Binding,
  lookupName,
  type NameLookup,
  type Scopes,
  scopesOf,
  typeParametersAround,
} from "./scopes"
import { stringValueOf } from "./strings"
import { BUILTIN_FUNCTIONS, namedTypeOf, PREDECLARED_TYPES } from "./types"

/** How a callee reads as a target: its segments, and what its receiver starts from. */
export interface CalleeReading {
  readonly segments: readonly string[]
  /** The receiver, or the callee itself, is an expression no name spells. */
  readonly dynamic: boolean
  /** The name the target starts from; null where it starts from an expression. */
  readonly head: Node | null
  /** The call the callee's receiver is written as. */
  readonly receiverCall: Node | null
  /** The type `x.(T).M()` asserts its receiver is. */
  readonly assertedType: Node | null
}

/**
 * Whether the node calls a function: a call that converts to a type, `int(x)`, `(*T)(p)` or `T(x)`
 * for a type the file declares, calls none. `F[int](x)` reads as a conversion to the grammar,
 * which cannot tell an instantiated function from a generic type, and is a call unless the file
 * declares `F` as a type.
 */
export function isRecordedCall(node: Node): boolean {
  if (node.type === "call_expression") {
    const callee = node.childForFieldName("function")
    return callee !== null && !namesType(callee, node)
  }
  if (node.type !== "type_conversion_expression") return false
  const type = node.childForFieldName("type")
  if (type?.type !== "generic_type") return false
  const base = type.childForFieldName("type")
  if (base?.type === "qualified_type") return true
  return base?.type === "type_identifier" && !isTypeName(base.text, node)
}

// A conversion's type in a callee's place: a type literal, `(*T)`, or a name a type declares.
// `(*fp)(x)` calls through a pointer where `fp` names a value; a name the file leaves unbound is
// more often another file's type than a pointer to a function.
function namesType(callee: Node, call: Node): boolean {
  const written = throughParentheses(callee)
  if (TYPE_LITERALS.has(written.type)) return true
  if (written.type === "unary_expression") {
    const operand = written.childForFieldName("operand")
    return written.childForFieldName("operator")?.type === "*" && !namesValue(operand)
  }
  return written.type === "identifier" && isTypeName(written.text, call)
}

/**
 * Whether the expression is a value, which Go can neither convert to nor instantiate: a variable
 * or constant the function or the file declares, a selection off anything but an import, an
 * element of such a value, or a call's result.
 */
function namesValue(written: Node | null): boolean {
  let node = written === null ? null : throughParentheses(written)
  while (node?.type === "index_expression" || node?.type === "generic_type") {
    const indexed = node.childForFieldName(node.type === "generic_type" ? "type" : "operand")
    node = indexed === null ? null : throughParentheses(indexed)
  }
  switch (node?.type) {
    case "identifier":
    case "package_identifier":
    case "type_identifier": {
      const found = lookupName(scopesOf(node.tree), node, node.text)
      return found.where === "unbound" ? PREDECLARED_VALUES.has(node.text) : declaresValue(found)
    }
    case "qualified_type":
      return !bindsImport(node.childForFieldName("package"))
    case "selector_expression":
      return !bindsImport(node.childForFieldName("operand"))
    case "call_expression":
      return true
    default:
      return false
  }
}

function declaresValue(found: NameLookup): boolean {
  switch (found.where) {
    case "local":
      return found.binding.kind !== "type"
    case "file":
      return found.declarations.some(
        (declaration) => declaration.type === "var_spec" || declaration.type === "const_spec",
      )
    default:
      return false
  }
}

function bindsImport(written: Node | null): boolean {
  const node = written === null ? null : throughParentheses(written)
  if (node?.type !== "identifier" && node?.type !== "package_identifier") return false
  return lookupName(scopesOf(node.tree), node, node.text).where === "import"
}

// The grammar reads an index by a name, `fns[i](x)`, as an instantiation, `F[T](x)`; Go
// instantiates nothing with a value, so a callee written with type arguments is an element where
// one of them is a value or its base can only be indexed.
function indexesValue(call: Node, callee: Node): boolean {
  const typed = call.type === "type_conversion_expression" ? call.childForFieldName("type") : call
  const list = typed?.childForFieldName("type_arguments") ?? null
  if (list === null) return false
  return onlyIndexed(callee) || writtenChildren(list).flatMap(writtenChildren).some(namesValue)
}

/**
 * Whether what is written before a `[` holds elements rather than being generic. Go instantiates
 * no variable or constant, but a selection off one, `c.Get`, may be a generic method as well as a
 * field: it is a field where the file declares the struct with one of that name.
 */
function onlyIndexed(base: Node): boolean {
  const written = throughParentheses(base)
  const selection = SELECTIONS.get(written.type)
  if (selection === undefined) return namesValue(written)
  const owner = written.childForFieldName(selection.owner)
  const member = written.childForFieldName(selection.member)
  const head = owner === null ? null : throughParentheses(owner)
  if (member === null || (head?.type !== "identifier" && head?.type !== "package_identifier")) {
    return false
  }
  const scopes = scopesOf(head.tree)
  const typeParameters = typeParametersAround(scopes, head)
  const type = declaredTypeOf(lookupName(scopes, head, head.text), head.text, typeParameters)
  return type !== null && fieldDeclarationOf(scopes, type, member.text, typeParameters) !== null
}

// What the grammar reads `c.Get` as before type arguments, and as an operand.
const SELECTIONS: ReadonlyMap<string, { readonly owner: string; readonly member: string }> =
  new Map([
    ["qualified_type", { owner: "package", member: "name" }],
    ["selector_expression", { owner: "operand", member: "field" }],
  ])

/**
 * The function `New[int]()` instantiates, which the grammar reads as an element called where the
 * call is handed no argument or several. An index that is a value is an element's.
 */
function instantiated(callee: Node): Node | null {
  const written = throughParentheses(callee)
  if (written.type !== "index_expression") return null
  const operand = written.childForFieldName("operand")
  const index = written.childForFieldName("index")
  if (operand === null || index === null) return null
  const base = throughParentheses(operand).type
  const named = base === "identifier" || base === "selector_expression"
  return named && !onlyIndexed(operand) && mayNameType(index) ? operand : null
}

function mayNameType(written: Node): boolean {
  let node = throughParentheses(written)
  while (node.type === "unary_expression" && node.childForFieldName("operator")?.type === "*") {
    const operand = node.childForFieldName("operand")
    if (operand === null) return false
    node = throughParentheses(operand)
  }
  const named = node.type === "identifier" || node.type === "selector_expression"
  return named && !namesValue(node)
}

/** What the builtin `new` is given: the `T` of `new(T)`, or the value of `new(v)`. */
function allocatedBy(call: Node): Node | null {
  const callee = call.childForFieldName("function")
  if (call.type !== "call_expression" || callee?.type !== "identifier") return null
  if (callee.text !== "new") return null
  if (lookupName(scopesOf(call.tree), callee, callee.text).where !== "unbound") return null
  const [only, ...more] = writtenChildren(call.childForFieldName("arguments") ?? call)
  return only === undefined || more.length > 0 ? null : throughParentheses(only)
}

/** The call whose result a value is, `open()` and the copy `new(open())` alike. */
export function callHeldBy(value: Node): Node | null {
  const written = throughParentheses(value)
  const held = allocatedBy(written) ?? written
  return isRecordedCall(held) && allocatedBy(held) === null ? held : null
}

/** The type a value is constructed as: `T{…}`, `&T{…}`, `new(T)` and `new(T{…})` construct `T`. */
export function constructedTypeOf(value: Node, typeParameters: ReadonlySet<string>): string | null {
  const allocated = allocatedBy(value)
  if (allocated !== null) {
    if (allocated.type === "composite_literal") return literalTypeOf(allocated, typeParameters)
    // A package an import binds under another name than its path gives reads as no import's.
    const head = allocated.type === "qualified_type" ? allocated.child(0) : allocated
    return namesValue(head) ? null : namedTypeOf(allocated, typeParameters)
  }
  const addressed =
    value.type === "unary_expression" && value.childForFieldName("operator")?.type === "&"
  return literalTypeOf(addressed ? value.childForFieldName("operand") : value, typeParameters)
}

function literalTypeOf(value: Node | null, typeParameters: ReadonlySet<string>): string | null {
  if (value?.type !== "composite_literal") return null
  return namedTypeOf(value.childForFieldName("type"), typeParameters)
}

const TYPE_LITERALS: ReadonlySet<string> = new Set([
  "pointer_type",
  "slice_type",
  "array_type",
  "map_type",
  "channel_type",
  "function_type",
  "interface_type",
  "struct_type",
  "generic_type",
  "parenthesized_type",
])

function isTypeName(name: string, at: Node): boolean {
  const scopes = scopesOf(at.tree)
  const found = lookupName(scopes, at, name)
  switch (found.where) {
    case "local":
      return found.binding.kind === "type"
    case "file":
      return found.declarations.some(
        (declaration) => declaration.type === "type_spec" || declaration.type === "type_alias",
      )
    case "import":
      return false
    case "unbound":
      return PREDECLARED_TYPES.has(name)
  }
}

function calleeOf(call: Node): Node | null {
  return call.type === "type_conversion_expression"
    ? (call.childForFieldName("type")?.childForFieldName("type") ?? null)
    : call.childForFieldName("function")
}

export function readCallee(call: Node): CalleeReading | null {
  return descend(calleeReading(call))
}

function* calleeReading(call: Node): Descent<CalleeReading | null> {
  const callee = calleeOf(call)
  if (callee === null) return null
  const reading = yield* resultOf(readExpression(instantiated(callee) ?? callee))
  return indexesValue(call, callee) ? indexed(reading) : reading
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
    case "type_identifier":
    case "field_identifier":
      return named(node)
    case "qualified_type":
      return qualified(node)
    case "selector_expression": {
      const operand = node.childForFieldName("operand")
      const field = node.childForFieldName("field")
      if (operand === null || field === null) return computed()
      const inner = yield* resultOf(readExpression(operand))
      const written = throughParentheses(operand)
      const receiver = allocatedBy(written) ?? written
      return {
        ...inner,
        segments: [...inner.segments, field.text],
        receiverCall: callHeldBy(operand),
        assertedType:
          receiver.type === "type_assertion_expression" ? receiver.childForFieldName("type") : null,
      }
    }
    case "call_expression":
    case "type_conversion_expression": {
      if (!isRecordedCall(node)) return computed()
      const allocated = allocatedBy(node)
      if (allocated !== null) return yield* resultOf(readExpression(allocated))
      const inner = (yield* resultOf(calleeReading(node))) ?? computed()
      return { ...inner, dynamic: true, receiverCall: null, assertedType: null }
    }
    case "type_assertion_expression": {
      const operand = node.childForFieldName("operand")
      return operand === null ? computed() : yield* resultOf(readExpression(operand))
    }
    case "generic_type":
      return constructed(node)
    case "composite_literal":
      return constructed(node.childForFieldName("type"))
    case "unary_expression": {
      const operand = node.childForFieldName("operand")
      return node.childForFieldName("operator")?.type === "&" &&
        operand?.type === "composite_literal"
        ? constructed(operand.childForFieldName("type"))
        : computed()
    }
    case "index_expression": {
      const operand = node.childForFieldName("operand")
      return indexed(operand === null ? computed() : yield* resultOf(readExpression(operand)))
    }
    default:
      return computed()
  }
}

function indexed(inner: CalleeReading): CalleeReading {
  return {
    ...inner,
    segments: [...inner.segments, COMPUTED_TARGET_SEGMENT],
    dynamic: true,
    receiverCall: null,
    assertedType: null,
  }
}

// `T{…}.M()` calls the method of the type it constructs, as `T.M` names it.
function constructed(type: Node | null): CalleeReading {
  let written = type
  while (written?.type === "generic_type") written = written.childForFieldName("type")
  switch (written?.type) {
    case "type_identifier":
      return named(written)
    case "qualified_type":
      return qualified(written)
    default:
      return computed()
  }
}

function qualified(type: Node): CalleeReading {
  const pkg = type.childForFieldName("package")
  const name = type.childForFieldName("name")
  if (pkg === null || name === null) return computed()
  return { ...named(pkg), segments: [pkg.text, name.text] }
}

function named(node: Node): CalleeReading {
  return {
    segments: [node.text],
    dynamic: false,
    head: node,
    receiverCall: null,
    assertedType: null,
  }
}

function computed(): CalleeReading {
  return {
    segments: [COMPUTED_TARGET_SEGMENT],
    dynamic: true,
    head: null,
    receiverCall: null,
    assertedType: null,
  }
}

export function readCall(call: Node): CallCandidate | null {
  const callee = readCallee(call)
  if (callee === null) return null
  const scopes = scopesOf(call.tree)
  const args = argumentsOf(call)
  const objects = args.map(objectOf)
  return {
    target: callee.segments.join("."),
    line: line(call),
    argumentCount: args.length,
    inAwait: false,
    inNew: false,
    literalArgs: args.map(literalOf),
    ...(objects.some((object) => object !== null) ? { objectArgs: objects } : {}),
    ...(callee.dynamic ? { dynamicReceiver: true } : {}),
    ...receiverOf(call, callee, scopes),
    ...chainedCallsOf(call),
  }
}

type ReceiverFields = Pick<
  CallCandidate,
  "receiverType" | "importedReceiver" | "receiverCall" | "unboundHead" | "localHead"
>

function receiverOf(call: Node, callee: CalleeReading, scopes: Scopes): ReceiverFields {
  const typeParameters = typeParametersAround(scopes, call)
  const asserted =
    callee.assertedType === null ? null : namedTypeOf(callee.assertedType, typeParameters)
  const head = callee.head
  const inline = callee.receiverCall === null ? null : callSiteOf(callee.receiverCall)
  if (head === null) return inline === null ? {} : { receiverCall: inline }
  const found = lookupName(scopes, head, head.text)
  // A member of a call's result is read through what the call gives back, not the name it starts from.
  const flags = headFlags(found, head.text, callee.segments.length > 1 && inline === null)
  const type = asserted ?? receiverTypeOf(found, callee.segments, scopes, typeParameters)
  if (type !== null) return { ...flags, receiverType: type }
  if (inline !== null) return { ...flags, receiverCall: inline }
  const held = callee.segments.length === 2 ? heldCallOf(found) : null
  const site = held === null ? null : callSiteOf(held)
  return site === null ? flags : { ...flags, receiverCall: site }
}

const PREDECLARED_VALUES: ReadonlySet<string> = new Set(["true", "false", "nil", "iota"])

function headFlags(found: NameLookup, name: string, member: boolean): ReceiverFields {
  switch (found.where) {
    case "local":
      return { localHead: true }
    case "import":
      return member ? { importedReceiver: true } : {}
    case "file":
      return {}
    case "unbound":
      // A name no declaration of this file binds may be another file's of the package.
      return BUILTIN_FUNCTIONS.has(name) ||
        PREDECLARED_TYPES.has(name) ||
        PREDECLARED_VALUES.has(name)
        ? { unboundHead: true }
        : {}
  }
}

function receiverTypeOf(
  found: NameLookup,
  segments: readonly string[],
  scopes: Scopes,
  typeParameters: ReadonlySet<string>,
): string | null {
  const [head] = segments
  const declared = head === undefined ? null : declaredTypeOf(found, head, typeParameters)
  if (declared === null) return null
  if (segments.length === 2) return declared
  const field = segments[1]
  if (segments.length !== 3 || field === undefined) return null
  return fieldTypeOf(scopes, declared, field, typeParameters)
}

/** The type a name is declared with, or constructed as: a parameter's, a variable's, a receiver's. */
function declaredTypeOf(
  found: NameLookup,
  name: string,
  typeParameters: ReadonlySet<string>,
): string | null {
  if (found.where === "local") return bindingTypeOf(found.binding, typeParameters)
  if (found.where !== "file") return null
  const [only, ...more] = found.declarations
  if (only?.type !== "var_spec" || more.length > 0) return null
  return bindingTypeOf(specBinding(only, name), typeParameters)
}

function bindingTypeOf(binding: Binding, typeParameters: ReadonlySet<string>): string | null {
  if (binding.variadic || binding.kind === "type") return null
  if (binding.type !== null) return namedTypeOf(binding.type, typeParameters)
  const value = binding.value === null ? null : throughParentheses(binding.value)
  return value === null ? null : constructedTypeOf(value, typeParameters)
}

// A package-level `var` read as a binding: its type, and its value where it assigns one per name.
function specBinding(spec: Node, name: string): Binding {
  const names = declaredNames(spec)
  const values = expressionsOf(spec.childForFieldName("value"))
  const index = names.findIndex((declared) => declared.text === name)
  return {
    name,
    kind: "var",
    visibleFrom: 0,
    type: spec.childForFieldName("type"),
    value: values.length === names.length ? (values[index] ?? null) : null,
    resultOf: null,
    variadic: false,
  }
}

/** The type the file's struct `owner` declares its field `field` with, an embedded one by its type's name. */
export function fieldTypeOf(
  scopes: Scopes,
  owner: string,
  field: string,
  typeParameters: ReadonlySet<string> = new Set(),
): string | null {
  const declaration = fieldDeclarationOf(scopes, owner, field, typeParameters)
  return namedTypeOf(declaration?.childForFieldName("type") ?? null, typeParameters)
}

function fieldDeclarationOf(
  scopes: Scopes,
  owner: string,
  field: string,
  typeParameters: ReadonlySet<string>,
): Node | null {
  const struct = scopes.file.types.get(owner)?.childForFieldName("type")
  if (struct?.type !== "struct_type") return null
  const list = writtenChildren(struct).find((child) => child.type === "field_declaration_list")
  const declaration = (list === undefined ? [] : writtenChildren(list)).find((written) => {
    if (written.type !== "field_declaration") return false
    const names = declaredNames(written).map((name) => name.text)
    if (names.length > 0) return names.includes(field)
    const embedded = namedTypeOf(written.childForFieldName("type"), typeParameters)
    return embedded?.split(".").at(-1) === field
  })
  return declaration ?? null
}

function heldCallOf(found: NameLookup): Node | null {
  if (found.where !== "local") return null
  const { binding } = found
  if (binding.resultOf !== null) return binding.resultOf.index === 0 ? binding.resultOf.call : null
  return binding.value === null ? null : callHeldBy(binding.value)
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
  const member = parentThroughParentheses(call)
  if (member?.type !== "selector_expression") return null
  const operand = member.childForFieldName("operand")
  if (operand === null || throughParentheses(operand).id !== call.id) return null
  const next = parentThroughParentheses(member)
  const callee = next?.childForFieldName("function")
  const field = member.childForFieldName("field")
  if (next?.type !== "call_expression" || callee === null || callee === undefined) return null
  if (field === null || throughParentheses(callee).id !== member.id) return null
  return { name: field.text, next }
})

function argumentsOf(call: Node): Node[] {
  if (call.type === "type_conversion_expression") {
    const operand = call.childForFieldName("operand")
    return operand === null ? [] : [operand]
  }
  const list = call.childForFieldName("arguments")
  return list === null ? [] : writtenChildren(list)
}

/** A literal's value as a call's argument spells it: a string's value, a number or a constant as written. */
export function literalOf(written: Node): string | null {
  const node = throughParentheses(written)
  switch (node.type) {
    case "int_literal":
    case "float_literal":
    case "imaginary_literal":
    case "rune_literal":
    case "true":
    case "false":
    case "nil":
      return node.text
    case "interpreted_string_literal":
    case "raw_string_literal":
      return stringValueOf(node)
    default:
      return null
  }
}

// A struct or map literal written with keys, by the name each key spells; `&T{…}` as `T{…}`.
// Null for one with an element written without a key, which a lookup by name cannot read.
function objectOf(written: Node): Readonly<Record<string, string | null>> | null {
  let node = throughParentheses(written)
  if (node.type === "unary_expression" && node.childForFieldName("operator")?.type === "&") {
    node = node.childForFieldName("operand") ?? node
  }
  if (node.type !== "composite_literal") return null
  const body = node.childForFieldName("body")
  const elements = body === null ? [] : writtenChildren(body)
  if (elements.length === 0) return null
  const members: Record<string, string | null> = {}
  for (const element of elements) {
    if (element.type !== "keyed_element") return null
    const [key, value] = writtenChildren(element)
    const name = key === undefined ? null : keyName(key)
    if (name === null || value === undefined) return null
    const [held] = writtenChildren(value)
    members[name] = held === undefined ? null : literalOf(held)
  }
  return members
}

function keyName(key: Node): string | null {
  const [written] = key.type === "literal_element" ? writtenChildren(key) : [key]
  if (written === undefined) return null
  if (written.type === "identifier" || written.type === "field_identifier") return written.text
  return literalOf(written)
}

/** The package path and member a callee reads through the import that binds its head, or null. */
export function importedCalleeOf(call: Node): { path: string; member: string } | null {
  const callee = readCallee(call)
  const head = callee?.head
  if (callee === null || callee === undefined || head === null || head === undefined) return null
  if (callee.segments.length !== 2) return null
  const found = lookupName(scopesOf(call.tree), head, head.text)
  const member = callee.segments[1]
  if (found.where !== "import" || member === undefined) return null
  return { path: found.spec.path, member }
}

// What a call may read as an exit: the runtime's own, and what a configured plugin declares.
const EXITING_IMPORTS: ReadonlySet<string> = new Set([
  "os\0Exit",
  "log\0Fatal",
  "log\0Fatalf",
  "log\0Fatalln",
  "log\0Panic",
  "log\0Panicf",
  "log\0Panicln",
  "runtime\0Goexit",
])

// A test's `t.Fatal(…)` stops its goroutine through `runtime.Goexit`.
const TESTING_TYPES: ReadonlySet<string> = new Set(["T", "B", "F", "TB"])
const EXITING_TEST_METHODS: ReadonlySet<string> = new Set([
  "Fatal",
  "Fatalf",
  "FailNow",
  "Skip",
  "Skipf",
  "SkipNow",
])

/** Whether the call never returns to its caller. */
export function callsExit(call: Node, exitCalls: Pick<VocabRegistry, "isExitCall">): boolean {
  if (!isRecordedCall(call)) return false
  const callee = readCallee(call)
  const head = callee?.head
  if (callee === null || callee === undefined || head === null || head === undefined) return false
  const scopes = scopesOf(call.tree)
  const found = lookupName(scopes, head, head.text)
  if (callee.segments.length === 1) return head.text === "panic" && found.where === "unbound"
  const imported = importedCalleeOf(call)
  if (imported !== null) {
    if (EXITING_IMPORTS.has(`${imported.path}\0${imported.member}`)) return true
    return exitCalls.isExitCall(imported.path, imported.member)
  }
  return callee.segments.length === 2 && stopsTest(found, callee.segments[1] ?? "", scopes)
}

function stopsTest(found: NameLookup, member: string, scopes: Scopes): boolean {
  if (!EXITING_TEST_METHODS.has(member) || found.where !== "local") return false
  const type = bindingTypeOf(found.binding, new Set())
  const [pkg, name, ...rest] = type?.split(".") ?? []
  if (pkg === undefined || name === undefined || rest.length > 0) return false
  return scopes.file.imports.get(pkg)?.path === "testing" && TESTING_TYPES.has(name)
}

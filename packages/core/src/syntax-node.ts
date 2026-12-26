import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import { DEFAULT_EXPORT_QNAME } from "./id"

export interface SyntaxNode extends ChainNode<SyntaxNode> {
  readonly text: string
  /** `row` is 0-based, as tree-sitter counts it. */
  readonly startPosition: { readonly row: number }
}

interface ValueNode<N> {
  readonly type: string
  readonly namedChildren: readonly (N | null)[]
}

interface ChainNode<N> extends ValueNode<N> {
  readonly children: readonly (N | null)[]
  childForFieldName(name: string): N | null
}

export function asSyntaxNode(value: unknown): SyntaxNode | null {
  if (value === null || typeof value !== "object") return null
  // Tree-sitter builds a node's text and its lists of children on each read, which for a module is
  // the whole file, so these are looked for and not read.
  if (!("text" in value && "children" in value && "namedChildren" in value)) return null
  const candidate = value as Partial<SyntaxNode>
  if (typeof candidate.type !== "string") return null
  if (typeof candidate.childForFieldName !== "function") return null
  if (typeof candidate.startPosition?.row !== "number") return null
  return candidate as SyntaxNode
}

/**
 * The root node of a tree a tree-sitter grammar parsed, which is what a language plugin built on
 * one hands the core as its tree; null for any other value.
 */
export function syntaxTreeRoot(tree: unknown): SyntaxNode | null {
  if (tree === null || typeof tree !== "object" || !("rootNode" in tree)) return null
  return asSyntaxNode(tree.rootNode)
}

/** A node's named children as written, comments left out. */
export function writtenChildren<N extends ValueNode<N>>(node: N | null): N[] {
  if (node === null) return []
  return node.namedChildren.filter(
    (child): child is N => child !== null && child.type !== "comment",
  )
}

export function findNamedChildOfType(node: SyntaxNode, typeName: string): SyntaxNode | null {
  for (const child of node.namedChildren) {
    if (child !== null && child.type === typeName) return child
  }
  return null
}

export function declaratorValue(statement: SyntaxNode, name: string): SyntaxNode | null {
  if (statement.type === "export_statement") {
    const value = name === DEFAULT_EXPORT_QNAME ? statement.childForFieldName("value") : null
    return value === null ? null : unwrapValue(value)
  }
  for (const child of statement.namedChildren) {
    if (child === null || child.type !== "variable_declarator") continue
    const declared = child.childForFieldName("name")
    if (declared === null || declared.type !== "identifier" || declared.text !== name) continue
    const value = child.childForFieldName("value")
    return value === null ? null : assignedValue(value)
  }
  return null
}

/** What `x = y = value` leaves in `x`: the last value, read through the assignments and the wrappers. */
function assignedValue(initializer: SyntaxNode): SyntaxNode {
  let value = unwrapValue(initializer)
  while (value.type === "assignment_expression") {
    const right = value.childForFieldName("right")
    if (right === null) break
    value = unwrapValue(right)
  }
  return value
}

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
  "function_declaration",
  "function_expression",
  "arrow_function",
])

/** The function a Symbol named `name` declares, given the node the language plugin hands over for it. */
export function declaredFunction(node: SyntaxNode, name: string): SyntaxNode | null {
  const declaration =
    node.type === "export_statement" ? (node.childForFieldName("declaration") ?? node) : node
  if (FUNCTION_TYPES.has(declaration.type)) return declaration
  const value = declaratorValue(declaration, name)
  return value !== null && FUNCTION_TYPES.has(value.type) ? value : null
}

/** The node types {@link unwrapValue} reads a value through to the expression each wraps. */
// lang-typescript names Symbols through this reader too, so a framework's role and the Symbol's name
// read the same initializer. `<T>x` is left out because Symbol naming does not read through it.
export const VALUE_WRAPPER_TYPES: ReadonlySet<string> = new Set([
  "parenthesized_expression",
  "as_expression",
  "satisfies_expression",
  "non_null_expression",
])

export function unwrapValue<N extends ValueNode<N>>(node: N): N {
  let cursor = node
  while (VALUE_WRAPPER_TYPES.has(cursor.type)) {
    const inner = cursor.namedChildren.find((child) => child !== null && child.type !== "comment")
    if (inner === undefined || inner === null) return cursor
    cursor = inner
  }
  return cursor
}

/**
 * `root` and every named node below it, in the order the source writes them, however deep they
 * nest. What is below a node `enters` refuses is passed over.
 */
export function* walkNodes(
  root: SyntaxNode,
  enters: (node: SyntaxNode) => boolean = () => true,
): Generator<SyntaxNode, void, void> {
  const unread: SyntaxNode[] = [root]
  for (let node = unread.pop(); node !== undefined; node = unread.pop()) {
    yield node
    if (!enters(node)) continue
    for (let at = node.namedChildren.length - 1; at >= 0; at--) {
      const child = node.namedChildren[at]
      if (child != null) unread.push(child)
    }
  }
}

export function findFirstDescendantOfType(node: SyntaxNode, typeName: string): SyntaxNode | null {
  for (const descendant of walkNodes(node)) {
    if (descendant.type === typeName) return descendant
  }
  return null
}

/**
 * The node types the TypeScript grammar binds to the callee alone when they are written before a
 * call with type arguments, `(await f)<T>()`, where TypeScript reads them around the call.
 */
export const TYPED_CALLEE_PREFIX_TYPES: ReadonlySet<string> = new Set([
  "await_expression",
  "unary_expression",
  "update_expression",
])

const UPDATE_OPERATORS: ReadonlySet<string> = new Set(["++", "--"])

/** The outermost `await` or prefix operator the grammar bound to the callee of a typed call. */
export function prefixBoundToCallee<N extends ChainNode<N>>(call: N): N | null {
  if (call.type !== "call_expression" || call.childForFieldName("type_arguments") === null) {
    return null
  }
  const callee = call.childForFieldName("function")
  return callee !== null && prefixOperand(callee) !== null ? callee : null
}

/** What an `await` or a prefix operator applies to; null for any other node. */
export function prefixOperand<N extends ChainNode<N>>(prefix: N): N | null {
  switch (prefix.type) {
    case "await_expression":
      return writtenChildren(prefix)[0] ?? null
    case "unary_expression":
      return prefix.childForFieldName("argument")
    case "update_expression":
      // The grammar binds `a++` to a typed callee too, which TypeScript does not read as a call.
      return UPDATE_OPERATORS.has(prefix.children[0]?.type ?? "")
        ? prefix.childForFieldName("argument")
        : null
    default:
      return null
  }
}

/** What a call calls, read past any `await` or prefix operator the grammar bound to its callee. */
export function calledNode<N extends ChainNode<N>>(call: N): N | null {
  let callee = call.childForFieldName("function")
  if (prefixBoundToCallee(call) === null) return callee
  for (let operand = callee; operand !== null; operand = prefixOperand(operand)) callee = operand
  return callee
}

export function calleeText(callNode: SyntaxNode): string | null {
  const callee = calledNode(callNode)
  if (callee === null) return null
  return callee.text.length > 0 ? callee.text : null
}

export function calleeLeaf(callee: string): string {
  const dot = callee.lastIndexOf(".")
  return dot < 0 ? callee : callee.slice(dot + 1)
}

export interface CalleeName {
  readonly name: string
  readonly leaf: string
}

export function calleeName(callNode: SyntaxNode): CalleeName | null {
  const callee = calledNode(callNode)
  if (callee === null) return null
  if (callee.type === "identifier") {
    return callee.text.length > 0 ? { name: callee.text, leaf: callee.text } : null
  }
  if (callee.type !== "member_expression") return null
  const object = callee.childForFieldName("object")
  const leaf = callee.childForFieldName("property")?.text ?? ""
  if (object === null || leaf.length === 0) return null
  return { name: `${rootName(walkReceiverChain(object).root)}.${leaf}`, leaf }
}

export interface ReceiverChain {
  /** Each property read and method called on the way down to the root, outermost first. */
  readonly path: readonly string[]
  /** The name the chain starts from, as `calleeName` names it. */
  readonly root: string
}

/** The receiver `calleeName` names, read step for step as it reads it. */
export function receiverChain(node: SyntaxNode): ReceiverChain {
  const { steps, root } = walkReceiverChain(node)
  const path = steps.flatMap((step) => {
    if (step.type !== "member_expression") return []
    const property = step.childForFieldName("property")?.text ?? ""
    return property.length > 0 ? [property] : []
  })
  return { path, root: rootName(root) }
}

export interface ReceiverChainWalk<N> {
  /** Each call, member access and index passed on the way down to the root, outermost first. */
  readonly steps: readonly N[]
  /** The node the chain starts from. */
  readonly root: N
}

/**
 * The walk down a receiver chain, through `unwrapValue`'s wrappers. A registration's receiver and
 * the calls it chains are read off this walk, so a framework's name for a registration and the
 * `call-statement:` entry cannot drift.
 */
export function walkReceiverChain<N extends ChainNode<N>>(node: N): ReceiverChainWalk<N> {
  const steps: N[] = []
  let cursor = unwrapValue(node)
  for (let next = chainStep(cursor); next !== null; next = chainStep(cursor)) {
    steps.push(cursor)
    cursor = unwrapValue(next)
  }
  return { steps, root: cursor }
}

const STATEMENT_TYPES: ReadonlySet<string> = new Set(["expression_statement", "return_statement"])

/**
 * The call a statement makes, or a concise arrow's body in place of one, read through `await`,
 * `void`, a `return` and `unwrapValue`'s wrappers; null where it makes none of its own.
 */
export function statementCall(statement: SyntaxNode): SyntaxNode | null {
  const expression = STATEMENT_TYPES.has(statement.type) ? writtenChildren(statement)[0] : statement
  if (expression === undefined) return null
  const value = unwrapValue(expression)
  const operand = awaitedOrVoided(value)
  const made = operand === null ? value : unwrapValue(operand)
  return made.type === "call_expression" ? made : null
}

function awaitedOrVoided(value: SyntaxNode): SyntaxNode | null {
  if (value.type === "await_expression") return writtenChildren(value)[0] ?? null
  if (value.type !== "unary_expression") return null
  return value.childForFieldName("operator")?.type === "void"
    ? value.childForFieldName("argument")
    : null
}

/** The calls a chain passes, outermost first, starting with the call itself. */
export function chainCalls<N extends ChainNode<N>>(node: N): readonly N[] {
  const { steps, root } = walkReceiverChain(node)
  return [...steps, root].filter((step) => step.type === "call_expression")
}

const NAMED_ROOT_TYPES: ReadonlySet<string> = new Set(["identifier", "this"])

// Any other root's text would carry its line breaks and comments into the name.
function rootName(root: SyntaxNode): string {
  return NAMED_ROOT_TYPES.has(root.type) && root.text.length > 0
    ? root.text
    : COMPUTED_TARGET_SEGMENT
}

function chainStep<N extends ChainNode<N>>(node: N): N | null {
  if (node.type === "call_expression") return calledNode(node)
  if (node.type === "member_expression" || node.type === "subscript_expression") {
    return node.childForFieldName("object")
  }
  return null
}

export function anyCallCalleeMatches(
  node: SyntaxNode,
  predicate: (leaf: string) => boolean,
): boolean {
  for (const descendant of walkNodes(node)) {
    if (descendant.type !== "call_expression") continue
    const callee = calleeName(descendant)
    if (callee !== null && predicate(callee.leaf)) return true
  }
  return false
}

/** The node `node` is written in; null at the root of its tree. */
export function parentNode(node: SyntaxNode): SyntaxNode | null {
  return "parent" in node ? asSyntaxNode(node.parent) : null
}

/** The `const`, `let` and `var` statements of a module's top level, exported or not. */
export function* topLevelDeclarations(program: SyntaxNode): Generator<SyntaxNode> {
  for (const statement of writtenChildren(program)) {
    const declaration =
      statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
    if (
      declaration?.type === "lexical_declaration" ||
      declaration?.type === "variable_declaration"
    ) {
      yield declaration
    }
  }
}

/** The value a top-level `const`, `let` or `var` named `name` is declared with, exported or not. */
export function topLevelValue(program: SyntaxNode, name: string): SyntaxNode | null {
  for (const declaration of topLevelDeclarations(program)) {
    for (const declarator of writtenChildren(declaration)) {
      if (declarator.type !== "variable_declarator") continue
      if (declarator.childForFieldName("name")?.text !== name) continue
      return declarator.childForFieldName("value")
    }
  }
  return null
}

/** The root of the tree `node` is written in: the module, for a node of a parsed file. */
export function moduleRoot(node: SyntaxNode): SyntaxNode {
  let cursor = node
  for (let parent = parentNode(cursor); parent !== null; parent = parentNode(cursor)) {
    cursor = parent
  }
  return cursor
}

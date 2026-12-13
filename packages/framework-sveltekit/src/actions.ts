import {
  asSyntaxNode,
  declaratorValue,
  middlewareNames,
  moduleExportNames,
  moduleRoot,
  propertyKeyName,
  referenceCalls,
  type SyntaxNode,
  topLevelValue,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import {
  COMPUTED_TARGET_SEGMENT,
  type FrameworkCall,
  type FrameworkClassifyContext,
  type OpaqueAstNode,
  type SymbolCandidate,
} from "@aburi/types"

/** The form actions an `actions` object names, in the order it writes them, and the functions it hands over by name. */
export interface ActionsObject {
  readonly names: readonly string[]
  readonly calls: readonly FrameworkCall[]
}

const UNREAD: ActionsObject = { names: [], calls: [] }

/**
 * The actions `symbol`'s value names, followed through the module's bindings: `actions = acts`
 * reads the object `acts` holds, and a spread of an object the module declares reads its members.
 */
export function readActionsObject(symbol: SymbolCandidate<OpaqueAstNode>): ActionsObject {
  const statement = asSyntaxNode(symbol.fullNode)
  const value = statement === null ? null : declaratorValue(statement, symbol.name)
  if (statement === null || value === null) return UNREAD
  const program = moduleRoot(statement)
  const written = unwrapValue(value)
  const following = new Set([symbol.name])
  if (written.type === "object") return membersOf(written, program, following)
  const bound = boundObject(written, program, following)
  if (bound === null) return UNREAD
  const read = membersOf(bound.object, program, bound.following)
  return { names: read.names, calls: [...referenceCalls([written]), ...read.calls] }
}

interface BoundObject {
  readonly object: SyntaxNode
  /** The names followed to reach it, which a binding that refers back to one does not follow again. */
  readonly following: ReadonlySet<string>
}

/** The object a name the module binds holds, followed through further names; null for any other value. */
function boundObject(
  value: SyntaxNode,
  program: SyntaxNode,
  following: ReadonlySet<string>,
): BoundObject | null {
  if (value.type !== "identifier" || following.has(value.text)) return null
  const bound = topLevelValue(program, value.text)
  if (bound === null) return null
  const through = new Set([...following, value.text])
  const written = unwrapValue(bound)
  return written.type === "object"
    ? { object: written, following: through }
    : boundObject(written, program, through)
}

function membersOf(
  object: SyntaxNode,
  program: SyntaxNode,
  following: ReadonlySet<string>,
): ActionsObject {
  const names: string[] = []
  const calls: FrameworkCall[] = []
  for (const member of writtenChildren(object)) {
    switch (member.type) {
      case "pair": {
        names.push(keyOf(member.childForFieldName("key")))
        const handed = member.childForFieldName("value")
        if (handed !== null) calls.push(...referenceCalls([handed]))
        break
      }
      case "method_definition":
        names.push(keyOf(member.childForFieldName("name")))
        break
      case "shorthand_property_identifier":
        names.push(member.text)
        calls.push({ target: member.text, line: member.startPosition.row + 1 })
        break
      case "spread_element": {
        const spread = writtenChildren(member)
        calls.push(...referenceCalls(spread))
        const [argument] = spread
        const bound =
          argument === undefined ? null : boundObject(unwrapValue(argument), program, following)
        if (bound === null) {
          names.push(...middlewareNames([member]))
          break
        }
        const read = membersOf(bound.object, program, bound.following)
        names.push(...read.names)
        calls.push(...read.calls)
        break
      }
    }
  }
  return { names, calls }
}

function keyOf(key: SyntaxNode | null): string {
  return (key === null ? null : propertyKeyName(key)) ?? COMPUTED_TARGET_SEGMENT
}

const objectsRead = new WeakMap<FrameworkClassifyContext["imports"], ReadonlySet<string>>()

/**
 * The action a member of the module's actions is, for a method Symbol the language plugin names
 * `<object>.<member>`; null for a member of another object.
 */
export function actionMemberName(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): string | null {
  const [object, member, ...deeper] = symbol.name.split(".")
  if (object === undefined || member === undefined || deeper.length > 0) return null
  let objects = objectsRead.get(ctx.imports)
  if (objects === undefined) {
    const node = asSyntaxNode(symbol.fullNode)
    if (node === null) return null
    objects = actionObjects(moduleRoot(node))
    objectsRead.set(ctx.imports, objects)
  }
  return objects.has(object) ? member : null
}

/**
 * The top-level bindings whose members are the page's actions: the object the module exports as
 * `actions`, followed through the names it is initialised with, and each object of the module's
 * that one spreads.
 */
function actionObjects(program: SyntaxNode): ReadonlySet<string> {
  const objects = new Set<string>()
  const visited = new Set<string>()
  const visit = (name: string): void => {
    if (visited.has(name)) return
    visited.add(name)
    const bound = topLevelValue(program, name)
    const written = bound === null ? null : unwrapValue(bound)
    if (written?.type === "identifier") visit(written.text)
    if (written?.type !== "object") return
    objects.add(name)
    for (const member of writtenChildren(written)) {
      if (member.type !== "spread_element") continue
      const [argument] = writtenChildren(member)
      const spread = argument === undefined ? null : unwrapValue(argument)
      if (spread?.type === "identifier") visit(spread.text)
    }
  }
  for (const [local, names] of moduleExportNames(program))
    if (names.includes("actions")) visit(local)
  return objects
}

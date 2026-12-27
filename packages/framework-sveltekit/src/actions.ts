import {
  asSyntaxNode,
  declaratorValue,
  middlewareNames,
  moduleExportNames,
  moduleRoot,
  referenceCalls,
  type SyntaxNode,
  topLevelValue,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import { followedValue, moduleValuesOf, objectParts } from "@aburi/javascript-support"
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
  const values = moduleValuesOf(moduleRoot(statement))
  const held = followedValue(value, values, new Set([symbol.name]))
  if (held?.value.type !== "object") return UNREAD
  const names: string[] = []
  const calls: FrameworkCall[] = [...referenceCalls([unwrapValue(value)])]
  for (const part of objectParts(held.value, values, held.following)) {
    if (part.kind === "spread") {
      calls.push(...referenceCalls(writtenChildren(part.written)))
      if (!part.isFollowed) names.push(...middlewareNames([part.written]))
      continue
    }
    names.push(part.key ?? COMPUTED_TARGET_SEGMENT)
    calls.push(...referenceCalls([part.value]))
  }
  return { names, calls }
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

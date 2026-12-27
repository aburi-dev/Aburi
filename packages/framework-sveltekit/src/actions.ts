import {
  asSyntaxNode,
  compareCodeUnit,
  declaratorValue,
  middlewareNames,
  moduleExportNames,
  moduleRoot,
  referenceCalls,
  type SyntaxNode,
  topLevelValue,
  unwrapValue,
  wrappingOf,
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
  /** The calls that make the actions, or some of them, from what they are handed. */
  readonly makers: readonly string[]
  readonly wrapped: readonly WrappedAction[]
}

/** An action whose function goes through calls of the app's own before SvelteKit gets it. */
interface WrappedAction {
  readonly action: string
  readonly wrappers: readonly string[]
}

const UNREAD: ActionsObject = { names: [], calls: [], makers: [], wrapped: [] }

/**
 * What makes the actions, then what each runs ahead of its function, after the action's name.
 * SvelteKit looks an action up by its name, so the order the object writes them in is not kept.
 */
export function actionsMiddleware({ makers, wrapped }: ActionsObject): string[] {
  const byAction = wrapped.toSorted((a, b) => compareCodeUnit(a.action, b.action))
  return [
    ...makers,
    ...byAction.flatMap(({ action, wrappers }) => wrappers.map((name) => `${action}:${name}`)),
  ]
}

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
  if (held?.value.type !== "object") {
    const making = wrappingOf(value)
    if (making.names.length === 0) return UNREAD
    return { ...UNREAD, calls: making.calls, makers: making.names }
  }
  const names: string[] = []
  const calls: FrameworkCall[] = [...referenceCalls([unwrapValue(value)])]
  const makers: string[] = []
  const wrapped: WrappedAction[] = []
  for (const part of objectParts(held.value, values, held.following)) {
    if (part.kind === "spread") {
      const spread = writtenChildren(part.written)
      if (part.isFollowed) {
        calls.push(...referenceCalls(spread))
        continue
      }
      names.push(...middlewareNames([part.written]))
      for (const making of spread.map(wrappingOf)) {
        calls.push(...making.calls)
        makers.push(...making.names.map((name) => `...${name}`))
      }
      continue
    }
    const action = part.key ?? COMPUTED_TARGET_SEGMENT
    const wrapping = wrappingOf(part.value)
    names.push(action)
    calls.push(...wrapping.calls)
    wrapped.push({ action, wrappers: wrapping.names })
  }
  return { names, calls, makers, wrapped }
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

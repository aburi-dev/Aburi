import {
  isInlineFunction,
  middlewareNames,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  wrapperName,
  wrappingOf,
  writtenChildren,
} from "@aburi/core"
import { followedValue, type ModuleValues, objectParts } from "@aburi/javascript-support"
import { COMPUTED_TARGET_SEGMENT, type FrameworkCall } from "@aburi/types"
import type { AstroNames } from "./library"

/** What an object of actions holds under one of its keys, or spreads. */
export interface ActionEntry {
  /** The keys down to it, joined as Astro joins them into the name an action is called by. */
  readonly name: string
  /** Whether every key is written, so that `name` is the one the action is called by. */
  readonly isNamed: boolean
  /** Null for what another module makes, which may be one action or an object of several. */
  readonly action: Action | null
}

interface Action {
  /** Whether a `defineAction` is written in it, as against a call that may make one elsewhere. */
  readonly isDefined: boolean
  /** What the module calls the action, or the function that answers it; null for one written in place. */
  readonly handler: string | null
  /** The calls of the app's own that its function goes through before Astro gets it, outermost first. */
  readonly wrappers: readonly string[]
}

export interface ActionsObject {
  /** In the order they are written, those of an object within the object in its place. */
  readonly entries: readonly ActionEntry[]
  /** What the object hands over by name. */
  readonly calls: readonly FrameworkCall[]
}

interface OpenObject {
  readonly parts: ReturnType<typeof objectParts>
  readonly prefix: string
  readonly isNamed: boolean
}

export function readActions(
  object: SyntaxNode,
  values: ModuleValues,
  names: AstroNames,
  following: ReadonlySet<string>,
): ActionsObject {
  const entries: ActionEntry[] = []
  const calls: FrameworkCall[] = []
  const open: OpenObject[] = [
    { parts: objectParts(object, values, following), prefix: "", isNamed: true },
  ]
  for (let within = open.at(-1); within !== undefined; within = open.at(-1)) {
    const { value: part, done } = within.parts.next()
    if (done === true) {
      open.pop()
      continue
    }
    if (part.kind === "spread") {
      calls.push(...referenceCalls(writtenChildren(part.written)))
      if (part.isFollowed) continue
      for (const spread of middlewareNames([part.written])) {
        entries.push({ name: `${within.prefix}${spread}`, isNamed: false, action: null })
      }
      continue
    }
    const name = `${within.prefix}${keyText(part.key)}`
    const isNamed = within.isNamed && part.key !== null
    calls.push(...referenceCalls([part.value]))
    const held = followedValue(part.value, values, part.following)
    if (held?.value.type === "object") {
      const parts = objectParts(held.value, values, held.following)
      open.push({ parts, prefix: `${name}.`, isNamed })
      continue
    }
    if (held?.value.type !== "call_expression") {
      entries.push({ name, isNamed, action: null })
      continue
    }
    const isBound = held.following.size > part.following.size
    const defined = readAction(held.value, values, names)
    const isDefined = defined !== null
    if (isBound) {
      const handler = [...held.following].at(-1) ?? null
      entries.push({ name, isNamed, action: { isDefined, handler, wrappers: [] } })
      continue
    }
    const { handler, wrappers } = defined ?? madeElsewhere(held.value)
    calls.push(...(defined?.calls ?? []))
    entries.push({ name, isNamed, action: { isDefined, handler, wrappers } })
  }
  return { entries, calls }
}

function madeElsewhere(call: SyntaxNode): Pick<ActionReading, "handler" | "wrappers"> {
  return { handler: null, wrappers: [wrapperName(call, () => false)] }
}

export interface ActionReading extends Pick<Action, "handler" | "wrappers"> {
  /** The functions handed over by name, to `defineAction` or to a wrapper. */
  readonly calls: readonly FrameworkCall[]
}

/**
 * The action a call makes with `defineAction`, in the calls of the app's own around it:
 * `withUser(defineAction({ handler: withLog(publish) }))`. Null for a call no `defineAction` is
 * written in.
 */
export function readAction(
  call: SyntaxNode,
  values: ModuleValues,
  names: AstroNames,
): ActionReading | null {
  const definition = handedThrough(call, (node) => isDefinition(node, names))
  if (definition === null) return null
  const wrappers = namesOf(definition)
  const handler = handlerOf(definition.node, values)
  if (handler === null) return { handler: null, wrappers, calls: [] }
  const { names: around, calls } = wrappingOf(handler)
  const isWrittenInPlace = handedThrough(handler, isInlineFunction) !== null
  return {
    handler: isWrittenInPlace ? null : (calls[0]?.target ?? null),
    wrappers: [...wrappers, ...around],
    calls,
  }
}

function isDefinition(node: SyntaxNode, names: AstroNames): boolean {
  if (node.type !== "call_expression") return false
  const callee = node.childForFieldName("function")
  return callee !== null && names.roleOf(callee) === "action-definer"
}

/** What `defineAction({ handler })` is handed. */
function handlerOf(definition: SyntaxNode, values: ModuleValues): SyntaxNode | null {
  const [options] = writtenChildren(definition.childForFieldName("arguments"))
  const written = options === undefined ? null : unwrapValue(options)
  if (written?.type !== "object") return null
  const handlers = [...objectParts(written, values)].flatMap((part) =>
    part.kind === "entry" && part.key === "handler" ? [part.value] : [],
  )
  return handlers.at(-1) ?? null
}

interface Handed {
  readonly node: SyntaxNode
  /** The call it is an argument of, and which; null for the value itself. */
  readonly by: { readonly call: Handed; readonly at: number } | null
}

/** The first `isSought` accepts of a value and what the calls it is made of are handed. */
function handedThrough(value: SyntaxNode, isSought: (node: SyntaxNode) => boolean): Handed | null {
  const unread: Handed[] = [{ node: unwrapValue(value), by: null }]
  for (let next = unread.pop(); next !== undefined; next = unread.pop()) {
    const { node } = next
    if (isSought(node)) return next
    if (node.type !== "call_expression") continue
    const call = next
    const args = writtenChildren(node.childForFieldName("arguments"))
    unread.push(...args.map((arg, at) => ({ node: unwrapValue(arg), by: { call, at } })).reverse())
  }
  return null
}

/** The calls something is handed through, outermost first, each with what it wraps written as `…`. */
function namesOf(handed: Handed): string[] {
  const wrappers: string[] = []
  for (let { by } = handed; by !== null; { by } = by.call) {
    const { call, at } = by
    wrappers.push(wrapperName(call.node, (_argument, index) => index === at))
  }
  return wrappers.reverse()
}

const ENCODED_DOT = "%2E"

function keyText(key: string | null): string {
  if (key === null) return COMPUTED_TARGET_SEGMENT
  return encodeURIComponent(key).replaceAll(".", ENCODED_DOT)
}

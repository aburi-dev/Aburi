import {
  middlewareNames,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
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
  /** Whether `defineAction` makes it, as against a call that may wrap one. */
  readonly isDefined: boolean
  /** What the module calls the action, or the function that answers it; null for one written in place. */
  readonly handler: string | null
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
    const answering = isBound ? [] : handlerOf(held.value, values, names)
    calls.push(...answering)
    const handler = isBound ? [...held.following].at(-1) : answering[0]?.target
    const isDefined = isDefinition(held.value, names)
    entries.push({ name, isNamed, action: { isDefined, handler: handler ?? null } })
  }
  return { entries, calls }
}

function isDefinition(call: SyntaxNode, names: AstroNames): boolean {
  const callee = call.childForFieldName("function")
  return callee !== null && names.roleOf(callee) === "action-definer"
}

/** The function a `defineAction({ handler })` is handed by name; none for one written in place. */
export function handlerOf(
  call: SyntaxNode,
  values: ModuleValues,
  names: AstroNames,
): readonly FrameworkCall[] {
  const [options] = writtenChildren(call.childForFieldName("arguments"))
  const written = options === undefined ? null : unwrapValue(options)
  if (written?.type !== "object" || !isDefinition(call, names)) return []
  const handlers = [...objectParts(written, values)].flatMap((part) =>
    part.kind === "entry" && part.key === "handler" ? [part.value] : [],
  )
  return referenceCalls(handlers.slice(-1))
}

const ENCODED_DOT = "%2E"

function keyText(key: string | null): string {
  if (key === null) return COMPUTED_TARGET_SEGMENT
  return encodeURIComponent(key).replaceAll(".", ENCODED_DOT)
}

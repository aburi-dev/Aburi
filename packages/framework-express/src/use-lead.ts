import { decodeStringLiteral, type SyntaxNode, unwrapValue, writtenChildren } from "@aburi/core"
import type { ModuleBindings } from "./router"

/** A path as the source writes it, or null for one it does not spell whole. */
export type WrittenPath = string | null

/**
 * What `use` is handed first: the path it mounts the rest at; a handler, mounting everything at
 * the root; or, where the module does not say what a name or a member holds, either.
 */
export type UseLead =
  | { readonly kind: "path"; readonly paths: readonly WrittenPath[] }
  | { readonly kind: "handler" }
  | { readonly kind: "either" }

const HANDLER_LEAD: UseLead = { kind: "handler" }
const EITHER_LEAD: UseLead = { kind: "either" }

/** What a `use` handed the name first is handed. */
export type LeadNamed = (name: string) => UseLead

/** What the names a module or a function binds are to a `use`. */
export function leadsBoundIn({
  strings,
  functions,
  routers,
  apps,
}: Pick<ModuleBindings, "strings" | "functions" | "routers" | "apps">): LeadNamed {
  return (name) => {
    const text = strings.get(name)
    if (text !== undefined) return { kind: "path", paths: [text] }
    const handler = functions.has(name) || routers.has(name) || apps.has(name)
    return handler ? HANDLER_LEAD : EITHER_LEAD
  }
}

export interface UseArguments {
  readonly lead: UseLead
  /** Every argument after the path, as it is written. */
  readonly written: readonly SyntaxNode[]
  /** Those with each array flattened to the handlers it lists. */
  readonly handlers: readonly SyntaxNode[]
}

/** The arguments of a `use` as Express reads them. */
export function readUse(args: readonly SyntaxNode[], leadNamed: LeadNamed): UseArguments {
  // Express takes a lone argument for a handler, as a path would leave nothing to mount.
  const lead = args.length === 1 ? HANDLER_LEAD : leadOf(args[0], leadNamed)
  const written = lead.kind === "path" ? args.slice(1) : args
  return { lead, written: written.map(unwrapValue), handlers: written.flatMap(flattened) }
}

function leadOf(first: SyntaxNode | undefined, leadNamed: LeadNamed): UseLead {
  if (first === undefined) return HANDLER_LEAD
  const value = unwrapValue(first)
  if (isUsePath(value, leadNamed)) return { kind: "path", paths: writtenPaths(value, leadNamed) }
  switch (value.type) {
    case "identifier":
      return leadNamed(value.text)
    case "binary_expression":
      return value.childForFieldName("operator")?.type === "+"
        ? { kind: "path", paths: [null] }
        : EITHER_LEAD
    case "call_expression":
    case "arrow_function":
    case "function_expression":
      return HANDLER_LEAD
    default:
      return EITHER_LEAD
  }
}

const USE_PATH_TYPES: ReadonlySet<string> = new Set(["string", "template_string", "regex"])

// Express reads an array's first entry, at any depth, to tell a path from a handler, and an
// empty array is a path.
function isUsePath(node: SyntaxNode, leadNamed: LeadNamed): boolean {
  const value = unwrapValue(node)
  if (value.type === "identifier") return leadNamed(value.text).kind === "path"
  if (value.type !== "array") return USE_PATH_TYPES.has(value.type)
  const [first] = writtenChildren(value)
  return first === undefined || isUsePath(first, leadNamed)
}

/** Each path of an array, the one written, or the one a name holds. */
export function writtenPaths(node: SyntaxNode, leadNamed: LeadNamed): readonly WrittenPath[] {
  const value = unwrapValue(node)
  if (value.type === "array") {
    return writtenChildren(value).flatMap((entry) => writtenPaths(entry, leadNamed))
  }
  if (value.type === "identifier") {
    const held = leadNamed(value.text)
    return held.kind === "path" ? held.paths : [null]
  }
  if (value.type !== "string" && value.type !== "template_string") return [null]
  const { value: text, whole } = decodeStringLiteral(value)
  return [whole ? text : null]
}

/** Express flattens arrays of handlers, at any depth and through a spread of one. */
export function flattened(node: SyntaxNode): SyntaxNode[] {
  const value = unwrapValue(node)
  if (value.type === "array") return writtenChildren(value).flatMap(flattened)
  if (value.type === "spread_element") {
    const [spread] = writtenChildren(value)
    if (spread !== undefined && unwrapValue(spread).type === "array") return flattened(spread)
  }
  return [value]
}

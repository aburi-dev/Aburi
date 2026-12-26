import {
  importBindsLocal,
  type SyntaxNode,
  splitAliasedImportName,
  walkNodes,
  writtenChildren,
} from "@aburi/core"
import type { ImportEdge } from "@aburi/types"

/** Express's types of what routes and middleware are registered on. */
const INSTANCE_TYPES: ReadonlySet<string> = new Set(["Express", "Application", "Router", "IRouter"])
const TYPE_SOURCES: ReadonlySet<string> = new Set(["express", "express-serve-static-core"])
// Koa, Angular and Pixi each name a type `Application` or `Router`; none names one `Express`.
const EXPRESS_ALONE = "Express"
const EXPRESS_IMPORT_TYPE = /^import\((["'])express\1\)\.(\w+)$/

export interface InstanceType {
  /** Express's own name for the type. */
  readonly name: string
  /** Whether an import of Express binds it, as against its name alone saying so. */
  readonly imported: boolean
}

/** The type of Express's that `type` names or is a union with; null for any other. */
export function instanceTypeOf(
  type: SyntaxNode,
  imports: readonly ImportEdge[],
): InstanceType | null {
  for (const member of typesWithin(type, JOINING_TYPES)) {
    const found = namedInstance(member, imports)
    if (found !== null) return found
  }
  return null
}

function namedInstance(type: SyntaxNode, imports: readonly ImportEdge[]): InstanceType | null {
  const written = type.type === "generic_type" ? (type.childForFieldName("name") ?? type) : type
  const text = written.text.replace(/\s+/g, "")
  const inline = EXPRESS_IMPORT_TYPE.exec(text)?.[2]
  if (inline !== undefined)
    return INSTANCE_TYPES.has(inline) ? { name: inline, imported: true } : null
  const [head = "", ...members] = text.split(".")
  const edge = imports.find((each) => importBindsLocal(each, head))
  const name = members.at(-1) ?? importedName(edge, head)
  if (!INSTANCE_TYPES.has(name)) return null
  if (edge !== undefined && TYPE_SOURCES.has(edge.source)) return { name, imported: true }
  const ofAnotherPackage = edge !== undefined && !edge.source.startsWith(".")
  return ofAnotherPackage && name !== EXPRESS_ALONE ? null : { name, imported: false }
}

function importedName(edge: ImportEdge | undefined, local: string): string {
  if (edge === undefined || edge.symbols === "*") return local
  const names = edge.symbols.map(splitAliasedImportName)
  return names.find((name) => name.local === local)?.imported ?? local
}

const JOINING_TYPES: ReadonlySet<string> = new Set(["union_type", "parenthesized_type"])
const PATH_HOLDING_TYPES: ReadonlySet<string> = new Set([...JOINING_TYPES, "array_type"])

/** The types `type` is put together from by the types `through` names, or `type` itself. */
function typesWithin(type: SyntaxNode, through: ReadonlySet<string>): SyntaxNode[] {
  return [...walkNodes(type, (node) => through.has(node.type))].filter(
    (node) => !through.has(node.type) && node.type !== "comment",
  )
}

const PATH_TYPES: ReadonlySet<string> = new Set(["string", "RegExp", "PathParams"])

/** Whether every value of `type` is a path to Express, and none a handler. */
export function saysPath(type: SyntaxNode): boolean {
  return typesWithin(type, PATH_HOLDING_TYPES).every(isPathType)
}

function isPathType(type: SyntaxNode): boolean {
  return type.type === "literal_type"
    ? writtenChildren(type).some(({ type: literal }) => literal === "string")
    : PATH_TYPES.has(type.text)
}

const UNSAID_TYPES: ReadonlySet<string> = new Set(["any", "unknown"])

/** Whether an annotation says nothing of what it annotates. */
export function saysNothing(type: SyntaxNode): boolean {
  return UNSAID_TYPES.has(type.text)
}

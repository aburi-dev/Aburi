import { ROOT_SEGMENTS, usedPath, usedPathOf } from "@aburi/rust-support"
import { walkDescendants } from "@aburi/tree-sitter-support"
import type { FrameworkClassifyContext } from "@aburi/types"
import type { Node } from "web-tree-sitter"

/** The crates that give what a handler reads a request with and answers one by. */
const AXUM_CRATES: ReadonlySet<string> = new Set(["axum", "axum_core", "axum_extra"])

/**
 * How much of a file's names may be axum's: those a path says are, or also those no path does, which
 * a glob or a module of the workspace may have given it. A file that uses no axum reads none.
 */
export type Reach = "said" | "guessed"

/** How a file may name axum: by its own `use`, or its Component's; null where neither names it. */
export function reachOf({ imports, component }: FrameworkClassifyContext): Reach | null {
  const isUsed = component?.frameworks?.includes("axum") === true
  const isSaid = imports.some(({ source }) => AXUM_CRATES.has(source.split("::")[0] ?? ""))
  return isUsed ? "guessed" : isSaid ? "said" : null
}

/**
 * The path within its crate of what a name or a path stands for, `routing` and `get` for
 * `axum::routing::get`; null for what is not axum's.
 */
export function axumPathOf(written: Node, reach: Reach): readonly string[] | null {
  return withinAxum(usedPath(written), reach)
}

/** As `axumPathOf`, for a type as `namedTypeOf` names it: `Router`, `extract.Path`. */
export function axumTypeNamed(name: string, at: Node, reach: Reach): string | null {
  return withinAxum(usedPathOf(name.split("."), at), reach)?.at(-1) ?? null
}

function withinAxum(path: readonly string[] | null, reach: Reach): readonly string[] | null {
  if (path === null) return null
  const [root = "", ...rest] = path
  if (AXUM_CRATES.has(root)) return rest
  if (reach === "said") return null
  if (ROOT_SEGMENTS.has(root)) return rest
  // A path from another crate's name is that crate's, and a lone name no file says the crate of.
  return rest.length === 0 || /^\p{Lu}/u.test(root) ? path : null
}

/** What of axum's a type gives a value of, through what holds it: `Router` for `Result<Router>`. */
export function builtBy(type: Node | null, reach: Reach): "Router" | "MethodRouter" | null {
  const built = axumNamesIn(type, reach).find(
    (name) => name === "Router" || name === "MethodRouter",
  )
  return built ?? null
}

/** The names of axum's a type is written with, `Result` and what else holds them aside. */
export function axumNamesIn(type: Node | null, reach: Reach): readonly string[] {
  return (type === null ? [] : [type, ...walkDescendants(type)]).flatMap((node) => {
    const isName = node.type === "type_identifier" || node.type === "scoped_type_identifier"
    return (isName ? axumPathOf(node, reach)?.at(-1) : undefined) ?? []
  })
}

import { usedPath, usedPathOf } from "@aburi/rust-support"
import { Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { FrameworkClassifyContext } from "@aburi/types"
import type { Node } from "web-tree-sitter"

/** The crates that give what a handler reads a request with and answers one by. */
const AXUM_CRATES: ReadonlySet<string> = new Set(["axum", "axum_core", "axum_extra"])

/**
 * How much of a file's names may be axum's: those a path says are, or also those no path does, which
 * a glob may have given it. A file that uses no axum reads none.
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
  // A path from a crate's name is that crate's, and one from `crate` the workspace's own; a lone
  // name is no file's.
  return rest.length === 0 || /^\p{Lu}/u.test(root) ? path : null
}

/** The names of axum's a type is written with, `Result` and what else holds them aside. */
export function axumNamesIn(type: Node | null, reach: Reach): readonly string[] {
  return (type === null ? [] : typeNamesIn(type)).flatMap(
    (name) => axumPathOf(name, reach)?.at(-1) ?? [],
  )
}

/** Each type a type is written with, itself first. */
export function typeNamesIn(type: Node): Node[] {
  const names: Node[] = []
  const unread = new Unread([type])
  for (const node of unread) {
    // `Response` of `reqwest::Response` is that crate's, and no name of its own.
    if (node.type === "scoped_type_identifier" || node.type === "type_identifier") names.push(node)
    else unread.add(writtenChildren(node))
  }
  return names
}

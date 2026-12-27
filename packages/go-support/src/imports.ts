import { line, writtenChildren } from "@aburi/tree-sitter-support"
import type { WrittenImportEdge } from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { BLANK } from "./ast"
import { stringValueOf } from "./strings"

/** An import spec as the file writes it: the package's path, and the name it binds, if any. */
export interface ImportSpec {
  readonly path: string
  /** The name the file reads the package by; null for `_` and `.`, which bind no name. */
  readonly binding: string | null
  readonly line: number
}

export function extractImports(tree: Tree): WrittenImportEdge[] {
  return importSpecsOf(tree.rootNode).map(
    (spec): WrittenImportEdge => ({
      source: spec.path,
      symbols: spec.binding === null ? [] : "*",
      line: spec.line,
      dynamic: false,
      ...(spec.binding === null ? {} : { namespaceBinding: spec.binding }),
    }),
  )
}

const SPECS_BY_ROOT = new WeakMap<Node, readonly ImportSpec[]>()

export function importSpecsOf(root: Node): readonly ImportSpec[] {
  const known = SPECS_BY_ROOT.get(root)
  if (known !== undefined) return known
  const specs = writtenChildren(root)
    .filter((declaration) => declaration.type === "import_declaration")
    .flatMap((declaration) =>
      writtenChildren(declaration).flatMap((child) =>
        child.type === "import_spec_list" ? writtenChildren(child) : [child],
      ),
    )
    .filter((spec) => spec.type === "import_spec")
    .flatMap((spec): ImportSpec[] => {
      const pathNode = spec.childForFieldName("path")
      const path = pathNode === null ? null : stringValueOf(pathNode)
      if (path === null || path.length === 0) return []
      const name = spec.childForFieldName("name")
      const binding =
        name === null
          ? packageNameOf(path)
          : name.type === "package_identifier" && name.text !== BLANK
            ? name.text
            : null
      return [{ path, binding, line: line(spec) }]
    })
  SPECS_BY_ROOT.set(root, specs)
  return specs
}

const GOPKG_VERSION_SUFFIX = /\.v[0-9]+$/

/**
 * The name an import without an alias binds, as the path's last element spells it: past a major
 * version's `/vN` and a `.vN` suffix, as gopkg.in writes one on any host's path, without the
 * `go-` or `-go` its repository's name carries, as `github.com/mattn/go-sqlite3` is package
 * `sqlite3`.
 */
export function packageNameOf(path: string): string {
  const named =
    withoutMajorVersion(path)
      .split("/")
      .filter((element) => element.length > 0)
      .at(-1) ?? path
  return named
    .replace(GOPKG_VERSION_SUFFIX, "")
    .replace(/^go-/, "")
    .replace(/[-.]go$/, "")
    .replace(/[^\p{L}\p{Nd}_]/gu, "_")
}

// A major version's element names no module of its own: `…/echo/v4` is echo's fourth major.
const MAJOR_VERSION_SUFFIX = /\/v(?:[2-9]|[1-9][0-9]+)$/

/** A module path without the `/vN` suffix of a major version past the first. */
export function withoutMajorVersion(path: string): string {
  return path.replace(MAJOR_VERSION_SUFFIX, "")
}

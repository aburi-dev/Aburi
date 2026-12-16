import type { Tree } from "web-tree-sitter"

/**
 * The package a test file declares apart from its directory's: an external test package, as
 * `package store_test` in `store/db_test.go` is, which reads the package under test through an
 * import alone.
 */
export function separatePackageOf(tree: Tree, path: string): string | undefined {
  if (!path.endsWith("_test.go")) return undefined
  const clause = tree.rootNode.namedChildren.find((child) => child?.type === "package_clause")
  const name = clause?.namedChildren.find((child) => child?.type === "package_identifier")?.text
  return name?.endsWith("_test") === true ? name : undefined
}

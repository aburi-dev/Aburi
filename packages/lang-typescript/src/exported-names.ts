import { DEFAULT_EXPORT_NAME, EXPORT_ASSIGNMENT_NAME } from "@aburi/core"
import type { Tree } from "web-tree-sitter"
import { findChild, isExportAssignment } from "./ast-helpers"
import { isDefaultExportStatement } from "./export-evidence"
import { exportSpecifiers } from "./imports"

/**
 * The names a module's own `export` statements give a value under, but for a declaration's, which
 * its Symbol says: a clause's, the default export and `export =`, whatever each exports, and the
 * alias of `export import A = NS.x`.
 */
export function exportedNames(tree: Tree): string[] {
  const names = new Set<string>()
  for (const statement of tree.rootNode.namedChildren) {
    if (statement?.type !== "export_statement") continue
    if (statement.childForFieldName("source") !== null) continue
    if (isDefaultExportStatement(statement)) names.add(DEFAULT_EXPORT_NAME)
    else if (isExportAssignment(statement)) names.add(EXPORT_ASSIGNMENT_NAME)
    const clause = findChild(statement, "export_clause")
    const { values } = clause === null ? { values: [] } : exportSpecifiers(statement, clause)
    for (const { exported } of values) names.add(exported)
    const declaration = statement.childForFieldName("declaration")
    const alias = declaration?.type === "import_alias" ? findChild(declaration, "identifier") : null
    if (alias !== null) names.add(alias.text)
  }
  return [...names]
}

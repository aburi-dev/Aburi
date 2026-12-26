import { line, throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Reexport, WrittenImportEdge } from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { dottedName } from "./ast"
import { stringValueOf } from "./strings"

/**
 * The module an import names, as the core reads a specifier: an absolute module as Python spells
 * it (`app.models`), which the import resolver maps, and a relative one as the path it names from
 * the importing file's directory (`.models` → `./models`, `..` → `..`, `...core` → `../../core`),
 * which the core probes with the language's module layout.
 */
export function moduleSpecifier(dots: number, dotted: string | null): string {
  const path = dotted === null ? [] : dotted.split(".")
  if (dots === 0) return path.join(".")
  const up = dots === 1 ? ["."] : Array.from({ length: dots - 1 }, () => "..")
  return [...up, ...path].join("/")
}

/** A module's submodule, as `moduleSpecifier` spells both. */
export function submoduleSpecifier(module: string, name: string): string {
  return module.startsWith(".") ? `${module}/${name}` : `${module}.${name}`
}

interface ImportScope {
  /**
   * The Symbol whose body binds what an import here binds, as `extractSymbols` names it: the
   * function or class it is written in, a function nested in a function being no Symbol of its own.
   * Null at the module's top level, where what an import binds, the module exports.
   */
  readonly owner: { readonly name: string; readonly isFunction: boolean } | null
  /** Under `if TYPE_CHECKING:`, which never runs: what it binds names no value. */
  readonly typeOnly: boolean
}

export function extractImports(tree: Tree): WrittenImportEdge[] {
  const edges: WrittenImportEdge[] = []
  const unread = new Unread<Reached>([
    { node: tree.rootNode, scope: { owner: null, typeOnly: false } },
  ])
  for (const { node, scope } of unread) {
    edges.push(...edgesOf(node, scope))
    if (IMPORT_STATEMENTS.has(node.type)) continue
    const inner = innerScope(node, scope)
    const typeOnly = typeCheckingBlock(node)
    unread.add(
      writtenChildren(node).map((child) => ({
        node: child,
        scope: child.id === typeOnly?.id ? { ...inner, typeOnly: true } : inner,
      })),
    )
  }
  return edges
}

interface Reached {
  readonly node: Node
  readonly scope: ImportScope
}

const IMPORT_STATEMENTS: ReadonlySet<string> = new Set([
  "import_statement",
  "import_from_statement",
  "future_import_statement",
])

function edgesOf(node: Node, scope: ImportScope): WrittenImportEdge[] {
  switch (node.type) {
    case "import_statement":
      return importStatementEdges(node, scope)
    case "import_from_statement":
      return fromImportEdges(node, scope)
    case "call": {
      const dynamic = dynamicImportEdge(node)
      return dynamic === null ? [] : [dynamic]
    }
    default:
      return []
  }
}

// `TYPE_CHECKING` is false at run time, so only an `if`'s `elif` and `else` bind values under it.
function typeCheckingBlock(node: Node): Node | null {
  if (node.type !== "if_statement") return null
  return isTypeCheckingCondition(node.childForFieldName("condition"))
    ? node.childForFieldName("consequence")
    : null
}

function innerScope(node: Node, scope: ImportScope): ImportScope {
  const isFunction = node.type === "function_definition"
  if (!isFunction && node.type !== "class_definition") return scope
  if (scope.owner?.isFunction === true) return scope
  const name = node.childForFieldName("name")?.text ?? ""
  const owner = scope.owner === null ? name : `${scope.owner.name}.${name}`
  return { ...scope, owner: { name: owner, isFunction } }
}

/** What an edge says of where it binds, beyond its module: the Symbol it binds in, a type alone. */
function bindingFields(scope: ImportScope, locals: readonly string[]): Partial<WrittenImportEdge> {
  return {
    ...(scope.owner === null ? {} : { bindsIn: scope.owner.name }),
    ...(scope.typeOnly ? { typeOnlyLocals: [...locals] } : {}),
  }
}

function isTypeCheckingCondition(condition: Node | null): boolean {
  if (condition === null) return false
  const name = dottedName(throughParentheses(condition))
  return name === "TYPE_CHECKING" || name === "typing.TYPE_CHECKING"
}

function importStatementEdges(statement: Node, scope: ImportScope): WrittenImportEdge[] {
  const at = line(statement)
  return statement.childrenForFieldName("name").flatMap((name): WrittenImportEdge[] => {
    if (name.type === "aliased_import") {
      const module = dottedName(name.childForFieldName("name") ?? name)
      const alias = name.childForFieldName("alias")?.text
      if (module === null || alias === undefined) return []
      return [wholeModule(module, alias, at, scope, true)]
    }
    const module = dottedName(name)
    if (module === null) return []
    // `import a.b.c` binds `a`, and reaches `a.b` and `a.b.c` through it.
    const segments = module.split(".")
    return segments.map((_, index) => {
      const prefix = segments.slice(0, index + 1).join(".")
      return wholeModule(prefix, prefix, at, scope, index === 0)
    })
  })
}

function wholeModule(
  source: string,
  binding: string,
  at: number,
  scope: ImportScope,
  binds: boolean,
): WrittenImportEdge {
  const local = binding.split(".")[0] ?? binding
  return {
    source,
    symbols: "*",
    line: at,
    dynamic: false,
    namespaceBinding: binding,
    ...bindingFields(scope, [local]),
    ...(scope.owner === null && !scope.typeOnly && binds
      ? { reexports: [{ imported: "*", exported: local }] }
      : {}),
  }
}

function fromImportEdges(statement: Node, scope: ImportScope): WrittenImportEdge[] {
  const module = fromModuleSpecifier(statement.childForFieldName("module_name"))
  if (module === null) return []
  const at = line(statement)
  if (writtenChildren(statement).some((child) => child.type === "wildcard_import")) {
    return [
      {
        source: module,
        symbols: [],
        line: at,
        dynamic: false,
        ...(scope.owner === null ? {} : { bindsIn: scope.owner.name }),
        ...(scope.owner === null && !scope.typeOnly ? { reexportsAll: true as const } : {}),
      },
    ]
  }
  const named: { imported: string; local: string }[] = []
  for (const name of statement.childrenForFieldName("name")) {
    const imported = dottedName(
      name.type === "aliased_import" ? (name.childForFieldName("name") ?? name) : name,
    )
    const local = name.type === "aliased_import" ? name.childForFieldName("alias")?.text : imported
    if (imported === null || local === undefined || local === null) continue
    named.push({ imported, local })
  }
  if (named.length === 0) return []
  const exported = scope.owner === null && !scope.typeOnly
  // A name a package binds may be a submodule rather than a name its `__init__` declares, and
  // which it is, the files say: the name is read both ways, and a call goes the way that reaches one.
  const submodules = named.map(
    ({ imported, local }): WrittenImportEdge => ({
      source: submoduleSpecifier(module, imported),
      symbols: "*",
      line: at,
      dynamic: false,
      namespaceBinding: local,
      ...bindingFields(scope, [local]),
      ...(exported ? { reexports: [{ imported: "*", exported: local }] } : {}),
    }),
  )
  const reexports: Reexport[] = named.map(({ imported, local }) => ({ imported, exported: local }))
  return [
    {
      source: module,
      symbols: named.map(({ imported, local }) =>
        imported === local ? imported : `${imported} as ${local}`,
      ),
      line: at,
      dynamic: false,
      ...bindingFields(
        scope,
        named.map((name) => name.local),
      ),
      ...(exported ? { reexports } : {}),
    },
    ...submodules,
  ]
}

/** The module a `from … import` statement names, as `moduleSpecifier` spells it. */
export function fromModuleSpecifier(moduleName: Node | null): string | null {
  if (moduleName === null) return null
  if (moduleName.type !== "relative_import") return dottedName(moduleName)
  const prefix = writtenChildren(moduleName).find((child) => child.type === "import_prefix")
  const dots = prefix === undefined ? 0 : prefix.text.replace(/\s+/g, "").length
  const path = writtenChildren(moduleName).find((child) => child.type === "dotted_name")
  return moduleSpecifier(dots, path === undefined ? null : dottedName(path))
}

// `importlib.import_module("a.b")` and `__import__("a.b")` with an absolute module written out:
// a relative one depends on the `package` argument, read at run time.
function dynamicImportEdge(call: Node): WrittenImportEdge | null {
  const callee = call.childForFieldName("function")
  const name = callee === null ? null : dottedName(callee)
  if (name !== "importlib.import_module" && name !== "__import__") return null
  const args = call.childForFieldName("arguments")
  const [first] = args === null ? [] : writtenChildren(args)
  if (first === undefined) return null
  const module = stringValueOf(first)
  if (module === null || module.length === 0 || module.startsWith(".")) return null
  return { source: module, symbols: "*", line: line(call), dynamic: true }
}

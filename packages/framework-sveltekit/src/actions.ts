import {
  asSyntaxNode,
  declaratorValue,
  middlewareNames,
  moduleExportNames,
  moduleRoot,
  propertyKeyName,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import {
  COMPUTED_TARGET_SEGMENT,
  type FrameworkCall,
  type FrameworkClassifyContext,
  type OpaqueAstNode,
  type SymbolCandidate,
} from "@aburi/types"

/** The form actions an `actions` object names, in the order it writes them, and the functions it hands over by name. */
export interface ActionsObject {
  readonly names: readonly string[]
  readonly calls: readonly FrameworkCall[]
}

const UNREAD: ActionsObject = { names: [], calls: [] }

export function readActionsObject(symbol: SymbolCandidate<OpaqueAstNode>): ActionsObject {
  const statement = asSyntaxNode(symbol.fullNode)
  const value = statement === null ? null : declaratorValue(statement, symbol.name)
  if (value === null) return UNREAD
  const object = unwrapValue(value)
  if (object.type !== "object") return UNREAD
  const names: string[] = []
  const calls: FrameworkCall[] = []
  for (const member of writtenChildren(object)) {
    switch (member.type) {
      case "pair": {
        names.push(keyOf(member.childForFieldName("key")))
        const handed = member.childForFieldName("value")
        if (handed !== null) calls.push(...referenceCalls([handed]))
        break
      }
      case "method_definition":
        names.push(keyOf(member.childForFieldName("name")))
        break
      case "shorthand_property_identifier":
        names.push(member.text)
        calls.push({ target: member.text, line: member.startPosition.row + 1 })
        break
      case "spread_element":
        names.push(...middlewareNames([member]))
        calls.push(...referenceCalls(writtenChildren(member)))
        break
    }
  }
  return { names, calls }
}

function keyOf(key: SyntaxNode | null): string {
  return (key === null ? null : propertyKeyName(key)) ?? COMPUTED_TARGET_SEGMENT
}

const exportsRead = new WeakMap<
  FrameworkClassifyContext["imports"],
  ReadonlyMap<string, readonly string[]>
>()

/**
 * The action a member of the module's `actions` object is, for a method Symbol the language plugin
 * names `<object>.<member>`; null for a member of another object.
 */
export function actionMemberName(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): string | null {
  const [object, member, ...deeper] = symbol.name.split(".")
  if (object === undefined || member === undefined || deeper.length > 0) return null
  let exported = exportsRead.get(ctx.imports)
  if (exported === undefined) {
    const node = asSyntaxNode(symbol.fullNode)
    if (node === null) return null
    exported = moduleExportNames(moduleRoot(node))
    exportsRead.set(ctx.imports, exported)
  }
  return exported.get(object)?.includes("actions") === true ? member : null
}

import type { Patch } from "@aburi/tree-sitter-support"
import type { Parser, Tree } from "web-tree-sitter"
import type { CodeToken } from "./code-tokens"
import { readTypeParameters, type TypeParameters } from "./type-parameters"

/** Blanks in place of a method's type parameters, which the grammar takes on a function alone. */
export interface GenericMethodPatch extends Patch {
  /** Where the method's declaration starts. */
  readonly declaredAt: number
  readonly typeParameters: TypeParameters
}

export function genericMethodPatches(
  parser: Parser,
  source: string,
  tokens: readonly CodeToken[],
): GenericMethodPatch[] {
  const heads = methodHeadsIn(tokens)
  if (heads.length === 0) return []
  const tree = parser.parse(asFunctions(source, heads))
  if (tree === null) return []
  try {
    const functions = new Map(tree.rootNode.children.map((node) => [node?.startIndex, node]))
    return heads.flatMap((head): GenericMethodPatch[] => {
      const list = functions.get(head.start)?.childForFieldName("type_parameters")
      if (list == null || list.hasError || list.endIndex !== head.listEnd) return []
      return [
        {
          start: head.listStart,
          end: head.listEnd,
          text: blanked(source.slice(head.listStart, head.listEnd)),
          declaredAt: head.start,
          typeParameters: readTypeParameters(list),
          holds: (candidate) => declaresMethod(candidate, head),
        },
      ]
    })
  } finally {
    tree.delete()
  }
}

/** The start of `func (r *Repo) Map[T any](…)`, by where its parts are. */
interface MethodHead {
  readonly start: number
  readonly nameStart: number
  readonly nameEnd: number
  readonly listStart: number
  readonly listEnd: number
}

function methodHeadsIn(tokens: readonly CodeToken[]): MethodHead[] {
  return tokens.flatMap((keyword, index): MethodHead[] => {
    if (keyword.text !== "func") return []
    const receiverEnd = tokens[index + 1]?.text === "(" ? tokens[index + 1]?.closedBy : null
    if (receiverEnd == null) return []
    const name = tokens[receiverEnd + 1]
    const open = tokens[receiverEnd + 2]
    if (name === undefined || open?.text !== "[" || open.closedBy === null) return []
    const close = tokens[open.closedBy]
    if (close === undefined || tokens[open.closedBy + 1]?.text !== "(") return []
    return [
      {
        start: keyword.start,
        nameStart: name.start,
        nameEnd: name.end,
        listStart: open.start,
        listEnd: close.end,
      },
    ]
  })
}

// Each method's head as a function's, every token where the source has it and nothing else kept.
function asFunctions(source: string, heads: readonly MethodHead[]): string {
  let text = ""
  let from = 0
  for (const { start, nameStart, listEnd } of heads) {
    if (start < from) continue
    text += `${blanked(source.slice(from, start))}func`
    text += blanked(source.slice(start + "func".length, nameStart))
    text += `${source.slice(nameStart, listEnd)}();`
    from = listEnd + "();".length
  }
  return text + blanked(source.slice(from))
}

function blanked(text: string): string {
  return text.replace(/[^\n]/g, " ")
}

function declaresMethod(tree: Tree, head: MethodHead): boolean {
  const name = tree.rootNode.descendantForIndex(head.nameStart, head.nameEnd)
  const method = name?.parent
  return method?.type === "method_declaration" && method.startIndex === head.start
}

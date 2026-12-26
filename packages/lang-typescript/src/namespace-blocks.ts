import { oncePerNode } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { dottedName } from "./ast-helpers"

/**
 * The blocks whose exports the body of `namespace`, one block of a namespace, sees: a list of every
 * block of that namespace in the file, and past it, for `namespace A.B`, one of `A`'s.
 */
export function blocksSeenIn(namespace: Node): readonly (readonly Node[])[] {
  return blocksIn(namespace.tree.rootNode).get(namespace.id) ?? []
}

const NAMESPACES = ["internal_module", "module"]

interface Namespace {
  readonly blocks: Node[]
  readonly nested: Map<string, Namespace>
}

const blocksIn = oncePerNode((root): ReadonlyMap<number, readonly (readonly Node[])[]> => {
  const seen = new Map<number, readonly (readonly Node[])[]>()
  const module: Namespace = { blocks: [], nested: new Map() }
  // Each declaration comes before those its body holds.
  const around: { readonly end: number; readonly namespace: Namespace }[] = []
  for (const declaration of root.descendantsOfType(NAMESPACES)) {
    const name = declaration?.childForFieldName("name")
    const body = declaration?.childForFieldName("body")
    if (!name || !body) continue
    while ((around.at(-1)?.end ?? Number.POSITIVE_INFINITY) <= body.startIndex) around.pop()
    let namespace = around.at(-1)?.namespace ?? module
    const named: Namespace[] = []
    for (const segment of segmentsOf(name)) {
      let nested = namespace.nested.get(segment)
      if (nested === undefined) {
        nested = { blocks: [], nested: new Map() }
        namespace.nested.set(segment, nested)
      }
      namespace = nested
      named.unshift(nested)
    }
    namespace.blocks.push(body)
    around.push({ end: body.endIndex, namespace })
    const lists = named.map(({ blocks }) => blocks)
    seen.set(declaration.id, lists)
  }
  return seen
})

// `declare module "a.b"` names one module, whatever its specifier spells.
function segmentsOf(name: Node): string[] {
  return dottedName(name)?.split(".") ?? [name.text]
}

/** `read`, which reads the blocks of each namespace once. */
export function oncePerNamespace<T extends {}>(
  read: (blocks: readonly Node[]) => T,
): (blocks: readonly Node[]) => T {
  const answers = new WeakMap<readonly Node[], T>()
  return (blocks) => {
    let answer = answers.get(blocks)
    if (answer === undefined) {
      answer = read(blocks)
      answers.set(blocks, answer)
    }
    return answer
  }
}

/** The statements of a namespace's blocks that export what they declare. */
export function exportsAmong(blocks: readonly Node[]): Node[] {
  return blocks.flatMap((block) =>
    block.namedChildren.filter((statement) => statement?.type === "export_statement"),
  )
}

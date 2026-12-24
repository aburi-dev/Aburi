import type { Node } from "web-tree-sitter"
import { Unread } from "./unread"

/** How a node reads in an S-expression: its whole text, empty to leave it out, or a level of its own. */
export type SyntaxReading = string | SyntaxLevel

export interface SyntaxLevel {
  readonly type: string
  /** What the level holds, in order: a node still to be read, or text. */
  readonly parts: readonly (Node | string)[]
  /** Whether the level is left out when nothing it holds is written. */
  readonly omittedWhenEmpty: boolean
}

/** A node read as a level of the named nodes it holds and those of its tokens `keepsToken` keeps. */
export function levelOf(
  node: Node,
  keepsToken: (token: Node) => boolean,
  type: string = node.type,
): SyntaxLevel {
  const parts: (Node | string)[] = []
  for (const child of node.children) {
    if (child.isNamed) parts.push(child)
    else if (keepsToken(child)) parts.push(JSON.stringify(child.type))
  }
  // An ERROR whose parts are all left out would leave a bare level: a stray `)` read as an edit.
  return { type, parts, omittedWhenEmpty: node.type === "ERROR" }
}

/** The S-expression of a tree, `(type part part)`, each node read by `read`. */
export function sExpression(root: Node, read: (node: Node) => SyntaxReading): string {
  const written: string[] = []
  const unread = new Unread<Node | string | OpenLevel>([root])
  for (const part of unread) {
    if (part instanceof OpenLevel) {
      part.close(written)
      continue
    }
    const reading = typeof part === "string" ? part : read(part)
    if (typeof reading !== "string") {
      unread.add([new OpenLevel(reading, written)])
      unread.add(reading.parts)
    } else if (reading.length > 0) {
      written.push(reading)
    }
  }
  return written.join(" ")
}

/** A level whose parts are being written, which ends once they are. */
class OpenLevel {
  readonly #opening: number
  readonly #omittedWhenEmpty: boolean

  constructor(level: SyntaxLevel, written: string[]) {
    this.#opening = written.push(`(${level.type}`) - 1
    this.#omittedWhenEmpty = level.omittedWhenEmpty
  }

  close(written: string[]): void {
    const last = written.length - 1
    if (this.#omittedWhenEmpty && last === this.#opening) written.pop()
    else written[last] += ")"
  }
}

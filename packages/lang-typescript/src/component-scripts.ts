import type { Node, Tree } from "web-tree-sitter"
import { closersOf, codeLeftOpen, type Opener } from "./code-lexing"
import type { ComponentProblem, ComponentScript } from "./component-markup"

/** What the grammar reads of a component file. */
export interface ComponentText {
  /**
   * The file with everything outside its scripts turned to spaces but its line breaks, so each
   * script keeps its offsets, lines and columns, and with the anchor and separators written there.
   */
  readonly text: string
  /**
   * Where a `;` is written before every script, which gives a component that runs nothing a node
   * of its own; null where the file has no markup there but line breaks.
   */
  readonly anchor: number | null
}

/** A component's text with `separators` written after the scripts they are keyed by. */
export function maskedToScripts(
  source: string,
  scripts: readonly ComponentScript[],
  separators: ReadonlyMap<ComponentScript, string> = new Map(),
): ComponentText {
  const pieces: string[] = []
  let anchor: number | null = null
  let at = 0
  let previous: ComponentScript | null = null
  for (const next of [...scripts, null]) {
    const markup = blankedWriting(
      source.slice(at, next?.start ?? source.length),
      previous === null ? ";" : (separators.get(previous) ?? ""),
    )
    if (previous === null && markup.through > 0) anchor = at + markup.through - 1
    pieces.push(markup.text)
    if (next !== null) pieces.push(source.slice(next.start, next.end))
    at = next?.end ?? source.length
    previous = next
  }
  return { text: pieces.join(""), anchor }
}

/**
 * Markup as spaces but its line breaks, with `written` in its first other code units, and just
 * past the last unit written, or 0 for none.
 */
function blankedWriting(markup: string, written: string): { text: string; through: number } {
  const blank = markup.replace(/[^\n\r]/g, " ")
  if (written === "") return { text: blank, through: 0 }
  let text = ""
  let at = 0
  for (let next = 0; next < written.length && at < blank.length; at++) {
    const unit = blank[at] ?? ""
    text += unit === " " ? written[next++] : unit
  }
  return { text: text + blank.slice(at), through: at }
}

/**
 * How a script is ended where the compiler parses it apart from the others: what its code leaves
 * open is closed, then the statement it ends with.
 */
export function scriptEnding(
  source: string,
  script: ComponentScript,
): { separator: string; problems: ComponentProblem[] } {
  const open = codeLeftOpen(source, script.start, script.end)
  const problems: ComponentProblem[] = []
  for (const { opener, offset } of open) {
    const written = UNCLOSED[opener]
    if (written !== null) problems.push({ offset, message: `unclosed ${written}` })
  }
  return { separator: `${closersOf(open)};`, problems }
}

// A line comment is closed by the end tag.
const UNCLOSED: Readonly<Record<Opener, string | null>> = {
  "{": "{",
  "(": "(",
  "[": "[",
  "${": "${",
  "`": "template literal",
  "'": "string",
  '"': "string",
  "/": "regular expression",
  "/*": "comment",
  "//": null,
}

/**
 * The scripts a top-level statement or comment starts in and runs on into the code of a later
 * script from. One that runs on into the markup alone takes no code that is not its own.
 */
export function scriptsCrossed(tree: Tree, scripts: readonly ComponentScript[]): ComponentScript[] {
  const crossed = new Set<ComponentScript>()
  for (const statement of tree.rootNode.namedChildren) {
    if (statement === null) continue
    const index = scripts.findIndex(
      ({ start, end }) => statement.startIndex >= start && statement.startIndex < end,
    )
    const [script, next] = [scripts[index], scripts[index + 1]]
    if (script !== undefined && next !== undefined && statement.endIndex > next.start) {
      crossed.add(script)
    }
  }
  return [...crossed]
}

/** The script whose code holds the code unit at `offset`, or null. */
export function scriptHolding(
  scripts: readonly ComponentScript[],
  offset: number,
): ComponentScript | null {
  return scripts.find(({ start, end }) => offset >= start && offset < end) ?? null
}

/** What a component file's tree was read from. */
export interface ComponentReading {
  readonly scripts: readonly ComponentScript[]
  readonly anchor: number | null
}

const COMPONENTS = new WeakMap<Tree, ComponentReading>()

export function rememberComponent(tree: Tree, reading: ComponentReading): void {
  COMPONENTS.set(tree, reading)
}

/** What a component file's tree was read from, or null for a module file's. */
export function componentOf(tree: Tree): ComponentReading | null {
  return COMPONENTS.get(tree) ?? null
}

/**
 * The row the node's own code ends on. A statement a separator ended takes in the text written
 * after its script, so its code ends before that.
 */
export function writtenEndRow(node: Node): number {
  const scripts = COMPONENTS.get(node.tree)?.scripts
  const script = scripts === undefined ? null : scriptHolding(scripts, node.startIndex)
  if (script === null || node.endIndex <= script.end) return node.endPosition.row
  const own = node.text.slice(0, script.end - node.startIndex).trimEnd()
  return node.startPosition.row + (own.match(/\n/g)?.length ?? 0)
}

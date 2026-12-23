import { childrenBelow, Unread } from "@aburi/tree-sitter-support"
import type { VocabRegistry } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { describeCallee } from "./callee"
import { importedValueOf } from "./name-binding"
import { LOOP_KINDS } from "./rules"
import { writtenCallee } from "./typed-tag"

/** What says whether a module's export never returns to its caller. */
export type ExitCalls = Pick<VocabRegistry, "isExitCall">

export const NO_EXIT_CALLS: ExitCalls = { isExitCall: () => false }

// A host older than this plugin passes a registry without `isExitCall`. Refused here, the scan ends
// naming the host, where the walk would throw in each file that calls an import and withdraw it.
export function assertAnswersExitCalls(registry: VocabRegistry): void {
  if (typeof registry.isExitCall === "function") return
  throw new Error(
    "the host's plugin registry has no isExitCall, which this @aburi/lang-typescript reads to tell whether a call returns. Update @aburi/cli to the version released with it.",
  )
}

export function containsEarlyExit(node: Node, exitCalls: ExitCalls): boolean {
  const unread = new Unread<ScopedNode>([{ node, scope: { ...NO_INNER_TARGETS, exitCalls } }])
  for (const at of unread) {
    // Read first, for a call's callee is climbed from and this notes the callee's parent.
    const children = childrenBelow(at.node)
    const exits = exitsAt(at)
    if (exits === true) return true
    if (exits === false) continue
    const scope = scopeInside(at.node, at.scope)
    unread.add(children.map((child) => ({ node: child, scope })))
  }
  return false
}

interface ScopedNode {
  readonly node: Node
  readonly scope: ExitScope
}

interface ExitScope {
  readonly exitCalls: ExitCalls
  readonly inFunction: boolean
  readonly inLoop: boolean
  readonly inSwitch: boolean
  readonly labels: readonly string[]
}

const NO_INNER_TARGETS: Omit<ExitScope, "exitCalls"> = {
  inFunction: false,
  inLoop: false,
  inSwitch: false,
  labels: [],
}

const EXIT_BOUNDARIES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "function_declaration",
  "generator_function",
  "generator_function_declaration",
  "method_definition",
  "class_static_block",
])

/** Whether the node leaves what is read, or null where only what it holds can tell. */
function exitsAt({ node, scope }: ScopedNode): boolean | null {
  switch (node.type) {
    case "throw_statement":
      return true
    case "return_statement":
      return scope.inFunction ? null : true
    case "break_statement":
    case "continue_statement": {
      if (scope.inFunction) return false
      const label = node.childForFieldName("label")
      if (label !== null) return !scope.labels.includes(label.text)
      return node.type === "break_statement" ? !scope.inLoop && !scope.inSwitch : !scope.inLoop
    }
    case "call_expression": {
      const callee = writtenCallee(node)
      return callee !== null && callsExit(callee, scope.exitCalls) ? true : null
    }
    default:
      return null
  }
}

function callsExit(callee: Node, exitCalls: ExitCalls): boolean {
  if (describeCallee(callee)?.target === "process.exit") return true
  // A call a plugin declares never returns is read through the import that binds it, so a local of
  // the same name does not count.
  const imported = importedValueOf(callee)
  return imported !== null && exitCalls.isExitCall(imported.module, imported.exported)
}

function scopeInside(node: Node, scope: ExitScope): ExitScope {
  if (EXIT_BOUNDARIES.has(node.type)) return { ...scope, inFunction: true }
  if (LOOP_KINDS.has(node.type)) return { ...scope, inLoop: true }
  if (node.type === "switch_statement") return { ...scope, inSwitch: true }
  if (node.type === "labeled_statement") {
    const label = node.childForFieldName("label")
    if (label !== null) return { ...scope, labels: [...scope.labels, label.text] }
  }
  return scope
}

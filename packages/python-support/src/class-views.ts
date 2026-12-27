import {
  type Ahead,
  asParserNode,
  joinAhead,
  parentOf,
  roleClassification,
  throughParentheses,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type {
  FrameworkClassifyContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { decoratorNodesOf } from "./ast"
import { type Lineage, lineageOf } from "./lineage"
import { type PythonFile, pythonFileOf } from "./reading"

/** One method and the path, under the class's own, that a method of a class view answers. */
export interface ServedAt {
  readonly method: string
  readonly path: string
}

/** What a class whose instances answer requests serves wherever a route names it. */
export interface ClassView {
  /** What the framework calls such a class, which ends its `extKind`. */
  readonly role: string
  /** What says so. */
  readonly evidence: string
  /** What a method the class writes answers; empty for one that answers nothing by itself. */
  serves(method: string, definition: Node): readonly ServedAt[]
  /** What the framework's own bases answer, by the method the workspace would override. */
  readonly provided: ReadonlyMap<string, readonly ServedAt[]>
  /** What runs ahead of a method, `definition` being null for one of the framework's own bases. */
  aheadOf(method: string, definition: Node | null): Ahead
}

export interface ClassViewFramework {
  readonly prefix: string
  /** What a class is to the framework; null for one it does not know. */
  viewOf(lineage: Lineage): ClassView | null
}

type Classify = (
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
) => SymbolClassification | null

interface ReadView {
  readonly view: ClassView
  readonly lineage: Lineage
}

/** Reads a class, or a method of one, as `framework` answers requests with it. */
export function classViewClassifier(framework: ClassViewFramework): Classify {
  const known = new WeakMap<PythonFile, Map<number, ReadView | null>>()
  const read = (definition: Node, file: PythonFile): ReadView | null => {
    const inFile = known.get(file) ?? new Map<number, ReadView | null>()
    known.set(file, inFile)
    let found = inFile.get(definition.id)
    if (found === undefined) {
      const lineage = lineageOf(definition, file)
      const view = framework.viewOf(lineage)
      found = view === null ? null : { view, lineage }
      inFile.set(definition.id, found)
    }
    return found
  }
  return (symbol, ctx) => {
    if (symbol.kind !== "class" && symbol.kind !== "method") return null
    const node = asParserNode(symbol.fullNode)
    if (node === null) return null
    const file = pythonFileOf(ctx, node)
    if (node.type === "class_definition") {
      const found = read(node, file)
      return found === null ? null : classSymbol(found, framework)
    }
    if (node.type !== "function_definition") return null
    const owner = classHolding(node)
    const found = owner === null ? null : read(owner, file)
    return found === null ? null : methodSymbol(node, found.view, framework)
  }
}

/** The class whose body a method is written in. */
function classHolding(method: Node): Node | null {
  const above = parentOf(method)
  const body = above?.type === "decorated_definition" ? parentOf(above) : above
  const holder = body?.type === "block" ? parentOf(body) : null
  return holder?.type === "class_definition" ? holder : null
}

function classSymbol(
  { view, lineage }: ReadView,
  { prefix }: ClassViewFramework,
): SymbolClassification {
  const provided = [...view.provided].filter(([method]) => lineage.method(method) === null)
  const ahead = joinAhead(provided.map(([method]) => view.aheadOf(method, null)))
  return {
    ...viewClassification(`${prefix}:${view.role}`, view.evidence, eachOnce(ahead)),
    routes: [
      // A class answers only where a route names it.
      { kind: "scope", protocol: "http", at: [] },
      ...provided.flatMap(([, served]) =>
        served.map((each): RouteDeclaration => ({ kind: "endpoint", protocol: "http", ...each })),
      ),
    ],
  }
}

/** What runs ahead of every method a base answers, which most classes say of all alike. */
function eachOnce(ahead: Ahead): Ahead {
  return { ...ahead, names: [...new Set(ahead.names)] }
}

function methodSymbol(
  definition: Node,
  view: ClassView,
  { prefix }: ClassViewFramework,
): SymbolClassification | null {
  const name = definition.childForFieldName("name")?.text ?? ""
  const served = view.serves(name, definition)
  if (served.length === 0) return null
  return {
    ...viewClassification(`${prefix}:${view.role}-method`, name, view.aheadOf(name, definition)),
    routes: served.map(
      (each): RouteDeclaration => ({ kind: "endpoint", protocol: "http", member: true, ...each }),
    ),
  }
}

/** What each decorator written above a definition applies, outermost first. */
export function decoratorsAbove(definition: Node): Node[] {
  const statement = parentOf(definition)
  return (statement === null ? [] : decoratorNodesOf(statement)).flatMap((decorator) =>
    writtenChildren(decorator).slice(0, 1).map(throughParentheses),
  )
}

function viewClassification(extKind: string, evidence: string, ahead: Ahead): SymbolClassification {
  return roleClassification({ extKind, evidence: [evidence], confidence: "high", ahead })
}

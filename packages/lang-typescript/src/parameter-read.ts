import { propertyKeyName } from "@aburi/core"
import type { ParameterRead } from "@aburi/types"
import type { Node, Tree } from "web-tree-sitter"
import { bindingOf, FUNCTION_SCOPES, type NameBinding, PARAMETER_TYPES } from "./name-binding"

/**
 * What a binding reads of a parameter, declared by a function no other function encloses: the
 * parameter itself, or the property a pattern reads straight off it, in the parameter list or in a
 * `const` of the body (`const { fetch } = event`).
 */
export function outermostParameterOf(binding: NameBinding, name: string): ParameterRead | null {
  const [declaration, ...others] = binding.declarations
  if (declaration === undefined || others.length > 0) return null
  if (declaration.type === "variable_declarator") return parameterReadBy(declaration, name)
  const fn = binding.scope
  if (!FUNCTION_SCOPES.has(fn.type) || isEnclosed(fn)) return null
  // An arrow declares its lone parameter without parentheses, a function expression its own name.
  if (declaration.id === fn.id) return fn.type === "arrow_function" ? { index: 0 } : null
  if (!PARAMETER_TYPES.has(declaration.type)) return null
  const index = positionOf(declaration)
  const pattern = declaration.childForFieldName("pattern")
  if (index < 0 || pattern === null) return null
  if (pattern.type === "identifier") return { index }
  const key = keyReading(pattern, name)
  return key === null ? null : { index, key }
}

function parameterReadBy(declarator: Node, name: string): ParameterRead | null {
  const pattern = declarator.childForFieldName("name")
  const source = declarator.childForFieldName("value")
  if (declarator.parent?.childForFieldName("kind")?.type !== "const") return null
  if (pattern === null || source?.type !== "identifier") return null
  const key = keyReading(pattern, name)
  const binding = key === null ? null : bindingOf(source, source.text)
  // `const { a } = a` would read itself.
  if (key === null || binding?.declarations.some(isDeclarator) !== false) return null
  const parameter = outermostParameterOf(binding, source.text)
  return parameter === null || parameter.key !== undefined ? null : { ...parameter, key }
}

function isDeclarator(declaration: Node): boolean {
  return declaration.type === "variable_declarator"
}

function positionOf(parameter: Node): number {
  const written = (parameter.parent?.namedChildren ?? []).filter(
    (child) =>
      child !== null &&
      PARAMETER_TYPES.has(child.type) &&
      child.childForFieldName("pattern")?.type !== "this",
  )
  return written.findIndex((child) => child?.id === parameter.id)
}

/** The key of an object pattern whose value `name` is bound to, a default aside. */
function keyReading(pattern: Node, name: string): string | null {
  if (pattern.type !== "object_pattern") return null
  for (const entry of pattern.namedChildren) {
    if (entry === null) continue
    if (entry.type === "pair_pattern") {
      const key = entry.childForFieldName("key")
      if (withoutDefault(entry.childForFieldName("value"))?.text !== name) continue
      return key === null ? null : propertyKeyName(key)
    } else if (entry.type !== "rest_pattern" && withoutDefault(entry)?.text === name) return name
  }
  return null
}

function withoutDefault(entry: Node | null): Node | null {
  return entry?.type === "assignment_pattern" || entry?.type === "object_assignment_pattern"
    ? entry.childForFieldName("left")
    : entry
}

const enclosedByTree = new WeakMap<Tree, Map<number, boolean>>()

// Handlers written along one chain share what is above them, and a parent costs its depth.
function isEnclosed(fn: Node): boolean {
  let known = enclosedByTree.get(fn.tree)
  if (known === undefined) {
    known = new Map()
    enclosedByTree.set(fn.tree, known)
  }
  const climbed: number[] = []
  let node = fn
  let enclosed = known.get(node.id)
  while (enclosed === undefined) {
    climbed.push(node.id)
    const parent = node.parent
    if (parent === null) enclosed = false
    else if (FUNCTION_SCOPES.has(parent.type)) enclosed = true
    else {
      node = parent
      enclosed = known.get(node.id)
    }
  }
  for (const id of climbed) known.set(id, enclosed)
  return enclosed
}

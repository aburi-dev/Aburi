import { throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Node } from "web-tree-sitter"
import { dottedName } from "./ast"
import { stringValueOf } from "./strings"

// Forms that wrap the type a value has rather than naming one: what they hold is the value's type.
const WRAPPING_FORMS: ReadonlySet<string> = new Set([
  "Optional",
  "Annotated",
  "Final",
  "ClassVar",
  "Required",
  "NotRequired",
  "ReadOnly",
])

/**
 * The named type an annotation gives a value, type arguments aside: `Repo` for `Repo`,
 * `Optional[Repo]`, `Repo | None`, `Annotated[Repo, …]` and `"Repo"`, and `app.Repo` for `app.Repo`.
 * Null for a union of two types, a callable, a literal, a wrapping form written bare (`Final`),
 * which leaves the type to the value, and anything else that is not one name.
 */
export function namedTypeOf(annotation: Node): string | null {
  // Each annotation read is written inside the one before it, or the climb down would not end.
  let read = readAnnotation(annotation)
  while (read !== null && typeof read !== "string") read = readAnnotation(read)
  return read
}

// The name an annotation gives, or the annotation written inside it that says what the value is.
function readAnnotation(annotation: Node): Node | string | null {
  const written = annotation.type === "type" ? writtenChildren(annotation)[0] : annotation
  if (written === undefined) return null
  const node = throughParentheses(written)
  switch (node.type) {
    case "identifier":
    case "attribute":
      return typeNamed(dottedName(node))
    case "type":
      return node
    case "string": {
      const value = stringValueOf(node)
      return value === null ? null : namedTypeOfText(value)
    }
    case "generic_type": {
      const [head, parameters] = writtenChildren(node)
      if (head === undefined) return null
      const name = dottedName(head)
      const args = parameters === undefined ? [] : writtenChildren(parameters)
      return name === null ? null : genericType(name, args)
    }
    case "subscript": {
      const value = node.childForFieldName("value")
      const name = value === null ? null : dottedName(value)
      return name === null ? null : genericType(name, node.childrenForFieldName("subscript"))
    }
    case "binary_operator":
      return isUnion(node) ? unionType(unionMembers(node)) : null
    default:
      return null
  }
}

function typeNamed(name: string | null): string | null {
  return name === null || WRAPPING_FORMS.has(name.slice(name.lastIndexOf(".") + 1)) ? null : name
}

function genericType(name: string, args: readonly Node[]): Node | string | null {
  const form = name.slice(name.lastIndexOf(".") + 1)
  if (form === "Union") return unionType(args)
  return WRAPPING_FORMS.has(form) ? (args[0] ?? null) : name
}

/** The types a union written with `|` joins, in the order written; the type itself where it is none. */
export function unionMembers(type: Node): Node[] {
  const members: Node[] = []
  const unread = new Unread([type])
  for (const at of unread) {
    const inner = throughParentheses(at.type === "type" ? (writtenChildren(at)[0] ?? at) : at)
    if (!isUnion(inner)) {
      members.push(inner)
      continue
    }
    const left = inner.childForFieldName("left")
    const right = inner.childForFieldName("right")
    unread.add([left, right].filter((side) => side !== null))
  }
  return members
}

function isUnion(node: Node): boolean {
  return node.type === "binary_operator" && node.childForFieldName("operator")?.type === "|"
}

// `X | None` and `Union[X, None]` are a value of `X` wherever a member is called on it.
function unionType(members: readonly Node[]): Node | null {
  const named = members.filter((member) => !isNone(member))
  const [only, ...more] = named
  return only === undefined || more.length > 0 ? null : only
}

function isNone(node: Node): boolean {
  const written = node.type === "type" ? writtenChildren(node)[0] : node
  return written?.type === "none"
}

const NAME = String.raw`[\p{L}\p{Nl}_][\p{L}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}]*`
const DOTTED_NAME = new RegExp(String.raw`^${NAME}(?:\.${NAME})*$`, "u")

// A forward reference spells the annotation in a string, which the parser leaves unread.
function namedTypeOfText(text: string): string | null {
  const members = text
    .split("|")
    .map((member) => member.trim())
    .filter((member) => member !== "None")
  const [only, ...more] = members
  if (only === undefined || more.length > 0) return null
  const optional = /^(?:[\w.]+\.)?Optional\[(.*)\]$/u.exec(only)?.[1]?.trim()
  const named = optional ?? only
  return DOTTED_NAME.test(named) ? typeNamed(named) : null
}

/**
 * The class a call constructs, as its callee spells it: a callee whose last name is written in
 * CapWords, as Python's naming convention writes a class and no function.
 */
export function constructedClassOf(value: Node): string | null {
  const call = throughParentheses(value)
  if (call.type !== "call") return null
  const callee = call.childForFieldName("function")
  const name = callee === null ? null : dottedName(throughParentheses(callee))
  if (name === null) return null
  const last = name.slice(name.lastIndexOf(".") + 1)
  return isCapWords(last) ? name : null
}

export function isCapWords(name: string): boolean {
  const first = name.codePointAt(0)
  if (first === undefined) return false
  const letter = String.fromCodePoint(first)
  return letter !== letter.toLowerCase() && letter === letter.toUpperCase()
}

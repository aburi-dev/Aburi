import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import { type Descent, resultOf } from "./descent"
import { compareCodeUnit } from "./order"
import { propertyKeyName } from "./property-key"
import { readStaticString, readTemplatePieces } from "./string-literal"
import { type SyntaxNode, unwrapValue, writtenChildren } from "./syntax-node"

/** What stands for an argument, a member or an operand that is not spelled out: a function, above all. */
export const UNREAD_VALUE = "…"

/**
 * A value as one line of text, null for one that is not spelled out. Composed from the tree rather
 * than copied from the source, so that the line breaks, comments, quotes, parentheses and key order
 * an author or a formatter picks are not in it.
 */
export function* valueText(written: SyntaxNode): Descent<string | null> {
  const value = unwrapValue(written)
  switch (value.type) {
    case "identifier":
    case "shorthand_property_identifier":
    case "this":
    case "meta_property":
    case "number":
    case "true":
    case "false":
    case "null":
    case "undefined":
    case "regex":
      return value.text
    case "string":
    case "template_string":
      return yield* resultOf(stringText(value))
    case "member_expression":
    case "subscript_expression": {
      const object = value.childForFieldName("object")
      return `${yield* resultOf(calledText(object))}.${memberKey(value)}`
    }
    case "call_expression": {
      const args = writtenChildren(value.childForFieldName("arguments"))
      return yield* resultOf(callText(value, args))
    }
    case "new_expression": {
      const made = yield* resultOf(calledText(value.childForFieldName("constructor")))
      const args = writtenChildren(value.childForFieldName("arguments"))
      return `new ${made}(${yield* resultOf(listText(args))})`
    }
    case "spread_element": {
      const [spread] = writtenChildren(value)
      return `...${yield* resultOf(calledText(spread ?? null))}`
    }
    case "array":
      return `[${yield* resultOf(listText(writtenChildren(value)))}]`
    case "object":
      return yield* resultOf(objectText(value))
    case "unary_expression": {
      const operator = value.childForFieldName("operator")?.text ?? ""
      const operand = yield* resultOf(operandText(value.childForFieldName("argument")))
      return /\w$/.test(operator) ? `${operator} ${operand}` : `${operator}${operand}`
    }
    case "await_expression": {
      const [awaited] = writtenChildren(value)
      return `await ${yield* resultOf(operandText(awaited ?? null))}`
    }
    case "binary_expression": {
      const operator = operatorOf(value)
      const left = yield* resultOf(operandText(value.childForFieldName("left"), operator))
      const right = yield* resultOf(operandText(value.childForFieldName("right")))
      return `${left} ${operator} ${right}`
    }
    case "ternary_expression": {
      const parts: string[] = []
      for (const field of ["condition", "consequence", "alternative"]) {
        parts.push(yield* resultOf(operandText(value.childForFieldName(field))))
      }
      return `${parts[0]} ? ${parts[1]} : ${parts[2]}`
    }
    default:
      return null
  }
}

/** A call by its callee and `args`, null standing for one its caller names apart. */
export function* callText(call: SyntaxNode, args: readonly (SyntaxNode | null)[]): Descent<string> {
  const callee = yield* resultOf(calledText(call.childForFieldName("function")))
  return `${callee}(${yield* resultOf(listText(args))})`
}

function* listText(values: readonly (SyntaxNode | null)[]): Descent<string> {
  const texts: string[] = []
  for (const value of values) {
    texts.push(value === null ? UNREAD_VALUE : yield* resultOf(textOrUnread(value)))
  }
  return texts.join(", ")
}

function* textOrUnread(value: SyntaxNode | null): Descent<string> {
  return (value === null ? null : yield* resultOf(valueText(value))) ?? UNREAD_VALUE
}

const OPERATIONS: ReadonlySet<string> = new Set(["binary_expression", "ternary_expression"])

const PREFIXED: ReadonlySet<string> = new Set(["unary_expression", "await_expression"])

/**
 * What a call calls, a member is read off or a spread spreads, `<computed>` where the text would
 * not say.
 */
function* calledText(value: SyntaxNode | null): Descent<string> {
  const text = value === null ? null : yield* resultOf(valueText(value))
  if (value === null || text === null) return COMPUTED_TARGET_SEGMENT
  const { type } = unwrapValue(value)
  return OPERATIONS.has(type) || PREFIXED.has(type) ? `(${text})` : text
}

/**
 * An operand, an operation in parentheses whether or not the source needs them there: a formatter
 * adds and drops those that change nothing. A run of one operator reads as it is written.
 */
function* operandText(value: SyntaxNode | null, leftOf?: string): Descent<string> {
  const text = yield* resultOf(textOrUnread(value))
  const operand = value === null ? null : unwrapValue(value)
  if (operand === null || !OPERATIONS.has(operand.type)) return text
  const continues = operand.type === "binary_expression" && operatorOf(operand) === leftOf
  return continues ? text : `(${text})`
}

function operatorOf(operation: SyntaxNode): string {
  return operation.childForFieldName("operator")?.text ?? ""
}

/** In double quotes, so a formatter flipping quotes leaves it as it was; in backticks only with a substitution. */
function* stringText(value: SyntaxNode): Descent<string | null> {
  const text = readStaticString(value)
  if (text !== null) return JSON.stringify(text)
  const pieces = readTemplatePieces(value)
  if (pieces === null) return null
  const substitutions = writtenChildren(value).filter(
    (child) => child.type === "template_substitution",
  )
  let template = templateText(pieces[0] ?? "")
  for (const [index, substitution] of substitutions.entries()) {
    const [substituted] = writtenChildren(substitution)
    template += `\${${yield* resultOf(textOrUnread(substituted ?? null))}}`
    template += templateText(pieces[index + 1] ?? "")
  }
  return `\`${template}\``
}

function templateText(piece: string): string {
  const escaped = JSON.stringify(piece).slice(1, -1).replaceAll('\\"', '"')
  return escaped.replace(/`|\$(?=\{)/g, "\\$&")
}

/** The members in key order, but across a spread or a computed key, which what follows may override. */
function* objectText(object: SyntaxNode): Descent<string> {
  const members: { readonly run: number; readonly key: string; readonly text: string }[] = []
  let run = 0
  for (const member of writtenChildren(object)) {
    const key = memberName(member)
    const text = yield* resultOf(memberText(member, key))
    if (key === null) run++
    members.push({ run, key: key ?? "", text })
    if (key === null) run++
  }
  if (members.length === 0) return "{}"
  members.sort((a, b) => a.run - b.run || compareCodeUnit(a.key, b.key))
  return `{ ${members.map(({ text }) => text).join(", ")} }`
}

function memberName(member: SyntaxNode): string | null {
  if (member.type === "shorthand_property_identifier") return member.text
  const key = keyOf(member)
  return key === null ? null : propertyKeyName(key)
}

function keyOf(member: SyntaxNode): SyntaxNode | null {
  if (member.type === "pair") return member.childForFieldName("key")
  return member.type === "method_definition" ? member.childForFieldName("name") : null
}

const IDENTIFIER_NAME = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200c\u200d]*$/u

function* memberText(member: SyntaxNode, name: string | null): Descent<string> {
  if (member.type !== "pair" && member.type !== "method_definition") {
    return yield* resultOf(textOrUnread(member))
  }
  const key =
    name === null
      ? `[${yield* resultOf(computedKeyText(member))}]`
      : IDENTIFIER_NAME.test(name)
        ? name
        : JSON.stringify(name)
  // A method and a property holding a function are one member written two ways.
  const value = member.type === "pair" ? member.childForFieldName("value") : null
  return `${key}: ${yield* resultOf(textOrUnread(value))}`
}

function* computedKeyText(member: SyntaxNode): Descent<string> {
  const key = keyOf(member)
  const [expression] = key === null ? [] : writtenChildren(key)
  return yield* resultOf(textOrUnread(expression ?? null))
}

function memberKey(member: SyntaxNode): string {
  if (member.type === "member_expression") {
    const property = member.childForFieldName("property")?.text ?? ""
    return property.length > 0 ? property : COMPUTED_TARGET_SEGMENT
  }
  const index = member.childForFieldName("index")
  if (index === null) return COMPUTED_TARGET_SEGMENT
  const key = unwrapValue(index)
  if (key.type === "number") return key.text
  const text = readStaticString(key)
  return text === null || text.length === 0 ? COMPUTED_TARGET_SEGMENT : text
}

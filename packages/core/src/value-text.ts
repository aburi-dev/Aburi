import { COMPUTED_TARGET_SEGMENT } from "@aburi/types"
import { type Descent, resultOf } from "./descent"
import { canonicalNumber } from "./number-literal"
import { compareCodeUnit } from "./order"
import { propertyKeyName } from "./property-key"
import { readStaticString, readTemplatePieces } from "./string-literal"
import {
  calledNode,
  prefixBoundToCallee,
  prefixOperand,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "./syntax-node"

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
    // `import("./users")` calls the keyword.
    case "import":
    case "meta_property":
    case "true":
    case "false":
    case "null":
    case "undefined":
      return value.text
    case "regex":
      return regexText(value)
    case "number":
      return canonicalNumber(value.text)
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
      return yield* resultOf(objectText(writtenChildren(value)))
    case "unary_expression": {
      const operand = yield* resultOf(operandText(value.childForFieldName("argument")))
      return `${operatorPrefix(operatorOf(value))}${operand}`
    }
    case "await_expression": {
      const [awaited] = writtenChildren(value)
      return `await ${yield* resultOf(operandText(awaited ?? null))}`
    }
    case "binary_expression": {
      const operator = operatorOf(value)
      const left = yield* resultOf(operandText(value.childForFieldName("left"), operator))
      const joined = LOGICAL_OPERATORS.has(operator) ? operator : undefined
      const right = yield* resultOf(operandText(value.childForFieldName("right"), joined))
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

/** The flags in the order a formatter sorts them into. */
function regexText(value: SyntaxNode): string {
  const flags = value.childForFieldName("flags")?.text ?? ""
  return `${value.text.slice(0, value.text.length - flags.length)}${[...flags].sort().join("")}`
}

/** Their operands may be grouped either way, so a formatter drops the parentheses around the right one. */
const LOGICAL_OPERATORS: ReadonlySet<string> = new Set(["&&", "||", "??"])

/** A call by its callee and `args`, null standing for one its caller names apart. */
export function* callText(call: SyntaxNode, args: readonly (SyntaxNode | null)[]): Descent<string> {
  const callee = yield* resultOf(calledText(calledNode(call)))
  return `${prefixText(call)}${callee}(${yield* resultOf(listText(args))})`
}

/** The `await` or the operators the grammar binds to a typed call's callee, which apply to the call. */
function prefixText(call: SyntaxNode): string {
  let text = ""
  for (let at = prefixBoundToCallee(call); at !== null; at = prefixBelow(at)) {
    text += at.type === "await_expression" ? "await " : operatorPrefix(operatorOf(at))
  }
  return text
}

function prefixBelow(prefix: SyntaxNode): SyntaxNode | null {
  const operand = prefixOperand(prefix)
  return operand !== null && prefixOperand(operand) !== null ? operand : null
}

function operatorPrefix(operator: string): string {
  return /\w$/.test(operator) ? `${operator} ` : operator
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
  const called = unwrapValue(value)
  const grouped =
    OPERATIONS.has(called.type) || PREFIXED.has(called.type) || prefixBoundToCallee(called) !== null
  return grouped ? `(${text})` : text
}

/**
 * An operand, an operation in parentheses whether or not the source needs them there: a formatter
 * adds and drops those that change nothing. A run of one operator reads as it is written.
 */
function* operandText(value: SyntaxNode | null, runOf?: string): Descent<string> {
  const text = yield* resultOf(textOrUnread(value))
  const operand = value === null ? null : unwrapValue(value)
  if (operand === null || !OPERATIONS.has(operand.type)) return text
  const continues = operand.type === "binary_expression" && operatorOf(operand) === runOf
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
function* objectText(written: readonly SyntaxNode[]): Descent<string> {
  const members: { readonly run: number; readonly key: string; readonly text: string }[] = []
  let run = 0
  for (const member of written) {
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

/** An options argument without its members named `apart`, null where that leaves nothing. */
export function* optionsText(written: SyntaxNode, apart: string): Descent<string | null> {
  const options = unwrapValue(written)
  if (options.type !== "object") return yield* resultOf(textOrUnread(options))
  const others = writtenChildren(options).filter((member) => memberName(member) !== apart)
  return others.length === 0 ? null : yield* resultOf(objectText(others))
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

/** The member a member or index expression reads, `<computed>` where only a run says which. */
export function memberKey(member: SyntaxNode): string {
  if (member.type === "member_expression") {
    const property = member.childForFieldName("property")?.text ?? ""
    return property.length > 0 ? property : COMPUTED_TARGET_SEGMENT
  }
  const index = member.childForFieldName("index")
  if (index === null) return COMPUTED_TARGET_SEGMENT
  const key = unwrapValue(index)
  if (key.type === "number") return canonicalNumber(key.text)
  const text = readStaticString(key)
  return text === null || text.length === 0 ? COMPUTED_TARGET_SEGMENT : text
}

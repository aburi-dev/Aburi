import { GENERATED_DEPTH } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { valuesReturnedBy } from "../src/function-scope"
import { isHandlerShaped } from "../src/handler-shape"
import { middlewareNames } from "../src/middleware-names"
import { referenceCalls } from "../src/reference-calls"
import {
  anyCallCalleeMatches,
  asSyntaxNode,
  calleeLeaf,
  calleeName,
  calleeText,
  chainCalls,
  declaratorValue,
  declaredFunction,
  findFirstDescendantOfType,
  findNamedChildOfType,
  receiverChain,
  type SyntaxNode,
  statementCall,
  syntaxTreeRoot,
  unwrapValue,
  walkNodes,
  walkReceiverChain,
  writtenChildren,
} from "../src/syntax-node"

function node(overrides: Partial<SyntaxNode> = {}): SyntaxNode {
  return {
    type: "call_expression",
    text: "",
    namedChildren: [],
    children: [],
    childForFieldName: () => null,
    startPosition: { row: 0 },
    ...overrides,
  }
}

/** A `call_expression` whose `function` field is `callee` and whose other fields are absent. */
function callWith(callee: SyntaxNode | null): SyntaxNode {
  return node({ childForFieldName: (name) => (name === "function" ? callee : null) })
}

const identifier = (text: string) => node({ type: "identifier", text })
const withFields = (type: string, fields: Record<string, SyntaxNode>) =>
  node({ type, childForFieldName: (name) => fields[name] ?? null })
const member = (object: SyntaxNode, property: string) =>
  withFields("member_expression", {
    object,
    property: node({ type: "property_identifier", text: property }),
  })
const call = (callee: SyntaxNode) => withFields("call_expression", { function: callee })
const wrapped = (type: string, ...namedChildren: SyntaxNode[]) => node({ type, namedChildren })

describe("calleeText", () => {
  it("returns the verbatim source of the `function` field", () => {
    const call = callWith(node({ type: "member_expression", text: 'app.route("/x").get' }))
    expect(calleeText(call)).toBe('app.route("/x").get')
  })

  it("returns null when the call has no `function` field", () => {
    expect(calleeText(callWith(null))).toBeNull()
  })

  it("returns null for a `function` field whose text is empty", () => {
    expect(calleeText(callWith(node({ type: "identifier", text: "" })))).toBeNull()
  })
})

describe("syntaxTreeRoot", () => {
  it("hands back a tree's root node", () => {
    const root = node({ type: "program" })
    expect(syntaxTreeRoot({ rootNode: root })).toBe(root)
  })

  it.each<[string, unknown]>([
    ["null", null],
    ["a string", "program"],
    ["a tree without a root", {}],
    ["a tree whose root is no node", { rootNode: { type: "program" } }],
  ])("returns null for %s", (_label, tree) => {
    expect(syntaxTreeRoot(tree)).toBeNull()
  })
})

describe("asSyntaxNode", () => {
  it("narrows a value carrying the whole surface, handing back the value itself", () => {
    const candidate = node({ text: "forwardRef(Inner)" })
    expect(asSyntaxNode(candidate)).toBe(candidate)
  })

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "call_expression"],
    ["a number", 7],
  ])("returns null for %s", (_label, value) => {
    expect(asSyntaxNode(value)).toBeNull()
  })

  it.each<[string, unknown]>([
    ["type", 7],
    ["childForFieldName", "not a function"],
    ["startPosition", { row: "1" }],
  ])("returns null when `%s` is not the shape tree-sitter gives it", (field, value) => {
    expect(asSyntaxNode({ ...node(), [field]: value })).toBeNull()
  })

  it.each(["text", "namedChildren", "children"])("returns null without `%s`", (field) => {
    const { [field as keyof SyntaxNode]: _, ...rest } = node()
    expect(asSyntaxNode(rest)).toBeNull()
  })

  it.each(["text", "namedChildren", "children"])("does not read `%s`", (field) => {
    const candidate = Object.defineProperty(node(), field, {
      get: () => {
        throw new Error(`read ${field}`)
      },
    })
    expect(asSyntaxNode(candidate)).toBe(candidate)
  })
})

describe("calleeLeaf", () => {
  it.each([
    ['app.route("/x").get', "get"],
    ["React.forwardRef", "forwardRef"],
    ["forwardRef", "forwardRef"],
  ])("reads %j as %j", (callee, leaf) => {
    expect(calleeLeaf(callee)).toBe(leaf)
  })
})

describe("calleeName", () => {
  const wrapped = (type: string, inner: SyntaxNode) =>
    node({ type, namedChildren: [node({ type: "comment", text: "/* c */" }), inner] })

  it.each([
    ["a bare identifier", identifier("Router"), "Router", "Router"],
    ["a member", member(identifier("express"), "Router"), "express.Router", "Router"],
    [
      "a chain through calls by its first name",
      member(call(member(identifier("app"), "route")), "get"),
      "app.get",
      "get",
    ],
    [
      "a receiver behind wrappers and a comment",
      member(
        wrapped("parenthesized_expression", wrapped("as_expression", identifier("app"))),
        "get",
      ),
      "app.get",
      "get",
    ],
    [
      "a chain behind wrappers past its first call",
      member(
        call(
          member(
            wrapped("parenthesized_expression", wrapped("as_expression", identifier("app"))),
            "route",
          ),
        ),
        "get",
      ),
      "app.get",
      "get",
    ],
    [
      "a receiver reached through an index",
      member(withFields("subscript_expression", { object: identifier("routers") }), "get"),
      "routers.get",
      "get",
    ],
    [
      "a chain from this",
      member(member(node({ type: "this", text: "this" }), "app"), "get"),
      "this.get",
      "get",
    ],
    [
      "a receiver that is not a name as computed",
      member(node({ type: "new_expression", text: "new Lib()" }), "get"),
      "<computed>.get",
      "get",
    ],
  ])("names %s", (_label, callee, name, leaf) => {
    expect(calleeName(callWith(callee))).toEqual({ name, leaf })
  })

  it.each([
    ["no callee", null],
    ["a callee written in parentheses", wrapped("parenthesized_expression", identifier("memo"))],
    ["a member with no property", withFields("member_expression", { object: identifier("app") })],
    ["an identifier with no text", identifier("")],
  ])("returns null for %s", (_label, callee) => {
    expect(calleeName(callWith(callee))).toBeNull()
  })
})

describe("receiverChain", () => {
  const wrapped = (inner: SyntaxNode) =>
    node({
      type: "parenthesized_expression",
      namedChildren: [node({ type: "comment", text: "/* c */" }), inner],
    })

  it.each([
    ["a bare name", identifier("t"), [], "t"],
    [
      "each property read and method called, outermost first",
      call(member(member(identifier("t"), "procedure"), "use")),
      ["use", "procedure"],
      "t",
    ],
    [
      "a chain behind wrappers and an index",
      member(withFields("subscript_expression", { object: wrapped(identifier("routers")) }), "v1"),
      ["v1"],
      "routers",
    ],
    ["a chain from this", member(node({ type: "this", text: "this" }), "app"), ["app"], "this"],
    [
      "a root that is not a name as computed",
      member(node({ type: "new_expression", text: "new Lib()" }), "procedure"),
      ["procedure"],
      "<computed>",
    ],
  ])("reads %s", (_label, receiver, path, root) => {
    expect(receiverChain(receiver)).toEqual({ path, root })
  })
})

describe("walkReceiverChain", () => {
  it("passes each call, member access and index outermost first, through the wrappers", () => {
    const root = identifier("routers")
    const index = withFields("subscript_expression", {
      object: node({ type: "parenthesized_expression", namedChildren: [root] }),
    })
    const read = member(index, "route")
    const route = call(read)
    const get = member(node({ type: "non_null_expression", namedChildren: [route] }), "get")
    const registration = call(get)
    expect(walkReceiverChain(registration)).toEqual({
      steps: [registration, get, route, read, index],
      root,
    })
  })

  it.each([
    ["a bare name", identifier("app")],
    ["this", node({ type: "this", text: "this" })],
    ["a member access with no object", withFields("member_expression", {})],
    ["a call with no callee", callWith(null)],
  ])("starts from %s with no step", (_label, root) => {
    expect(walkReceiverChain(root)).toEqual({ steps: [], root })
  })
})

describe("a call with type arguments the grammar bound an operator to", () => {
  const app = identifier("app")
  const register = { ...member(app, "register"), text: "app.register" }
  const typeArguments = node({ type: "type_arguments" })
  const typed = (callee: SyntaxNode) =>
    withFields("call_expression", { function: callee, type_arguments: typeArguments })
  const operator = (type: string, written: SyntaxNode[], argument: SyntaxNode) =>
    node({
      type,
      children: written,
      namedChildren: [argument],
      childForFieldName: (name) => (name === "argument" ? argument : null),
    })
  const awaited = (operand: SyntaxNode) =>
    node({
      type: "await_expression",
      children: [node({ type: "await" }), operand],
      namedChildren: [operand],
    })
  const unary = (token: string, operand: SyntaxNode) =>
    operator("unary_expression", [node({ type: token }), operand], operand)
  const preIncrement = (operand: SyntaxNode) =>
    operator("update_expression", [node({ type: "++" }), operand], operand)
  const postIncrement = (operand: SyntaxNode) =>
    operator("update_expression", [operand, node({ type: "++" })], operand)

  it.each([
    ["an `await`", awaited(register)],
    ["a `void`", unary("void", register)],
    ["a `++`", preIncrement(register)],
    ["stacked operators", unary("!", unary("void", awaited(register)))],
  ])("reads the callee past %s", (_label, callee) => {
    const call = typed(callee)
    expect(calleeName(call)).toEqual({ name: "app.register", leaf: "register" })
    expect(calleeText(call)).toBe("app.register")
    expect(walkReceiverChain(call)).toEqual({ steps: [call, register], root: app })
  })

  it.each([
    ["a call with no type arguments", call(awaited(register))],
    ["an operator written after the callee", typed(postIncrement(register))],
  ])("does not read past the operator of %s", (_label, written) => {
    const callee = written.childForFieldName("function")
    expect(calleeName(written)).toBeNull()
    expect(walkReceiverChain(written)).toEqual({ steps: [written], root: callee })
  })
})

describe("chainCalls", () => {
  it("lists the calls a chain passes, outermost first", () => {
    const start = callWith(null)
    const route = call(member(start, "route"))
    const get = call(member(route, "get"))
    expect(chainCalls(get)).toEqual([get, route, start])
  })

  it("passes an index as it passes a member access", () => {
    const start = call(identifier("x"))
    const get = call(member(withFields("subscript_expression", { object: start }), "get"))
    expect(chainCalls(get)).toEqual([get, start])
  })
})

describe("writtenChildren", () => {
  it("keeps the named children as written, leaving comments out", () => {
    const first = identifier("a")
    const second = identifier("b")
    const list = node({
      type: "arguments",
      namedChildren: [first, node({ type: "comment", text: "// c" }), null, second],
    })

    expect(writtenChildren(list)).toEqual([first, second])
  })

  it("reads nothing from no node", () => {
    expect(writtenChildren(null)).toEqual([])
  })
})

describe("findNamedChildOfType", () => {
  it("returns the first direct named child of the type, passing over null slots", () => {
    const first = node({ type: "identifier", text: "first" })
    const parent = node({
      type: "program",
      namedChildren: [null, node({ type: "comment" }), first, node({ type: "identifier" })],
    })

    expect(findNamedChildOfType(parent, "identifier")).toBe(first)
  })

  it("does not look below the direct children", () => {
    const parent = node({
      type: "program",
      namedChildren: [node({ type: "block", namedChildren: [node({ type: "identifier" })] })],
    })

    expect(findNamedChildOfType(parent, "identifier")).toBeNull()
  })
})

describe("unwrapValue", () => {
  const value = node({ text: "memo(Inner)" })

  it.each([
    ["parentheses", wrapped("parenthesized_expression", value)],
    ["`as`", wrapped("as_expression", value, node({ type: "type_query" }))],
    ["`satisfies`", wrapped("satisfies_expression", value, node({ type: "type_identifier" }))],
    ["`!`", wrapped("non_null_expression", value)],
    [
      "several wrappers",
      wrapped(
        "non_null_expression",
        wrapped("as_expression", wrapped("parenthesized_expression", value)),
      ),
    ],
    [
      "a comment inside parentheses",
      wrapped("parenthesized_expression", node({ type: "comment" }), value),
    ],
  ])("reads through %s to the value", (_label, outer) => {
    expect(unwrapValue(outer)).toBe(value)
  })

  it("does not read through `<T>x`", () => {
    const assertion = wrapped("type_assertion", node({ type: "type_arguments" }), value)
    expect(unwrapValue(assertion)).toBe(assertion)
  })

  it("stops at the wrapper holding only a comment", () => {
    const empty = wrapped("parenthesized_expression", node({ type: "comment" }))
    expect(unwrapValue(wrapped("non_null_expression", empty))).toBe(empty)
  })
})

describe("declaratorValue", () => {
  const identifier = (text: string) => node({ type: "identifier", text })
  const declarator = (name: SyntaxNode, value: SyntaxNode | null) =>
    node({
      type: "variable_declarator",
      childForFieldName: (field) => (field === "name" ? name : field === "value" ? value : null),
    })
  const statement = (...declarators: (SyntaxNode | null)[]) =>
    node({ type: "lexical_declaration", namedChildren: declarators })
  const first = node({ text: "createContext(null)" })
  const second = node({ text: "memo(Inner)" })

  it("returns the value of the declarator binding the name, wherever it is in the statement", () => {
    const declaration = statement(
      declarator(identifier("Ctx"), first),
      null,
      declarator(identifier("Row"), second),
    )
    expect(declaratorValue(declaration, "Ctx")).toBe(first)
    expect(declaratorValue(declaration, "Row")).toBe(second)
  })

  it("reads the value through its wrappers", () => {
    const asCast = node({
      type: "as_expression",
      namedChildren: [second, node({ type: "type_query" })],
    })
    expect(declaratorValue(statement(declarator(identifier("Row"), asCast)), "Row")).toBe(second)
  })

  it("reads the value through the assignments it passes on the way", () => {
    const assigning = (right: SyntaxNode) =>
      node({
        type: "assignment_expression",
        childForFieldName: (field) => (field === "right" ? right : null),
      })
    const wrapped = node({
      type: "parenthesized_expression",
      namedChildren: [assigning(assigning(second))],
    })
    expect(declaratorValue(statement(declarator(identifier("Row"), wrapped)), "Row")).toBe(second)
  })

  it("reads a default export's value, through its wrappers, under the default export's name", () => {
    const exported = (value: SyntaxNode | null) =>
      node({
        type: "export_statement",
        childForFieldName: (field) => (field === "value" ? value : null),
      })
    const wrapped = node({ type: "parenthesized_expression", namedChildren: [second] })

    expect(declaratorValue(exported(wrapped), "<default>")).toBe(second)
    expect(declaratorValue(exported(second), "Row")).toBeNull()
    expect(declaratorValue(exported(null), "<default>")).toBeNull()
  })

  it.each([
    ["no declarator binds it", statement(declarator(identifier("Row"), second))],
    ["its declarator has no initializer", statement(declarator(identifier("Ctx"), null))],
    [
      "only a destructuring pattern binds it",
      statement(declarator(node({ type: "object_pattern", text: "Ctx" }), first)),
    ],
  ])("returns null for a name when %s", (_label, declaration) => {
    expect(declaratorValue(declaration, "Ctx")).toBeNull()
  })
})

describe("walkNodes", () => {
  const named = (text: string, ...namedChildren: (SyntaxNode | null)[]) =>
    node({ text, namedChildren })
  const tree = named("a", named("b", named("c")), null, named("d", named("e")))

  it("reads a node and what is below it in source order", () => {
    expect([...walkNodes(tree)].map((read) => read.text)).toEqual(["a", "b", "c", "d", "e"])
  })

  it("passes over what is below a node it does not enter", () => {
    const read = [...walkNodes(tree, (at) => at.text !== "b")].map((at) => at.text)

    expect(read).toEqual(["a", "b", "d", "e"])
  })

  it("reads nodes nested as deep as generated code nests them", () => {
    let deep = named("innermost")
    for (let depth = 0; depth < GENERATED_DEPTH; depth++) deep = named("around", deep)

    expect([...walkNodes(deep)].at(-1)?.text).toBe("innermost")
  })
})

describe("findFirstDescendantOfType", () => {
  it("returns the node itself when it has the type", () => {
    const call = node({ namedChildren: [node()] })

    expect(findFirstDescendantOfType(call, "call_expression")).toBe(call)
  })

  it("returns the outermost match, searching depth-first in child order", () => {
    const inner = node({ text: "inner" })
    const outer = node({ text: "outer", namedChildren: [inner] })
    const tree = node({
      type: "program",
      namedChildren: [
        null,
        node({ type: "block", namedChildren: [outer] }),
        node({ text: "later" }),
      ],
    })

    expect(findFirstDescendantOfType(tree, "call_expression")).toBe(outer)
  })

  it("returns null when nothing in the tree has the type", () => {
    expect(findFirstDescendantOfType(node({ type: "program" }), "call_expression")).toBeNull()
  })
})

describe("anyCallCalleeMatches", () => {
  const isGet = (leaf: string) => leaf === "get"
  const routerCall = (method: string) => call(member(identifier("router"), method))

  it("accepts the node itself when it is a call whose callee leaf matches", () => {
    expect(
      anyCallCalleeMatches(call(member(call(member(identifier("app"), "route")), "get")), isGet),
    ).toBe(true)
  })

  it("accepts a matching call nested below other nodes", () => {
    const tree = node({
      type: "program",
      namedChildren: [null, node({ type: "block", namedChildren: [routerCall("get")] })],
    })

    expect(anyCallCalleeMatches(tree, isGet)).toBe(true)
  })

  it.each([
    ["a call whose callee leaf does not match", routerCall("post")],
    ["a call with no callee", callWith(null)],
    ["a node that is not a call", member(identifier("router"), "get")],
  ])("rejects %s", (_case, tree) => {
    expect(anyCallCalleeMatches(tree, isGet)).toBe(false)
  })
})

const callOf = (callee: SyntaxNode, ...args: SyntaxNode[]) =>
  withFields("call_expression", { function: callee, arguments: wrapped("arguments", ...args) })
const subscript = (object: SyntaxNode, index: SyntaxNode) =>
  withFields("subscript_expression", { object, index })
const string = (...parts: SyntaxNode[]) => wrapped("string", ...parts)
const template = (...parts: SyntaxNode[]) => wrapped("template_string", ...parts)
const fragment = (text: string) => node({ type: "string_fragment", text })
const escaped = (text: string) => node({ type: "escape_sequence", text })
const substitution = wrapped("template_substitution", identifier("role"))
const literal = (type: string, text = type) => node({ type, text })
const requireRole = (...args: SyntaxNode[]) => callOf(identifier("requireRole"), ...args)
const handlers = (index: SyntaxNode) => subscript(identifier("handlers"), index)
const inline = node({ type: "arrow_function" })
const ternary = (consequence: SyntaxNode, alternative: SyntaxNode) =>
  withFields("ternary_expression", { consequence, alternative })
const fallback = (operator: string, left: SyntaxNode, right: SyntaxNode) =>
  withFields("binary_expression", { left, right, operator: node({ type: operator }) })

describe("isHandlerShaped", () => {
  const flat = { flattensArrays: true }
  const single = { flattensArrays: false }

  it.each([
    ["an arrow function", inline],
    ["a method written among options", node({ type: "method_definition" })],
    ["a name", identifier("list")],
    ["a property written as its name alone", node({ type: "shorthand_property_identifier" })],
    ["a member", member(identifier("users"), "list")],
    ["a key", handlers(string(fragment("list")))],
    ["a factory's call", requireRole(string(fragment("admin")))],
    ["a ternary with a handler on either side", ternary(literal("null"), identifier("list"))],
    ["`||` with a handler on either side", fallback("||", identifier("custom"), literal("null"))],
    [
      "`??` behind parentheses",
      wrapped("parenthesized_expression", fallback("??", literal("null"), identifier("list"))),
    ],
    ["a handler behind `as`", wrapped("as_expression", identifier("list"))],
  ])("takes %s", (_label, value) => {
    expect(isHandlerShaped(value, single)).toBe(true)
  })

  it.each([
    ["a generator", node({ type: "generator_function" })],
    ["`&&`, which hands on `false` when off", fallback("&&", identifier("on"), identifier("list"))],
    ["a ternary between data", ternary(literal("number", "1"), literal("number", "2"))],
    ["`new`", node({ type: "new_expression" })],
    ["`await`", node({ type: "await_expression" })],
    ["a string", string(fragment("port"))],
  ])("refuses %s", (_label, value) => {
    expect(isHandlerShaped(value, flat)).toBe(false)
  })

  it.each([
    ["an array", wrapped("array", literal("number", "1"), identifier("list"))],
    ["a spread", wrapped("spread_element", identifier("guards"))],
  ])("takes %s only where the framework flattens arrays", (_label, value) => {
    expect(isHandlerShaped(value, flat)).toBe(true)
    expect(isHandlerShaped(value, single)).toBe(false)
  })
})

describe("middlewareNames", () => {
  it.each([
    ["a name", identifier("requireAdmin"), "requireAdmin"],
    [
      "a property written as its name alone",
      node({ type: "shorthand_property_identifier", text: "preHandler" }),
      "preHandler",
    ],
    ["`this`", literal("this"), "this"],
    [
      "a member path",
      member(member(identifier("auth"), "guards"), "required"),
      "auth.guards.required",
    ],
    ["a key in quotes", handlers(string(fragment("auth"))), "handlers.auth"],
    ["a key in a backtick", handlers(template(fragment("auth"))), "handlers.auth"],
    [
      "a key spelled with an escape",
      handlers(string(escaped("\\x61"), fragment("uth"))),
      "handlers.auth",
    ],
    ["a numeric key", handlers(literal("number", "0")), "handlers.0"],
    ["a key read off a name", handlers(identifier("kind")), "handlers.<computed>"],
    ["an empty key", handlers(string()), "handlers.<computed>"],
    [
      "a key with a substitution",
      handlers(template(fragment("a"), substitution)),
      "handlers.<computed>",
    ],
    [
      "a string argument, in double quotes",
      requireRole(string(fragment("admin"))),
      `requireRole("admin")`,
    ],
    ["a backtick argument", requireRole(template(fragment("admin"))), `requireRole("admin")`],
    [
      "an argument spelled with an escape",
      requireRole(string(escaped("\\x61"), fragment("dmin"))),
      `requireRole("admin")`,
    ],
    [
      "an argument holding a quote",
      requireRole(string(fragment('a "b"'))),
      `requireRole("a \\"b\\"")`,
    ],
    [
      "an argument with a substitution",
      requireRole(template(fragment("a"), substitution)),
      "requireRole(…)",
    ],
    [
      "literal arguments",
      callOf(
        identifier("limit"),
        literal("number", "10"),
        literal("true"),
        literal("null"),
        literal("undefined"),
      ),
      "limit(10, true, null, undefined)",
    ],
    [
      "names and calls handed as arguments",
      callOf(
        identifier("validate"),
        member(identifier("schema"), "user"),
        callOf(identifier("strict")),
      ),
      "validate(schema.user, strict())",
    ],
    [
      "an object argument",
      callOf(identifier("rateLimit"), node({ type: "object" })),
      "rateLimit(…)",
    ],
    [
      "a call through a member",
      callOf(member(identifier("auth"), "role"), string(fragment("admin"))),
      `auth.role("admin")`,
    ],
    ["a spread", wrapped("spread_element", identifier("guards")), "...guards"],
    [
      "a spread of a member",
      wrapped("spread_element", member(identifier("auth"), "guards")),
      "...auth.guards",
    ],
    ["a spread of nothing the tree holds", wrapped("spread_element"), "...<computed>"],
    [
      "a name behind `as` and parentheses",
      wrapped("as_expression", wrapped("parenthesized_expression", identifier("isAuthed"))),
      "isAuthed",
    ],
    ["a choice between handlers", node({ type: "ternary_expression" }), "<computed>"],
    ["an `await`", wrapped("await_expression", identifier("load")), "<computed>"],
    ["a `new`", node({ type: "new_expression" }), "<computed>"],
  ])("names %s", (_label, handler, name) => {
    expect(middlewareNames([handler])).toEqual([name])
  })

  it.each([
    ["an arrow function", inline],
    ["a function expression", node({ type: "function_expression" })],
    ["a method written among options", node({ type: "method_definition" })],
    [
      "an inline function behind `as` and parentheses",
      wrapped("as_expression", wrapped("parenthesized_expression", inline)),
    ],
  ])("leaves out %s", (_label, handler) => {
    expect(middlewareNames([handler])).toEqual([])
  })

  it("keeps the order it is handed the rest in", () => {
    expect(middlewareNames([identifier("timing"), inline, identifier("isAuthed")])).toEqual([
      "timing",
      "isAuthed",
    ])
  })
})

describe("statementCall", () => {
  const made = call(identifier("register"))
  const voided = (operator: string) =>
    withFields("unary_expression", { operator: node({ type: operator }), argument: made })

  it.each([
    ["an expression statement", wrapped("expression_statement", made)],
    ["a return", wrapped("return_statement", made)],
    ["a concise arrow's body", made],
    ["an awaited call", wrapped("expression_statement", wrapped("await_expression", made))],
    ["a voided call", wrapped("expression_statement", voided("void"))],
    [
      "a call behind `as` and parentheses",
      wrapped(
        "expression_statement",
        wrapped("as_expression", wrapped("parenthesized_expression", made)),
      ),
    ],
  ])("is the call of %s", (_label, statement) => {
    expect(statementCall(statement)).toBe(made)
  })

  it.each([
    ["a bare return", node({ type: "return_statement" })],
    ["a negated call", wrapped("expression_statement", voided("!"))],
    ["a declaration", wrapped("lexical_declaration", made)],
  ])("is none for %s", (_label, statement) => {
    expect(statementCall(statement)).toBeNull()
  })
})

describe("declaredFunction", () => {
  const fn = node({ type: "arrow_function" })
  const declarator = withFields("variable_declarator", { name: identifier("run"), value: fn })
  const binding = wrapped("lexical_declaration", declarator)
  const written = node({ type: "function_declaration" })

  it.each([
    ["a function declaration", written, "run", written],
    ["the function itself", fn, "run", fn],
    ["a const holding one", binding, "run", fn],
    [
      "an exported declaration",
      withFields("export_statement", { declaration: written }),
      "run",
      written,
    ],
    ["a default export", withFields("export_statement", { value: fn }), "<default>", fn],
  ])("is the function of %s", (_label, declaration, name, expected) => {
    expect(declaredFunction(declaration, name)).toBe(expected)
  })

  it.each([
    ["another name of the statement", binding, "other"],
    ["a default export of a call", withFields("export_statement", { value: made() }), "<default>"],
    [
      "a const holding a call",
      wrapped(
        "lexical_declaration",
        withFields("variable_declarator", { name: identifier("run"), value: made() }),
      ),
      "run",
    ],
  ])("is none for %s", (_label, declaration, name) => {
    expect(declaredFunction(declaration, name)).toBeNull()
  })

  function made(): SyntaxNode {
    return call(identifier("create"))
  }
})

describe("referenceCalls", () => {
  it.each([
    ["a name", identifier("requireAdmin"), "requireAdmin"],
    [
      "a property written as its name alone",
      node({ type: "shorthand_property_identifier", text: "handler" }),
      "handler",
    ],
    [
      "a member path",
      member(member(identifier("auth"), "guards"), "required"),
      "auth.guards.required",
    ],
    ["a key in quotes", handlers(string(fragment("auth"))), "handlers.auth"],
    ["a key in a backtick", handlers(template(fragment("auth"))), "handlers.auth"],
    [
      "a name behind `as` and parentheses",
      wrapped("as_expression", wrapped("parenthesized_expression", identifier("isAuthed"))),
      "isAuthed",
    ],
    [
      "a member behind parentheses",
      wrapped("parenthesized_expression", member(identifier("auth"), "required")),
      "auth.required",
    ],
  ])("adds a call through %s", (_label, reference, target) => {
    expect(referenceCalls([reference])).toEqual([{ target, line: 1 }])
  })

  it.each([
    ["a key a name cannot spell", handlers(string(fragment("not a name")))],
    ["a key with a substitution", handlers(template(fragment("a"), substitution))],
    ["a key read off a name", handlers(identifier("kind"))],
    ["a numeric key", handlers(literal("number", "0"))],
    ["`this`", literal("this")],
    ["a member of `this`", member(literal("this"), "listUsers")],
    ["a call", requireRole(string(fragment("admin")))],
    ["an inline function", inline],
    ["a spread", wrapped("spread_element", identifier("guards"))],
  ])("adds no call through %s", (_label, reference) => {
    expect(referenceCalls([reference])).toEqual([])
  })

  it("records each call on the one-based line its reference starts on, in the order handed", () => {
    const first = node({ type: "identifier", text: "timing", startPosition: { row: 4 } })
    const second = wrapped("parenthesized_expression", {
      ...identifier("isAuthed"),
      startPosition: { row: 6 },
    })

    expect(referenceCalls([first, inline, second])).toEqual([
      { target: "timing", line: 5 },
      { target: "isAuthed", line: 7 },
    ])
  })
})

describe("valuesReturnedBy", () => {
  const returned = (...values: SyntaxNode[]) => wrapped("return_statement", ...values)
  const block = (...statements: SyntaxNode[]) => wrapped("statement_block", ...statements)
  const functionOf = (type: string, body: SyntaxNode): SyntaxNode => ({
    ...withFields(type, { body }),
    namedChildren: [body],
  })

  it("gives each value a function's own statements return, unwrapped, and none for a bare return", () => {
    const early = wrapped("if_statement", identifier("ok"), block(returned(identifier("cached"))))
    const inner = functionOf("arrow_function", block(returned(identifier("ofTheInner"))))
    const last = returned(wrapped("parenthesized_expression", identifier("made")))
    const body = block(early, returned(), wrapped("expression_statement", inner), last)

    expect(valuesReturnedBy(functionOf("function_declaration", body)).map((v) => v.text)).toEqual([
      "cached",
      "made",
    ])
  })

  it("gives a concise arrow's body, and none for a function with no body", () => {
    const concise = functionOf("arrow_function", identifier("router"))

    expect(valuesReturnedBy(concise).map((v) => v.text)).toEqual(["router"])
    expect(valuesReturnedBy(node({ type: "function_signature" }))).toEqual([])
  })
})

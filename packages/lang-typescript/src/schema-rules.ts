import { makeRule, unwrapValue } from "@aburi/core"
import { Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Rule } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { heldValueOf, objectLiteralOf, walkDescendants } from "./ast-helpers"
import { moduleLoadedInto } from "./module-loads"
import { bindingOf, isModuleBinding, moduleImportedAs } from "./name-binding"
import { ruleTextWithout } from "./rules"

// What these modules build says which data the program lets in: a constant holding one computes no
// value a reader could look up, and holds rules in all but name.
const SCHEMA_MODULES: ReadonlySet<string> = new Set([
  "zod",
  "zod/mini",
  "zod/v3",
  "zod/v4",
  "zod/v4-mini",
  "zod/v4/mini",
  "@zod/mini",
  "@hono/zod-openapi",
  "astro/zod",
  "drizzle-zod",
  "valibot",
  "drizzle-valibot",
  "yup",
  "joi",
  "@hapi/joi",
  "superstruct",
  "typebox",
  "@sinclair/typebox",
  "drizzle-typebox",
  "arktype",
  "io-ts",
  "runtypes",
])

/**
 * A rule for each schema `value` builds outside the functions it holds: the calls that build it,
 * and each entry of the objects they are handed, so that a field added to a long schema is read
 * past the cut a rule's text takes. The `bodies` the walk reads for rules of their own are left out.
 */
export function schemaRules(value: Node, bodies: readonly Node[] = []): Rule[] {
  const walked = new Set(bodies.map((body) => body.id))
  const rules: Rule[] = []
  const unread = new Unread([value])
  for (const node of unread) {
    if (RUN_LATER.has(node.type)) continue
    const written = node.type === "pair" ? node.childForFieldName("value") : node
    const chain = written === null ? null : callChainOf(unwrapValue(written))
    if (chain === null) unread.add(writtenChildren(node))
    else if (buildsSchema(chain.root)) rules.push(...partRules(node, walked))
    else unread.add([chain.root, ...chain.handed])
  }
  return rules
}

const RUN_LATER: ReadonlySet<string> = new Set([
  "arrow_function",
  "class",
  "function_expression",
  "generator_function",
  "method_definition",
])

function partRules(part: Node, walked: ReadonlySet<number>): Rule[] {
  const rules: Rule[] = []
  const unread = new Unread([part])
  for (const node of unread) {
    const value = node.type === "pair" ? node.childForFieldName("value") : null
    const object = value === null ? null : objectLiteralOf(value)
    if (object !== null) {
      unread.add(writtenChildren(object))
      continue
    }
    const apart = readApart(node, walked)
    const expr = ruleTextWithout(node, ({ id }) => apart.has(id))
    rules.push(makeRule("value", node, { expr }))
    unread.add([...apart.values()].flatMap((each) => (each === null ? [] : writtenChildren(each))))
  }
  return rules
}

/** What a part's text leaves out, by id: the objects read entry by entry, and `null` for a body. */
function readApart(part: Node, walked: ReadonlySet<number>): ReadonlyMap<number, Node | null> {
  const apart = new Map<number, Node | null>()
  const descend = (node: Node) => !apart.has(node.id)
  for (const node of walkDescendants(part, { descend })) {
    if (BLOCKS.has(node.type) || (walked.has(node.id) && node.id !== part.id)) {
      apart.set(node.id, null)
    }
    if (node.type !== "call_expression") continue
    for (const handed of argumentsOf(node)) {
      const object = objectLiteralOf(handed)
      if (object !== null && !isOptions(object, node)) apart.set(object.id, object)
    }
  }
  return apart
}

const BLOCKS: ReadonlySet<string> = new Set(["class_body", "statement_block"])

/** Whether an object says how a check is made, `.email({ message: "…" })`, not what a schema holds. */
function isOptions(object: Node, call: Node): boolean {
  if (call.childForFieldName("function")?.type === "identifier") return false
  for (const node of walkDescendants(object)) if (READ_FROM_ELSEWHERE.has(node.type)) return false
  return true
}

const READ_FROM_ELSEWHERE: ReadonlySet<string> = new Set([
  ...RUN_LATER,
  "identifier",
  "shorthand_property_identifier",
  "this",
])

interface CallChain {
  /** What the first call is made on, or the name it calls. */
  readonly root: Node
  /** What the calls are handed, in the order they are written. */
  readonly handed: readonly Node[]
  /** The name of the last call. */
  readonly last: string
}

/** The calls `value` is the last of, each made on what the one before gives. */
function callChainOf(value: Node): CallChain | null {
  if (value.type !== "call_expression") return null
  const calls: Node[] = []
  let root = value
  for (;;) {
    const next = root.childForFieldName(root.type === "call_expression" ? "function" : "object")
    if (next === null) break
    if (root.type === "call_expression") calls.push(root)
    root = unwrapValue(next)
  }
  const callee = value.childForFieldName("function")
  const last = callee?.childForFieldName("property") ?? callee
  return { root, handed: calls.reverse().flatMap(argumentsOf), last: last?.text ?? "" }
}

function argumentsOf(call: Node): Node[] {
  const list = call.childForFieldName("arguments")
  return list?.type === "arguments" ? writtenChildren(list) : []
}

/** Whether the calls made on `root` build a schema: it is a library's, or a constant holding one. */
function buildsSchema(root: Node): boolean {
  const met = new Set<number>()
  let name = root
  while (name.type === "identifier") {
    const module = moduleImportedAs(name)
    if (module !== null) return SCHEMA_MODULES.has(module)
    const binding = bindingOf(name, name.text)
    const [declarator, ...others] = binding?.declarations ?? []
    if (binding === null || !isModuleBinding(binding) || others.length > 0) return false
    if (declarator?.type !== "variable_declarator" || met.has(declarator.id)) return false
    met.add(declarator.id)
    const loaded = moduleLoadedInto(declarator)
    if (loaded !== null) return SCHEMA_MODULES.has(loaded)
    const value = heldValueOf(declarator)
    const chain = value === null ? null : callChainOf(unwrapValue(value))
    if (chain === null || READS_DATA.test(chain.last)) return false
    name = chain.root
  }
  return false
}

// What a schema read holds data, and the calls made on that build nothing.
const READS_DATA =
  /^(?:(?:safe|try|un)?(?:parse|decode|encode)|assert|attempt|cast|create|mask|validate)/i

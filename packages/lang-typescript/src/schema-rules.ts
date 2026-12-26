import { unwrapValue } from "@aburi/core"
import { parentOf, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { Rule } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { heldValueOf } from "./ast-helpers"
import { type CallChain, callChainOf, writtenArguments } from "./call-chain"
import { loadBinding } from "./module-loads"
import { bindingOf, importBinding, isModuleBinding } from "./name-binding"
import { schemaPartRules } from "./schema-parts"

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

// Of these modules one export alone builds schemas, and the others are handed them.
const SOLE_BUILDER: ReadonlyMap<string, string> = new Map([["@hono/zod-openapi", "z"]])

/**
 * The rules that state each schema `value` builds outside the functions it holds. The `bodies` are
 * those the walk reads as functions of their own.
 */
export function schemaRules(value: Node, bodies: readonly Node[] = []): Rule[] {
  const rules: Rule[] = []
  const unread = new Unread([value])
  for (const node of unread) {
    if (RUN_LATER.has(node.type)) continue
    const written = node.type === "pair" ? node.childForFieldName("value") : node
    const chain = written === null ? null : callChainOf(unwrapValue(written))
    if (chain === null) unread.add(writtenChildren(node))
    else if (buildsSchema(chain.root)) rules.push(...schemaPartRules(node, bodies))
    else unread.add([chain.root, ...chain.calls.flatMap(writtenArguments)])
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

/** Whether the calls made on `root` build a schema: it is a library's, or a constant holding one. */
function buildsSchema(root: Node): boolean {
  const met = new Set<number>()
  let name = root
  while (name.type === "identifier") {
    const imported = importBinding(name)
    if (imported !== null) return isBuilder(name, imported)
    const binding = bindingOf(name, name.text)
    const [declarator, ...others] = binding?.declarations ?? []
    if (binding === null || !isModuleBinding(binding) || others.length > 0) return false
    if (declarator?.type !== "variable_declarator" || met.has(declarator.id)) return false
    met.add(declarator.id)
    const loaded = loadBinding(declarator, name.text)
    if (loaded !== null) return isBuilder(name, loaded)
    const value = heldValueOf(declarator)
    const chain = value === null ? null : callChainOf(unwrapValue(value))
    if (chain === null || readsData(chain)) return false
    name = chain.root
  }
  return false
}

/** Whether `name`, bound to an export of a module or to the module whole, builds schemas. */
function isBuilder(
  name: Node,
  { module, exported }: { readonly module: string; readonly exported: string | null },
): boolean {
  if (!SCHEMA_MODULES.has(module)) return false
  const sole = SOLE_BUILDER.get(module)
  return sole === undefined || sole === (exported ?? memberReadOff(name))
}

function memberReadOff(name: Node): string | null {
  const access = parentOf(name)
  return access?.type === "member_expression"
    ? (access.childForFieldName("property")?.text ?? null)
    : null
}

function readsData({ calls }: CallChain): boolean {
  const callee = calls.at(-1)?.childForFieldName("function")
  return READS_DATA.test((callee?.childForFieldName("property") ?? callee)?.text ?? "")
}

// What a schema read holds data, and the calls made on that build nothing. `create` reads by that
// name alone: `createInsertSchema` builds.
const READS_DATA =
  /^(?:(?:safe|try|un)?(?:parse|decode|encode)|assert|attempt|cast|create(?![a-z])|mask|validate)/i

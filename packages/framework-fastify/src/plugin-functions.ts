import {
  declaratorValue,
  declaredFunction,
  lastQnameSegment,
  parentNode,
  type SyntaxNode,
  unwrapValue,
} from "@aburi/core"
import type { OpaqueAstNode, SymbolCandidate } from "@aburi/types"
import { registrationsIn } from "./context"
import { wrapperOf } from "./instances"
import type { ModuleReading } from "./module"
import { namesWithin } from "./names"
import { firstParameter, isInlineFunction } from "./syntax"

/** A function handed the instance its context registers on, as Fastify hands a plugin one. */
export interface PluginFunction {
  /** The name of the Symbol it is, which the module's reading collects its routes under. */
  readonly name: string
  /** What says it is one: `fastify-plugin`, a Fastify type it is written with, or what it registers. */
  readonly evidence: string
  /** Whether that is Fastify's own word for it, rather than its shape. */
  readonly declared: boolean
  /** Whether it registers, or is said to, rather than only call other functions with the instance. */
  readonly registers: boolean
  /** The plugin a wrapper hands back where it is written elsewhere; null for a function's own. */
  readonly handed: SyntaxNode | null
}

const FASTIFY_PLUGIN_EVIDENCE = "fastify-plugin"
const SHAPE_EVIDENCE = "registers-on-parameter"
// The parameter name Fastify's documentation gives a plugin's instance throughout.
const CONVENTIONAL_INSTANCE = "fastify"
const INSTANCE_TYPE = /^FastifyInstance\b/
const PLUGIN_TYPE = /^FastifyPlugin\w*/
// A Fastify type, or an alias named for one as Fastify's type-provider guides name theirs
// (`FastifyTypebox`), written bare, through a namespace or through `import("fastify")`.
const FASTIFY_TYPE = /^(?:import\([^)]*\)\.)?(?:[\w$]+\.)*Fastify\w*/

export function pluginFunctionOf(
  symbol: SymbolCandidate<OpaqueAstNode>,
  full: SyntaxNode,
  module: ModuleReading,
): PluginFunction | null {
  // `lastQnameSegment` throws on a broken qname; that is a language-plugin bug not to swallow.
  const name = lastQnameSegment(symbol.name)
  if (symbol.kind === "const") {
    const value = declaratorValue(full, name) ?? defaultExportValue(full)
    const wrapper = value === null ? null : wrapperOf(value, module.names.imports)
    if (wrapper === null) return null
    const plugin = unwrapValue(wrapper.plugin)
    return isInlineFunction(plugin)
      ? read(name, plugin, module, FASTIFY_PLUGIN_EVIDENCE)
      : { name, evidence: FASTIFY_PLUGIN_EVIDENCE, declared: true, registers: true, handed: plugin }
  }
  if (symbol.kind !== "function") return null
  const fn = declaredFunction(full, name)
  const wrapped = module.wrapped.has(name) ? FASTIFY_PLUGIN_EVIDENCE : null
  return fn === null ? null : read(name, fn, module, wrapped)
}

function read(
  name: string,
  fn: SyntaxNode,
  module: ModuleReading,
  wrapper: string | null,
): PluginFunction | null {
  const parameter = firstParameter(fn)
  if (parameter === null) return null
  const declared = wrapper ?? declaredPluginType(fn)
  // A first parameter typed as anything else is not the instance, whatever is called on it.
  if (declared === null && parameter.type !== null && !FASTIFY_TYPE.test(parameter.type)) {
    return null
  }
  const typedInstance = parameter.type !== null && INSTANCE_TYPE.test(parameter.type)
  const saysFastify = module.names.imports.any || parameter.name === CONVENTIONAL_INSTANCE
  if (declared === null && !typedInstance && !saysFastify) return null
  const body = { fn, instance: parameter.name, name }
  const made = registrationsIn(body, namesWithin(module.names, fn))
  const registers = made.some((each) => each.kind !== "register" || !each.called)
  const plugin = { name, handed: null, registers: registers || declared !== null }
  // A plugin's own type, or the wrapper, says so of a plugin that registers nothing; an instance
  // handed to a helper says so only of one that registers on it.
  if (declared !== null) return { ...plugin, evidence: declared, declared: true }
  if (made.length === 0) return null
  if (typedInstance) return { ...plugin, evidence: "FastifyInstance", declared: true }
  // A function that only calls others with what it is handed says nothing of what that is.
  return registers || parameter.name === CONVENTIONAL_INSTANCE
    ? { ...plugin, evidence: SHAPE_EVIDENCE, declared: false }
    : null
}

/** What `export default` hands on, where the language plugin's Symbol is the export itself. */
function defaultExportValue(statement: SyntaxNode): SyntaxNode | null {
  return statement.type === "export_statement" ? statement.childForFieldName("value") : null
}

const TYPE_WRAPPERS: ReadonlySet<string> = new Set([
  "parenthesized_expression",
  "as_expression",
  "satisfies_expression",
  "non_null_expression",
])

/** `const plugin: FastifyPluginAsync = async (fastify) => …`, or the same written with `satisfies`. */
function declaredPluginType(fn: SyntaxNode): string | null {
  for (let cursor = parentNode(fn); cursor !== null; cursor = parentNode(cursor)) {
    const type =
      cursor.type === "variable_declarator"
        ? cursor.childForFieldName("type")?.namedChildren.find((child) => child !== null)
        : cursor.type === "as_expression" || cursor.type === "satisfies_expression"
          ? cursor.namedChildren.at(-1)
          : undefined
    const named = type?.text.match(PLUGIN_TYPE)?.[0]
    if (named !== undefined) return named
    if (!TYPE_WRAPPERS.has(cursor.type)) return null
  }
  return null
}

import {
  asSyntaxNode,
  declaratorValue,
  lastQnameSegment,
  type SyntaxNode,
  unwrapValue,
} from "@aburi/core"
import type { OpaqueAstNode, SymbolCandidate } from "@aburi/types"
import { statementRegistrations } from "./context"
import type { FastifyImports } from "./imports"
import { isWrapperCall } from "./instances"
import type { Registration } from "./registrations"
import { argumentsOf, bodyStatements, firstParameter, isInlineFunction, parentOf } from "./syntax"

/** A function Fastify runs as a plugin, handed the instance its context registers on. */
export interface PluginFunction {
  readonly instance: string
  readonly registrations: readonly Registration[]
  /** What says it is one: `fastify-plugin`, a Fastify type it is written with, or what it registers. */
  readonly evidence: string
  /** Whether that is Fastify's own word for it, rather than its shape. */
  readonly declared: boolean
}

const FASTIFY_PLUGIN_EVIDENCE = "fastify-plugin"
const SHAPE_EVIDENCE = "registers-on-parameter"
// The parameter name Fastify's documentation gives a plugin's instance throughout.
const CONVENTIONAL_INSTANCE = "fastify"
const INSTANCE_TYPE = /^FastifyInstance\b/
const PLUGIN_TYPE = /^FastifyPlugin\w*/

export function pluginFunctionOf(
  symbol: SymbolCandidate<OpaqueAstNode>,
  imports: FastifyImports,
): PluginFunction | null {
  const full = asSyntaxNode(symbol.fullNode)
  if (full === null) return null
  if (symbol.kind === "const") {
    // `lastQnameSegment` throws on a broken qname; that is a language-plugin bug not to swallow.
    const value = declaratorValue(full, lastQnameSegment(symbol.name))
    const [plugin] =
      value?.type === "call_expression" && isWrapperCall(value, imports) ? argumentsOf(value) : []
    return plugin !== undefined && isInlineFunction(plugin)
      ? read(unwrapValue(plugin), imports, FASTIFY_PLUGIN_EVIDENCE)
      : null
  }
  if (symbol.kind !== "function") return null
  const fn = functionOf(full, lastQnameSegment(symbol.name))
  return fn === null ? null : read(fn, imports, null)
}

function read(
  fn: SyntaxNode,
  imports: FastifyImports,
  wrapper: string | null,
): PluginFunction | null {
  const parameter = firstParameter(fn)
  if (parameter === null) return null
  const typedInstance = parameter.type !== null && INSTANCE_TYPE.test(parameter.type)
  const declared = wrapper ?? declaredPluginType(fn)
  const saysFastify = imports.any || parameter.name === CONVENTIONAL_INSTANCE
  if (declared === null && !typedInstance && !saysFastify) return null
  const registrations = statementRegistrations(bodyStatements(fn), parameter.name, imports)
  // A plugin's own type, or the wrapper, says so of a plugin that registers nothing; an instance
  // handed to a helper says so only of one that registers on it.
  const registers = registrations.length > 0
  const evidence = declared ?? (registers && typedInstance ? "FastifyInstance" : null)
  if (evidence !== null)
    return { instance: parameter.name, registrations, evidence, declared: true }
  return registers
    ? { instance: parameter.name, registrations, evidence: SHAPE_EVIDENCE, declared: false }
    : null
}

const FUNCTION_TYPES: ReadonlySet<string> = new Set([
  "function_declaration",
  "function_expression",
  "arrow_function",
])

function functionOf(full: SyntaxNode, name: string): SyntaxNode | null {
  if (FUNCTION_TYPES.has(full.type)) return full
  const declaration =
    full.type === "export_statement" ? (full.childForFieldName("declaration") ?? full) : full
  if (FUNCTION_TYPES.has(declaration.type)) return declaration
  const value = declaratorValue(declaration, name)
  return value !== null && FUNCTION_TYPES.has(value.type) ? value : null
}

const TYPE_WRAPPERS: ReadonlySet<string> = new Set([
  "parenthesized_expression",
  "as_expression",
  "satisfies_expression",
  "non_null_expression",
])

/** `const plugin: FastifyPluginAsync = async (fastify) => …`, or the same written with `satisfies`. */
function declaredPluginType(fn: SyntaxNode): string | null {
  for (let cursor = parentOf(fn); cursor !== null; cursor = parentOf(cursor)) {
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

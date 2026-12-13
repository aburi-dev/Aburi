import {
  asSyntaxNode,
  calleeName,
  declaratorValue,
  lastQnameSegment,
  referenceCalls,
} from "@aburi/core"
import type {
  Confidence,
  FrameworkCall,
  FrameworkClassifyContext,
  OpaqueAstNode,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { type ContextReading, readingOf, routeEntries } from "./context"
import { FASTIFY_DERIVED_BY_PREFIX, type FastifyExtKind } from "./ext-kinds"
import { type FastifyImports, fastifyImportsOf } from "./imports"
import { factoryCallOf } from "./instances"
import { moduleOf } from "./module"
import { pluginFunctionOf } from "./plugin-functions"
import { chainRoot, type Registration, registrationsOn } from "./registrations"
import { programOf } from "./syntax"

type FastifyRole = FastifyExtKind extends `${typeof FASTIFY_DERIVED_BY_PREFIX}:${infer Role}`
  ? Role
  : never

export function classifyFastifySymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const imports = fastifyImportsOf(ctx)
  switch (symbol.kind) {
    case "call":
      return classifyStatement(symbol, ctx, imports)
    case "const":
      return classifyInstance(symbol, imports) ?? classifyPlugin(symbol, ctx, imports)
    case "function":
      return classifyPlugin(symbol, ctx, imports)
    default:
      return null
  }
}

function classifyInstance(
  symbol: SymbolCandidate<OpaqueAstNode>,
  imports: FastifyImports,
): SymbolClassification | null {
  const statement = asSyntaxNode(symbol.fullNode)
  // `lastQnameSegment` throws on a broken qname; that is a language-plugin bug not to swallow.
  const value =
    statement === null ? null : declaratorValue(statement, lastQnameSegment(symbol.name))
  const factory = value === null ? null : factoryCallOf(value, imports)
  if (factory === null) return null
  // `require("fastify")(…)` calls what no name holds.
  const made = calleeName(factory)?.name ?? "require"
  return classified("instance", [made], [], "high", { references: [], served: [] }, false)
}

function classifyPlugin(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
  imports: FastifyImports,
): SymbolClassification | null {
  const full = asSyntaxNode(symbol.fullNode)
  const program = full === null ? null : programOf(full)
  if (program === null) return null
  const module = moduleOf(program, ctx, imports)
  const plugin = pluginFunctionOf(symbol, module)
  if (plugin === null) return null
  const confidence: Confidence = plugin.declared && imports.any ? "high" : "medium"
  const reading = readingOf(module.pluginSinks(plugin.name))
  return classified("plugin", [plugin.evidence], [], confidence, reading, false)
}

/** A registration a module makes at its top level, the language plugin's call Symbol. */
function classifyStatement(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
  imports: FastifyImports,
): SymbolClassification | null {
  const call = asSyntaxNode(symbol.fullNode)
  const root = call === null ? null : chainRoot(call)
  const program = call === null ? null : programOf(call)
  if (call === null || root === null || program === null) return null
  const module = moduleOf(program, ctx, imports)
  // A name the module binds to an instance it makes is Fastify's; any other is the pattern's alone.
  const made = module.instances.has(root)
  if (!made && !imports.any) return null
  const registrations = registrationsOn(call, root, module.file)
  const outermost = registrations.at(-1)
  const sink = module.statementSink(call)
  if (outermost === undefined || sink === undefined) return null
  const role = roleOf(registrations, outermost)
  const named = registrations.filter(
    (registration) => roleOf([registration], registration) === role,
  )
  // A shorthand route's method and path are in the Symbol's name; any other route's are not.
  const bare =
    role === "not-found-handler" ||
    (named.length === 1 && named[0]?.kind === "route" && named[0].shorthand)
  return classified(
    role,
    [...new Set([outermost, ...named.toReversed()].map(({ callee }) => callee.name))],
    detailsOf(role, named),
    made ? "high" : "medium",
    readingOf([sink]),
    bare,
  )
}

function roleOf(registrations: readonly Registration[], outermost: Registration): FastifyRole {
  if (registrations.some(({ kind }) => kind === "route")) return "route"
  if (registrations.some(({ kind }) => kind === "not-found-handler")) return "not-found-handler"
  switch (outermost.kind) {
    case "register":
      return outermost.body?.name === null ? "plugin" : "register"
    case "hook":
      return "hook"
    case "error-handler":
      return "error-handler"
    case "route":
      return "route"
    case "not-found-handler":
      return "not-found-handler"
    default:
      return outermost satisfies never
  }
}

function detailsOf(role: FastifyRole, registrations: readonly Registration[]): string[] {
  return registrations.flatMap((registration) => {
    switch (registration.kind) {
      case "route":
        return role === "route" && registrations.length === 1 && registration.route.schema !== null
          ? [schemaEntry(registration.route.schema)]
          : []
      case "hook":
        return [`hook:${registration.hook}`]
      case "register":
        return [
          ...(registration.prefix === null ? [] : [`prefix:${registration.prefix}`]),
          ...(registration.wrapped ? ["fastify-plugin"] : []),
        ]
      default:
        return []
    }
  })
}

// The parts of the request and reply a route validates are its contract; a schema held in a name
// says only that it has one.
function schemaEntry(parts: readonly string[]): string {
  return parts.length === 0 ? "schema" : `schema:${parts.join(",")}`
}

/**
 * The classification, whose middleware names each route a Symbol serves, bare where the Symbol's
 * name says which one route it registers.
 */
function classified(
  role: FastifyRole,
  names: readonly string[],
  details: readonly string[],
  confidence: Confidence,
  reading: ContextReading,
  bare: boolean,
): SymbolClassification {
  const [only, ...others] = reading.served
  const middleware =
    bare && only !== undefined && others.length === 0
      ? only.middleware
      : routeEntries(reading.served)
  const calls = uniqueCalls(
    referenceCalls([
      ...reading.served.flatMap(({ references }) => references),
      ...reading.references,
    ]),
  )
  return {
    extKind: `${FASTIFY_DERIVED_BY_PREFIX}:${role}` satisfies FastifyExtKind,
    derivedBy: [
      ...names.map((name) => `${FASTIFY_DERIVED_BY_PREFIX}:${role}:${name}`),
      ...details,
    ].join(";"),
    confidence,
    ...(middleware.length > 0 ? { middleware } : {}),
    ...(calls.length > 0 ? { calls } : {}),
  }
}

// One hook runs for every route of its context, so it is one call, however many routes name it.
function uniqueCalls(calls: readonly FrameworkCall[]): FrameworkCall[] {
  const seen = new Set<string>()
  return calls.filter(({ target, line }) => {
    const key = `${line}\u0000${target}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

import {
  asSyntaxNode,
  calleeName,
  declaratorValue,
  lastQnameSegment,
  referenceCalls,
  type SyntaxNode,
} from "@aburi/core"
import type {
  Confidence,
  FrameworkClassifyContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { type ContextReading, handingOn, readingOf, routeEntries } from "./context"
import { FASTIFY_DERIVED_BY_PREFIX, type FastifyExtKind } from "./ext-kinds"
import { fastifyImportsOf } from "./imports"
import { factoryCallOf, providerAliasOf, TYPE_PROVIDER } from "./instances"
import { moduleOf } from "./module"
import { pluginFunctionOf } from "./plugin-functions"
import { chainRoot, type Registration, registrationsOn } from "./registrations"
import { uniqueBy } from "./syntax"

type FastifyRole = FastifyExtKind extends `${typeof FASTIFY_DERIVED_BY_PREFIX}:${infer Role}`
  ? Role
  : never

const REGISTERS_ON_OWN = "registers-on-own"

export function classifyFastifySymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const node = asSyntaxNode(symbol.fullNode)
  if (node === null) return null
  switch (symbol.kind) {
    case "call":
      return classifyStatement(node, ctx)
    case "const":
      return classifyInstance(symbol, node, ctx) ?? classifyFunction(symbol, node, ctx)
    case "function":
      return classifyFunction(symbol, node, ctx)
    default:
      return null
  }
}

function classifyInstance(
  symbol: SymbolCandidate<OpaqueAstNode>,
  statement: SyntaxNode,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  // `lastQnameSegment` throws on a broken qname; that is a language-plugin bug not to swallow.
  const name = lastQnameSegment(symbol.name)
  const value = declaratorValue(statement, name)
  if (value === null) return null
  const imports = fastifyImportsOf(ctx)
  const module = moduleOf(ctx, statement)
  const factory = factoryCallOf(value, imports)
  const handed = module.handedSink(name)
  const reading = readingOf(handed === undefined ? [] : [handed])
  if (factory !== null) {
    return classified({
      role: "instance",
      // `require("fastify")(…)` calls what no name holds.
      names: [calleeName(factory)?.name ?? "require"],
      confidence: "high",
      reading,
      scope: ROOT_SCOPE,
    })
  }
  const of = providerAliasOf(value)
  const made = module.instances.has(name)
  if (of === null || (!made && !imports.any)) return null
  // The name holds the instance it is given a type provider from, so it is served where that is.
  const view = { kind: "mount", protocol: "http", path: "/", on: of, name } as const
  return classified({
    role: "instance",
    names: [`${of}.${TYPE_PROVIDER}`],
    confidence: made ? "high" : "medium",
    reading,
    scope: [...SCOPE, view],
  })
}

const SCOPE: readonly RouteDeclaration[] = [{ kind: "scope", protocol: "http" }]
/** An instance is served at the root of the server that listens with it. */
const ROOT_SCOPE: readonly RouteDeclaration[] = [{ kind: "scope", protocol: "http", root: true }]

/** A function handed an instance to register on, or one that makes its own. */
function classifyFunction(
  symbol: SymbolCandidate<OpaqueAstNode>,
  node: SyntaxNode,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const module = moduleOf(ctx, node)
  const plugin = pluginFunctionOf(symbol, node, module)
  if (plugin !== null) {
    const { name, handed } = plugin
    return classified({
      role: plugin.registers ? "plugin" : null,
      names: [plugin.evidence],
      confidence: plugin.declared && module.names.imports.any ? "high" : "medium",
      reading: readingOf(
        handed === null ? module.pluginSinks(name) : [handingOn(handed, module.names)],
      ),
      scope: SCOPE,
    })
  }
  const made = module.factorySink(lastQnameSegment(symbol.name))
  return made === undefined
    ? null
    : classified({
        role: "factory",
        names: [REGISTERS_ON_OWN],
        confidence: "high",
        reading: readingOf([made]),
        scope: ROOT_SCOPE,
      })
}

/** A registration a module makes at its top level, the language plugin's call Symbol. */
function classifyStatement(
  call: SyntaxNode,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const root = chainRoot(call)
  if (root === null) return null
  const module = moduleOf(ctx, call)
  // A name the module binds to an instance it makes is Fastify's; any other is the pattern's alone.
  const made = module.instances.has(root)
  if (!made && !module.names.imports.any) return null
  const registrations = registrationsOn(call, root, module.names)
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
  return classified({
    role,
    names: [...new Set([outermost, ...named.toReversed()].map(({ callee }) => callee.name))],
    details: detailsOf(role, named),
    confidence: made ? "high" : "medium",
    reading: readingOf([sink]),
    bare,
  })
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

interface Classified {
  /** Null for a function that only hands on the instance it is handed. */
  readonly role: FastifyRole | null
  readonly names: readonly string[]
  readonly details?: readonly string[]
  readonly confidence: Confidence
  readonly reading: ContextReading
  /** Whether the Symbol's name says which one route it registers. */
  readonly bare?: boolean
  /** The scope a Symbol that is, makes or is handed an instance declares. */
  readonly scope?: readonly RouteDeclaration[]
}

/**
 * The classification, whose middleware names each plugin a Symbol registers by reference in load
 * order, then each route it serves, one route bare where the Symbol's name says which it is.
 */
function classified({
  role,
  names,
  details = [],
  confidence,
  reading,
  bare = false,
  scope = [],
}: Classified): SymbolClassification {
  const [only, ...others] = reading.served
  const middleware =
    bare && only !== undefined && others.length === 0
      ? only.middleware
      : [...reading.registered, ...routeEntries(reading.served)]
  // One hook runs for every route of its context, so it is one call, however many routes name it.
  const calls = uniqueBy(
    referenceCalls([
      ...reading.served.flatMap(({ references }) => references),
      ...reading.references,
    ]),
    ({ target, line }) => `${line}\u0000${target}`,
  )
  const routes = [...scope, ...reading.routes]
  const lead = `${FASTIFY_DERIVED_BY_PREFIX}:${role ?? "handed"}`
  return {
    ...(role === null
      ? {}
      : { extKind: `${FASTIFY_DERIVED_BY_PREFIX}:${role}` satisfies FastifyExtKind }),
    derivedBy: [...names.map((name) => `${lead}:${name}`), ...details].join(";"),
    confidence,
    ...(middleware.length > 0 ? { middleware } : {}),
    ...(calls.length > 0 ? { calls } : {}),
    ...(routes.length > 0 ? { routes } : {}),
  }
}

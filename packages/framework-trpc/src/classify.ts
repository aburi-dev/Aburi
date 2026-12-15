import {
  asSyntaxNode,
  calleeName,
  chainCalls,
  declaratorValue,
  decodeStringLiteral,
  lastQnameSegment,
  middlewareNames,
  parentNode,
  referenceCalls,
  rootNode,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import {
  COMPUTED_TARGET_SEGMENT,
  type FrameworkCall,
  type FrameworkClassifyContext,
  type OpaqueAstNode,
  type RouteDeclaration,
  type SymbolCandidate,
  type SymbolClassification,
  type TrpcMethod,
} from "@aburi/types"
import { type Chain, readChain } from "./chain"
import { TRPC_DERIVED_BY_PREFIX, type TrpcExtKind } from "./ext-kinds"
import { hasTrpcServerImport } from "./imports"

type TrpcRole = TrpcExtKind extends `${typeof TRPC_DERIVED_BY_PREFIX}:${infer Role}` ? Role : never

const ROUTER_FACTORIES: ReadonlySet<string> = new Set(["router", "createTRPCRouter"])
const PROCEDURE_TERMINALS: ReadonlySet<string> = new Set(["query", "mutation", "subscription"])
const BUILDER_STEPS: ReadonlySet<string> = new Set(["use", "input", "output", "meta", "concat"])
// `concat` hands over another builder, whose middleware runs where the call is written.
const MIDDLEWARE_STEPS: ReadonlySet<string> = new Set(["use", "concat"])
const BUILDS_A_PROCEDURE: ReadonlySet<TrpcRole> = new Set(["procedure", "base-procedure"])
const RESOLVER_TYPES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "generator_function",
  "identifier",
  "member_expression",
  "call_expression",
])
// tRPC's documentation and create-t3-app name a base procedure `procedure` or `…Procedure`.
const PROCEDURE_NAME = /(^p|P)rocedure$/

export function classifyTrpcSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  if (symbol.kind !== "const") return null
  const statement = asSyntaxNode(symbol.fullNode)
  if (statement === null) return null
  // `lastQnameSegment` throws on a broken qname; that is a language-plugin bug not to swallow.
  const initializer = declaratorValue(statement, lastQnameSegment(symbol.name))
  const chain = initializer === null ? null : readChain(initializer)
  const importsTrpc = hasTrpcServerImport(ctx.imports)
  const role = chain === null ? null : roleOf(chain, importsTrpc)
  if (chain === null || role === null) return null
  const { middleware, calls, routes } = BUILDS_A_PROCEDURE.has(role)
    ? { ...builtOn(chain), routes: ownRoute(role, chain) }
    : role === "router"
      ? servedBy(chain, importsTrpc, isRootRouter(statement, lastQnameSegment(symbol.name)))
      : { middleware: [], calls: [], routes: [] }
  return {
    extKind: `${TRPC_DERIVED_BY_PREFIX}:${role}` satisfies TrpcExtKind,
    derivedBy: `${TRPC_DERIVED_BY_PREFIX}:${role}:${chain.name}`,
    // Most of these names are tRPC's conventions rather than its exports, so only the import
    // makes them tRPC's.
    confidence: importsTrpc ? "high" : "medium",
    ...(middleware.length > 0 ? { middleware } : {}),
    ...(calls.length > 0 ? { calls } : {}),
    ...(routes.length > 0 ? { routes } : {}),
  }
}

// A procedure declared on its own is served where a router mounts it, at the router's key.
function ownRoute(role: TrpcRole, chain: Chain): RouteDeclaration[] {
  const family = procedureFamily(chain.leaf)
  if (role !== "procedure" || family === null) return []
  return [{ kind: "endpoint", protocol: "trpc", method: family, path: "" }]
}

function procedureFamily(leaf: string): TrpcMethod | null {
  return leaf === "query" || leaf === "mutation" || leaf === "subscription" ? leaf : null
}

interface BuiltOn {
  readonly middleware: readonly string[]
  readonly calls: readonly FrameworkCall[]
}

// A base procedure the chain starts from runs its middleware first, as the builder a `concat`
// joins runs its own where the call is written.
function builtOn(chain: Chain): BuiltOn {
  const onBase = !readsInstanceProcedure(chain)
  const handlers =
    chain.call === null
      ? []
      : chainCalls(chain.call)
          .toReversed()
          .filter((step) => MIDDLEWARE_STEPS.has(calleeName(step)?.leaf ?? ""))
          .flatMap(argumentsOf)
  return {
    middleware: [...(onBase ? [chain.root] : []), ...middlewareNames(handlers)],
    calls: referenceCalls(
      onBase && chain.rootReference !== null ? [chain.rootReference, ...handlers] : handlers,
    ),
  }
}

/**
 * What a router's object holds at a path a client calls: a procedure written in place, or a name
 * whose router or procedure tRPC serves there.
 */
type Served =
  | { readonly path: string; readonly family: TrpcMethod; readonly built: BuiltOn }
  | { readonly path: string; readonly mounted: FrameworkCall }

interface RouterServes extends BuiltOn {
  readonly routes: readonly RouteDeclaration[]
}

// A procedure written in place is no Symbol, so the router names what each is built on under its
// path, two on one base staying apart, and serves it. tRPC looks a procedure up by its path, so key
// order is not named.
function servedBy(router: Chain, importsTrpc: boolean, root: boolean): RouterServes {
  const served = routerServes(router, importsTrpc, []).toSorted((a, b) =>
    a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
  )
  // A key the source does not spell is at a path no client can be told apart by.
  const named = served.filter((entry) => !entry.path.split(".").includes(COMPUTED_TARGET_SEGMENT))
  const scope: RouteDeclaration = { kind: "scope", protocol: "trpc", ...(root ? { root } : {}) }
  return {
    middleware: served.flatMap((entry) =>
      "built" in entry ? entry.built.middleware.map((name) => `${entry.path}:${name}`) : [],
    ),
    calls: served.flatMap((entry) => ("built" in entry ? entry.built.calls : [entry.mounted])),
    routes: [
      scope,
      ...named.map(
        (entry): RouteDeclaration =>
          "built" in entry
            ? { kind: "endpoint", protocol: "trpc", method: entry.family, path: entry.path }
            : { kind: "mount", protocol: "trpc", path: entry.path, name: entry.mounted.target },
      ),
    ],
  }
}

/**
 * Whether the router's own file serves it as the root a client calls: it writes the router's type
 * for clients (`typeof appRouter`), makes callers of it, or hands it to an adapter as `router`.
 */
function isRootRouter(declaration: SyntaxNode, name: string): boolean {
  let found = false
  const visit = (node: SyntaxNode): void => {
    if (found) return
    if (namesRoot(node, name)) {
      found = true
      return
    }
    for (const child of node.namedChildren) if (child !== null) visit(child)
  }
  visit(rootNode(declaration))
  return found
}

function namesRoot(node: SyntaxNode, name: string): boolean {
  switch (node.type) {
    case "type_alias_declaration": {
      const value = node.childForFieldName("value")
      const [queried] = value?.type === "type_query" ? writtenChildren(value) : []
      return queried?.type === "identifier" && queried.text === name
    }
    case "call_expression": {
      const callee = calleeName(node)
      if (callee?.leaf === CALLER_FACTORY) {
        const [first] = argumentsOf(node)
        return first !== undefined && isName(first, name)
      }
      const receiver = node.childForFieldName("function")
      const object =
        receiver?.type === "member_expression" ? receiver.childForFieldName("object") : null
      return callee?.leaf === CREATE_CALLER && object !== null && isName(object, name)
    }
    case "pair": {
      const key = node.childForFieldName("key")
      const value = node.childForFieldName("value")
      return key?.text === ADAPTER_KEY && value !== null && isName(value, name) && inArguments(node)
    }
    case "shorthand_property_identifier":
      return node.text === ADAPTER_KEY && name === ADAPTER_KEY && inArguments(node)
    default:
      return false
  }
}

const CALLER_FACTORY = "createCallerFactory"
const CREATE_CALLER = "createCaller"
const ADAPTER_KEY = "router"
// tRPC's adapters: `createHTTPServer`, `createNextApiHandler`, `fetchRequestHandler`,
// `createExpressMiddleware`, `applyWSSHandler`.
const ADAPTER = /(?:Handler|Server|Middleware)$/

function isName(node: SyntaxNode, name: string): boolean {
  const value = unwrapValue(node)
  return value.type === "identifier" && value.text === name
}

// An adapter is handed its options in a call: `createHTTPServer({ router: appRouter })`.
function inArguments(entry: SyntaxNode): boolean {
  const object = parentNode(entry)
  const list = object?.type === "object" ? parentNode(object) : null
  const call = list?.type === "arguments" ? parentNode(list) : null
  const callee = call === null ? null : calleeName(call)
  return callee !== null && ADAPTER.test(callee.leaf)
}

function routerServes(router: Chain, importsTrpc: boolean, keys: readonly string[]): Served[] {
  const args = router.call === null ? [] : argumentsOf(router.call)
  if (router.leaf !== "mergeRouters") {
    const [procedures] = args
    return procedures === undefined ? [] : objectServes(unwrapValue(procedures), importsTrpc, keys)
  }
  // A merged router's procedures are served at the paths it gives them.
  return args.flatMap((merged) => {
    const written = unwrapValue(merged)
    const chain = readChain(written)
    if (chain !== null && roleOf(chain, importsTrpc) === "router") {
      return routerServes(chain, importsTrpc, keys)
    }
    return mountOf(written, keys)
  })
}

function objectServes(object: SyntaxNode, importsTrpc: boolean, keys: readonly string[]): Served[] {
  if (object.type !== "object") return []
  return writtenChildren(object).flatMap((entry) => {
    if (entry.type === "shorthand_property_identifier") return mountOf(entry, [...keys, entry.text])
    const value = entry.type === "pair" ? entry.childForFieldName("value") : null
    if (value === null) return []
    const at = [...keys, propertyKey(entry)]
    const written = unwrapValue(value)
    // tRPC reads a plain object as a router written in place.
    if (written.type === "object") return objectServes(written, importsTrpc, at)
    const chain = readChain(written)
    const role = chain === null ? null : roleOf(chain, importsTrpc)
    if (chain === null || role === null) return mountOf(written, at)
    if (role === "router") return routerServes(chain, importsTrpc, at)
    const family = role === "procedure" ? procedureFamily(chain.leaf) : null
    return family === null ? [] : [{ path: at.join("."), family, built: builtOn(chain) }]
  })
}

// A name or member path tRPC is handed serves the router or procedure it holds at the path.
function mountOf(written: SyntaxNode, keys: readonly string[]): Served[] {
  const reference =
    written.type === "shorthand_property_identifier"
      ? [{ target: written.text, line: written.startPosition.row + 1 }]
      : referenceCalls([written])
  return reference.map((mounted) => ({ path: keys.join("."), mounted }))
}

// A call target names what it cannot read `<computed>`, and so does a key.
function propertyKey(pair: SyntaxNode): string {
  const key = pair.childForFieldName("key")
  return (key === null ? null : keyName(key)) ?? COMPUTED_TARGET_SEGMENT
}

function keyName(key: SyntaxNode): string | null {
  switch (key.type) {
    case "property_identifier":
      return key.text
    case "number":
      return numberKeyName(key.text)
    case "string":
    case "template_string": {
      const { value, whole } = decodeStringLiteral(key)
      return whole ? value : null
    }
    case "computed_property_name": {
      const [expression] = writtenChildren(key)
      return expression === undefined ? null : keyName(unwrapValue(expression))
    }
    default:
      return null
  }
}

// A number key names its property by its value, so `0x10`, `1_6` and `16` are one key.
function numberKeyName(text: string): string {
  const digits = text.replaceAll("_", "")
  return BIGINT_LITERAL.test(digits)
    ? BigInt(digits.slice(0, -1)).toString()
    : String(Number(digits))
}

const BIGINT_LITERAL = /^(?:0[box][\da-f]+|\d+)n$/i

function roleOf(chain: Chain, importsTrpc: boolean): TrpcRole | null {
  const { call, leaf } = chain
  // `procedure` is a domain word as well (`form.procedure`), and a bare read says nothing more,
  // so it is taken only off a plain name in the file that creates tRPC's instance.
  if (call === null) {
    const instanceRead =
      leaf === "procedure" && chain.path.length === 0 && isInstanceName(chain.root)
    return instanceRead && importsTrpc ? "base-procedure" : null
  }
  const args = argumentsOf(call)
  if (leaf === "create") return chain.root === "initTRPC" ? "instance" : null
  if (ROUTER_FACTORIES.has(leaf)) {
    const [only, ...rest] = args
    return only !== undefined && rest.length === 0 && unwrapValue(only).type === "object"
      ? "router"
      : null
  }
  if (leaf === "mergeRouters") return args.length > 0 ? "router" : null
  if (leaf === "middleware") return isResolver(args) ? "middleware" : null
  if (!buildsOnProcedure(chain)) return null
  if (PROCEDURE_TERMINALS.has(leaf)) return isResolver(args) ? "procedure" : null
  return BUILDER_STEPS.has(leaf) ? "base-procedure" : null
}

function buildsOnProcedure(chain: Chain): boolean {
  return readsInstanceProcedure(chain) || PROCEDURE_NAME.test(chain.root)
}

function readsInstanceProcedure(chain: Chain): boolean {
  const read = chain.call === null ? chain.leaf : chain.path.at(-1)
  return read === "procedure" && isInstanceName(chain.root)
}

// tRPC's instance is held under a plain name (`t`), never `this` or an expression.
function isInstanceName(root: string): boolean {
  return root !== "this" && root !== COMPUTED_TARGET_SEGMENT
}

// A tagged template's `arguments` is the template itself, which hands over no resolver.
function argumentsOf(call: SyntaxNode): SyntaxNode[] {
  const list = call.childForFieldName("arguments")
  return list?.type === "arguments" ? writtenChildren(list) : []
}

function isResolver(args: readonly SyntaxNode[]): boolean {
  const [only, ...rest] = args
  return only !== undefined && rest.length === 0 && RESOLVER_TYPES.has(unwrapValue(only).type)
}

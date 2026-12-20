import {
  asSyntaxNode,
  calleeName,
  declaratorValue,
  isDefaultExportQname,
  lastQnameSegment,
  middlewareNames,
  moduleRoot,
  recordedFrameworks,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import {
  COMPUTED_TARGET_SEGMENT,
  type Confidence,
  type FrameworkClassifyContext,
  type OpaqueAstNode,
  type RouteDeclaration,
  type SymbolCandidate,
  type SymbolClassification,
} from "@aburi/types"
import {
  type Chain,
  type ChainPath,
  dottedName,
  factoryMethodOf,
  type RouteStep,
  readChain,
  type Step,
  type UseStep,
} from "./chain"
import { HONO_DERIVED_BY_PREFIX, type HonoExtKind } from "./ext-kinds"
import { type HonoImports, honoImportsOf } from "./imports"
import { frameworkHonoManifest } from "./manifest"
import { type AppBinding, type HonoModule, honoModuleOf } from "./module"
import { honoRoutePaths, type WrittenPath } from "./paths"

type HonoRole = HonoExtKind extends `${typeof HONO_DERIVED_BY_PREFIX}:${infer Role}` ? Role : never

interface Reading {
  readonly imports: HonoImports
  readonly module: HonoModule
  /** Whether a name the module makes no app of may be one of Hono's. */
  readonly honoFile: boolean
}

/** The frameworks whose apps register routes by Hono's method names, and have a plugin of their own. */
const OTHER_ROUTERS: ReadonlySet<string> = new Set(["express", "fastify"])

export function classifyHonoSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const node = asSyntaxNode(symbol.fullNode)
  if (node === null) return null
  const imports = honoImportsOf(ctx)
  const reading: Reading = {
    imports,
    module: honoModuleOf(moduleRoot(node), ctx, imports),
    honoFile: isWrittenAgainstHono(imports, ctx),
  }
  switch (symbol.kind) {
    case "call":
      return classifyStatement(node, reading)
    case "const":
      return classifyBinding(node, lastQnameSegment(symbol.name), reading)
    case "function":
      return classifyFunction(node, symbol.name, reading)
    default:
      return null
  }
}

/**
 * A file that imports Hono, or one that imports no other router in a package that depends on Hono
 * and on no other router: where the package depends on two, only an import says which a file is
 * written against.
 */
function isWrittenAgainstHono(imports: HonoImports, ctx: FrameworkClassifyContext): boolean {
  if (imports.any) return true
  if (imports.otherRouter) return false
  const recorded = recordedFrameworks(ctx.component, ctx.nearestPackage)
  return (
    recorded.some((framework) => frameworkHonoManifest.provides.frameworks.includes(framework)) &&
    !recorded.some((framework) => OTHER_ROUTERS.has(framework))
  )
}

/** A registration a module makes at its top level, the language plugin's call Symbol. */
function classifyStatement(call: SyntaxNode, reading: Reading): SymbolClassification | null {
  const chain = readChain(call, reading.module)
  return chain === null ? null : classifyRegistrations(chain, reading, false)
}

function classifyBinding(
  statement: SyntaxNode,
  name: string,
  reading: Reading,
): SymbolClassification | null {
  const value = declaratorValue(statement, name)
  if (value === null) return null
  const definition =
    middlewareDefiner(value, reading) ?? annotatedMiddleware(declaratorOf(statement, name), reading)
  if (definition !== null) return definedMiddleware(definition)
  const chain = readChain(value, reading.module)
  if (chain === null) return null
  if (chain.start.kind === "made") {
    // A call the scan does not read hands back what it likes, which need not be the app.
    if (!chain.handsBackApp) return null
    const exportedHere = statement.type === "export_statement" && isDefaultExportQname(name)
    return classifyApp(chain, name, exportedHere, reading)
  }
  if (chain.steps.length === 0) return null
  return chain.steps.some(({ kind }) => kind === "base-path")
    ? classifyView(chain, reading)
    : classifyRegistrations(chain, reading, true)
}

/**
 * A function a module-level `const` holds, which the language plugin reads as the function itself
 * and names after the binding.
 */
function classifyFunction(
  fn: SyntaxNode,
  name: string,
  reading: Reading,
): SymbolClassification | null {
  const declarator = writtenChildren(moduleRoot(fn))
    .map((statement) => declaratorOf(statement, name))
    .find((each) => each !== null)
  const value = declarator?.childForFieldName("value")
  const held = value === null || value === undefined ? null : unwrapValue(value)
  if (held?.text !== fn.text || held.startPosition.row !== fn.startPosition.row) return null
  const definition = annotatedMiddleware(declarator ?? null, reading)
  return definition === null ? null : definedMiddleware(definition)
}

function definedMiddleware(how: string): SymbolClassification {
  return {
    extKind: role("middleware-definition"),
    derivedBy: `${role("middleware-definition")}:${how}`,
    confidence: "high",
  }
}

function classifyApp(
  chain: Chain,
  name: string,
  exportedHere: boolean,
  { module }: Reading,
): SymbolClassification {
  const bound = [...module.apps].filter(([, app]) => app.origin === name).map(([each]) => each)
  const served = [
    ...(exportedHere ? ["export-default"] : []),
    ...bound.flatMap((each) => module.served.get(each) ?? []),
  ]
  const entries = [...new Set(served)]
  const views = bound.filter((each) => module.apps.get(each)?.view === true)
  return classified({
    extKind: role("app"),
    derivedBy: [
      `${role("app")}:${chain.start.kind === "made" ? chain.start.how : ""}`,
      ...basePathEntries(chain),
      ...entries.map((how) => `${HONO_DERIVED_BY_PREFIX}:entry:${how}`),
      ...routeEntries(chain),
    ],
    confidence: "high",
    chain,
    on: undefined,
    declared: [
      { kind: "scope", protocol: "http", ...(entries.length > 0 ? { root: true } : {}) },
      ...views.map((view) => ({
        kind: "mount" as const,
        protocol: "http" as const,
        path: "/",
        name: view,
      })),
    ],
  })
}

/**
 * A name bound to a chain on an app holds the app or a view sharing its routes, so whatever mounts
 * one serves the other's too: each mounts the other at its root, and where neither is mounted
 * elsewhere the ring leaves the app served as it was. An app the module does not make cannot
 * mount the name back, so the name mounts nothing.
 */
function ringMounts({ name, app }: Origin): RouteDeclaration[] {
  return app.made ? [{ kind: "mount", protocol: "http", path: "/", name }] : []
}

/** A const bound to another app's `basePath`: an app of its own whose routes are the other's. */
function classifyView(chain: Chain, reading: Reading): SymbolClassification | null {
  const origin = originOf(chain, reading)
  if (origin === null) return null
  const basePath = chain.steps.find(({ kind }) => kind === "base-path")
  return classified({
    extKind: role("app"),
    derivedBy: [
      `${role("app")}:${basePath?.callee.name ?? ""}`,
      ...basePathEntries(chain),
      ...routeEntries(chain),
    ],
    confidence: origin.app.made ? "high" : "medium",
    chain,
    on: origin.name,
    declared: ringMounts(origin),
  })
}

function classifyRegistrations(
  chain: Chain,
  reading: Reading,
  bound: boolean,
): SymbolClassification | null {
  const origin = originOf(chain, reading)
  const registering = chain.steps.filter(({ kind }) => kind !== "base-path")
  const outermost = registering.at(-1)
  if (origin === null || outermost === undefined || outermost.kind === "base-path") return null
  const kind = registering.some((step) => step.kind === "route") ? "route" : outermost.kind
  const own = registering.filter((step) => step.kind === kind).toReversed()
  return classified({
    extKind: role(ROLE_OF_STEP[kind]),
    derivedBy: [
      ...new Set(own.map(({ callee }) => `${role(ROLE_OF_STEP[kind])}:${callee.name}`)),
      ...routeEntries(chain),
    ],
    confidence: origin.app.made ? "high" : "medium",
    chain,
    on: origin.name,
    declared: bound ? ringMounts(origin) : [],
  })
}

/** Each method the chain's routes register, and the path where it registers one route at one. */
function routeEntries({ steps, registersUnread }: Chain): string[] {
  const routes = steps.filter((step): step is RouteStep => step.kind === "route")
  const [only, ...others] = routes
  const [onlyPath, ...otherPaths] = only?.at ?? []
  const path =
    !registersUnread && others.length === 0 && onlyPath !== undefined && otherPaths.length === 0
      ? writtenPath(onlyPath)
      : null
  return [
    ...new Set(routes.flatMap(({ methods }) => (methods ?? []).map(methodEntry))),
    ...(path === null ? [] : [`${HONO_DERIVED_BY_PREFIX}:path:${path}`]),
  ]
}

const ROLE_OF_STEP = {
  route: "route",
  use: "middleware",
  mount: "mount",
  "error-handler": "error-handler",
  "not-found-handler": "not-found-handler",
} as const satisfies Record<Exclude<Step["kind"], "base-path">, HonoRole>

const NO_APP: AppBinding = { origin: "", basePaths: [], made: false, view: false }

interface Origin {
  readonly name: string
  readonly app: AppBinding
}

/**
 * The app a chain on a name registers on, read through the views the module binds. A name the
 * module binds to anything else is no app; one bound to no app it makes is Hono's only in a file
 * written against Hono, and never where an import of another package binds it.
 */
function originOf(chain: Chain, { imports, module, honoFile }: Reading): Origin | null {
  if (chain.start.kind !== "named") return null
  const app = module.apps.get(chain.start.name)
  if (app?.made === true) return { name: app.origin, app }
  if (module.others.has(chain.start.name) || !honoFile) return null
  const name = app?.origin ?? chain.start.name
  return imports.fromOtherPackages.has(name) ? null : { name, app: app ?? NO_APP }
}

interface Classified {
  readonly extKind: HonoExtKind
  readonly derivedBy: readonly string[]
  readonly confidence: Confidence
  readonly chain: Chain
  /** The app the chain's routes are in, where it is not the Symbol's own. */
  readonly on: string | undefined
  /** What the Symbol declares besides the routes and mounts its chain registers. */
  readonly declared: readonly RouteDeclaration[]
}

function classified({
  extKind,
  derivedBy,
  confidence,
  chain,
  on,
  declared,
}: Classified): SymbolClassification {
  const middleware = registrationMiddleware(chain.steps)
  const calls = referenceCalls(chain.steps.flatMap(handlersOf))
  const routes = [...declared, ...declarationsOf(chain.steps, on)]
  return {
    extKind,
    derivedBy: derivedBy.join(";"),
    confidence,
    ...(middleware.length > 0 ? { middleware } : {}),
    ...(calls.length > 0 ? { calls } : {}),
    ...(routes.length > 0 ? { routes } : {}),
  }
}

/** Everything a step hands Hono to run or serve, which Hono calls on the Symbol's behalf. */
function handlersOf(step: Step): readonly SyntaxNode[] {
  switch (step.kind) {
    case "mount":
      return [step.app]
    case "base-path":
      return []
    default:
      return step.handlers
  }
}

/**
 * What each registration runs ahead of its handler: every handler a `use` takes, and all but the
 * last a route takes. Where the chain makes several registrations, each name is led by the method
 * and the path of the one that runs it, written as one string literal, so a diff reading the entry
 * as code takes neither for a name a rename rewrites; a registration that runs none is marked by
 * its method and path alone.
 */
function registrationMiddleware(steps: readonly Step[]): string[] {
  const registrations = steps.filter(
    (step): step is RouteStep | UseStep => step.kind === "route" || step.kind === "use",
  )
  const qualified = registrations.length > 1
  return registrations.flatMap((step) => {
    const names = middlewareNames(step.kind === "use" ? step.handlers : aheadOfLast(step.handlers))
    if (!qualified) return names
    return registrationKeys(step).flatMap((key) =>
      names.length === 0 ? [key] : names.map((name) => `${key} ${name}`),
    )
  })
}

// A spread may hold middleware as well as the handler, and what it holds is not seen.
function aheadOfLast(handlers: readonly SyntaxNode[]): readonly SyntaxNode[] {
  const last = handlers.at(-1)
  return last !== undefined && unwrapValue(last).type === "spread_element"
    ? handlers
    : handlers.slice(0, -1)
}

/** Each method and path a registration answers, in the order Hono registers them. */
function registrationKeys(step: RouteStep | UseStep): string[] {
  const methods =
    step.kind === "use"
      ? [USE_KEY]
      : (step.methods?.map((method) => (method === "*" ? ALL_KEY : method.toLowerCase())) ?? [
          COMPUTED_TARGET_SEGMENT,
        ])
  const paths = step.kind === "use" ? [step.written] : step.written
  return paths.flatMap((path) =>
    methods.map((method) => JSON.stringify(`${method} ${chainPathText(path)}`)),
  )
}

const USE_KEY = "use"
const ALL_KEY = "all"

function chainPathText(pieces: ChainPath): string {
  const segments = pieces.flatMap((piece) =>
    piece === null || piece === undefined
      ? [COMPUTED_TARGET_SEGMENT]
      : piece.split("/").filter((segment) => segment.length > 0),
  )
  return `/${segments.join("/")}`
}

const UNSAID_PREFIX = "*/"

function declarationsOf(steps: readonly Step[], on: string | undefined): RouteDeclaration[] {
  const within = on === undefined ? {} : { on }
  return steps.flatMap((step): RouteDeclaration[] => {
    if (step.kind === "route") {
      const { methods, at } = step
      if (methods === null || at === null) return []
      return at
        .flatMap((pieces) => honoRoutePaths(pieces) ?? [])
        .flatMap((path) =>
          methods.map((method) => ({
            kind: "endpoint" as const,
            protocol: "http" as const,
            method,
            path,
            ...within,
          })),
        )
    }
    if (step.kind !== "mount") return []
    const [mounted] = referenceCalls([step.app])
    if (mounted === undefined) return []
    // A prefix the module does not spell still places the sub-app under one.
    return (honoRoutePaths(step.at) ?? [UNSAID_PREFIX]).map((path) => ({
      kind: "mount" as const,
      protocol: "http" as const,
      path,
      name: mounted.target,
      ...within,
    }))
  })
}

function basePathEntries(chain: Chain): string[] {
  const path = writtenPath(chain.basePaths)
  return path === null || path === "/" ? [] : [`${HONO_DERIVED_BY_PREFIX}:base-path:${path}`]
}

/** The pieces joined as Hono joins them, in its own syntax; `null` where one is not written. */
function writtenPath(pieces: readonly WrittenPath[]): string | null {
  const segments: string[] = []
  for (const piece of pieces) {
    if (piece === null) return null
    segments.push(...piece.split("/").filter((segment) => segment.length > 0))
  }
  return `/${segments.join("/")}`
}

function methodEntry(method: string): string {
  return `${HONO_DERIVED_BY_PREFIX}:method:${method === "*" ? "ALL" : method}`
}

function role(name: HonoRole): HonoExtKind {
  return `${HONO_DERIVED_BY_PREFIX}:${name}`
}

/** The definer a call defines a middleware handler with, by the name it is called by. */
function middlewareDefiner(value: SyntaxNode, { imports, module }: Reading): string | null {
  if (value.type !== "call_expression") return null
  const callee = value.childForFieldName("function")
  const definer = callee === null ? null : dottedName(unwrapValue(callee))
  if (definer !== null && imports.middlewareDefiners.has(definer)) return definer
  const method = factoryMethodOf(value, module)
  return method !== null && FACTORY_MIDDLEWARE_DEFINERS.has(method)
    ? (calleeName(value)?.name ?? method)
    : null
}

// `defineMiddleware` is Hono 5's name for what `createMiddleware` still does.
const FACTORY_MIDDLEWARE_DEFINERS: ReadonlySet<string> = new Set([
  "createMiddleware",
  "defineMiddleware",
])

/** Hono's type of a middleware handler, where the declarator's annotation names it. */
function annotatedMiddleware(declarator: SyntaxNode | null, { imports }: Reading): string | null {
  const [type] = writtenChildren(declarator?.childForFieldName("type") ?? null)
  const named = type?.type === "generic_type" ? type.childForFieldName("name") : type
  const text = named === null || named === undefined ? null : named.text.replace(/\s+/g, "")
  return text !== null && imports.middlewareTypes.has(text) ? text : null
}

function declaratorOf(statement: SyntaxNode, name: string): SyntaxNode | null {
  const declaration =
    statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
  if (declaration?.type !== "lexical_declaration" && declaration?.type !== "variable_declaration") {
    return null
  }
  return (
    writtenChildren(declaration).find(
      (declarator) =>
        declarator.type === "variable_declarator" &&
        declarator.childForFieldName("name")?.text === name,
    ) ?? null
  )
}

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
import type {
  Confidence,
  FrameworkClassifyContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { type Chain, dottedName, isFactory, type RouteStep, readChain, type Step } from "./chain"
import { HONO_DERIVED_BY_PREFIX, type HonoExtKind } from "./ext-kinds"
import { type HonoImports, honoImportsOf } from "./imports"
import { frameworkHonoManifest } from "./manifest"
import { type AppBinding, type HonoModule, honoModuleOf } from "./module"
import { honoRoutePaths, type WrittenPath } from "./paths"

type HonoRole = HonoExtKind extends `${typeof HONO_DERIVED_BY_PREFIX}:${infer Role}` ? Role : never

interface Reading {
  readonly imports: HonoImports
  readonly module: HonoModule
  /** Whether the file is written against Hono: it imports it, or its package depends on it. */
  readonly honoFile: boolean
}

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
    honoFile:
      imports.any ||
      recordedFrameworks(ctx.component, ctx.nearestPackage).some((framework) =>
        frameworkHonoManifest.provides.frameworks.includes(framework),
      ),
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

/** A registration a module makes at its top level, the language plugin's call Symbol. */
function classifyStatement(call: SyntaxNode, reading: Reading): SymbolClassification | null {
  const chain = readChain(call, reading.module)
  return chain === null ? null : classifyRegistrations(chain, reading)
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
    const exportedHere = statement.type === "export_statement" && isDefaultExportQname(name)
    return classifyApp(chain, name, exportedHere, reading)
  }
  if (chain.steps.length === 0) return null
  return chain.steps.some(({ kind }) => kind === "base-path")
    ? classifyView(chain, reading)
    : classifyRegistrations(chain, reading)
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
  const served = [
    ...(exportedHere ? ["export-default"] : []),
    ...[...module.apps]
      .filter(([, app]) => app.origin === name)
      .flatMap(([bound]) => module.served.get(bound) ?? []),
  ]
  const entries = [...new Set(served)]
  return classified({
    extKind: role("app"),
    derivedBy: [
      `${role("app")}:${chain.start.kind === "made" ? chain.start.how : ""}`,
      ...basePathEntries(chain),
      ...entries.map((how) => `${HONO_DERIVED_BY_PREFIX}:entry:${how}`),
    ],
    confidence: "high",
    chain,
    on: undefined,
    scope: { kind: "scope", protocol: "http", ...(entries.length > 0 ? { root: true } : {}) },
  })
}

/** A const bound to another app's `basePath`: an app of its own whose routes are the other's. */
function classifyView(chain: Chain, reading: Reading): SymbolClassification | null {
  const origin = originOf(chain, reading)
  if (origin === null) return null
  const basePath = chain.steps.find(({ kind }) => kind === "base-path")
  return classified({
    extKind: role("app"),
    derivedBy: [`${role("app")}:${basePath?.callee.name ?? ""}`, ...basePathEntries(chain)],
    confidence: origin.app.made ? "high" : "medium",
    chain,
    on: origin.name,
  })
}

function classifyRegistrations(chain: Chain, reading: Reading): SymbolClassification | null {
  const origin = originOf(chain, reading)
  const registering = chain.steps.filter(({ kind }) => kind !== "base-path")
  const outermost = registering.at(-1)
  if (origin === null || outermost === undefined || outermost.kind === "base-path") return null
  const routes = registering.filter((step): step is RouteStep => step.kind === "route")
  const kind = routes.length > 0 ? "route" : outermost.kind
  const own = registering.filter((step) => step.kind === kind).toReversed()
  const [only, ...others] = routes
  const [onlyPath, ...otherPaths] = only?.at ?? []
  const path =
    others.length === 0 && onlyPath !== undefined && otherPaths.length === 0
      ? writtenPath(onlyPath)
      : null
  return classified({
    extKind: role(ROLE_OF_STEP[kind]),
    derivedBy: [
      ...new Set(own.map(({ callee }) => `${role(ROLE_OF_STEP[kind])}:${callee.name}`)),
      ...new Set(routes.flatMap(({ methods }) => (methods ?? []).map(methodEntry))),
      ...(path === null ? [] : [`${HONO_DERIVED_BY_PREFIX}:path:${path}`]),
    ],
    confidence: origin.app.made ? "high" : "medium",
    chain,
    on: origin.name,
  })
}

const ROLE_OF_STEP = {
  route: "route",
  use: "middleware",
  mount: "mount",
  "error-handler": "error-handler",
  "not-found-handler": "not-found-handler",
} as const satisfies Record<Exclude<Step["kind"], "base-path">, HonoRole>

const NO_APP: AppBinding = { origin: "", basePaths: [], made: false }

/**
 * The app a chain on a name registers on, read through the views the module binds. A name the
 * module binds to anything else is no app, and one it does not bind is Hono's only in a file
 * written against Hono.
 */
function originOf(
  chain: Chain,
  { module, honoFile }: Reading,
): { readonly name: string; readonly app: AppBinding } | null {
  if (chain.start.kind !== "named") return null
  const { name } = chain.start
  const app = module.apps.get(name)
  if (app !== undefined) return { name: app.origin, app }
  if (module.others.has(name) || !honoFile) return null
  return { name, app: NO_APP }
}

interface Classified {
  readonly extKind: HonoExtKind
  readonly derivedBy: readonly string[]
  readonly confidence: Confidence
  readonly chain: Chain
  /** The app the chain's routes are in, where it is not the Symbol's own. */
  readonly on: string | undefined
  readonly scope?: RouteDeclaration
}

function classified({
  extKind,
  derivedBy,
  confidence,
  chain,
  on,
  scope,
}: Classified): SymbolClassification {
  const middleware = registrationMiddleware(chain.steps)
  const calls = referenceCalls(chain.steps.flatMap(handlersOf))
  const routes = [...(scope === undefined ? [] : [scope]), ...declarationsOf(chain.steps, on)]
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
 * last a route takes. Where the chain registers several routes, each name says which it guards.
 */
function registrationMiddleware(steps: readonly Step[]): string[] {
  const qualified = steps.filter(({ kind }) => kind === "route").length > 1
  return steps.flatMap((step) => {
    if (step.kind === "use") return middlewareNames(step.handlers)
    if (step.kind !== "route") return []
    const names = middlewareNames(step.handlers.slice(0, -1))
    if (!qualified) return names
    if (names.length === 0) return [`${step.callee.leaf}:`]
    return names.map((name) => `${step.callee.leaf}:${name}`)
  })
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
  const written = callee === null ? null : unwrapValue(callee)
  const definer = written === null ? null : dottedName(written)
  if (definer !== null && imports.middlewareDefiners.has(definer)) return definer
  if (written?.type !== "member_expression") return null
  if (written.childForFieldName("property")?.text !== CREATE_MIDDLEWARE) return null
  const object = written.childForFieldName("object")
  return object !== null && isFactory(unwrapValue(object), module)
    ? (calleeName(value)?.name ?? CREATE_MIDDLEWARE)
    : null
}

const CREATE_MIDDLEWARE = "createMiddleware"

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

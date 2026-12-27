import { isQnameSegment, UNKNOWN_HTTP_PREFIX } from "@aburi/core"
import type {
  Confidence,
  ExtKind,
  FrameworkCall,
  FrameworkClassifyContext,
  FrameworkFileContext,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { spelledPath } from "./paths"
import {
  asPythonNode,
  companionFilesOf,
  importsModule,
  isFromPackage,
  type PythonFile,
  pythonFileOf,
} from "./reading"
import {
  type Ahead,
  classViewed,
  type HeldRouter,
  handedRouters,
  joinAhead,
  moduleRoutersOf,
  NOTHING_AHEAD,
  parameterNames,
  type Registered,
  type Registration,
  type RouterBlock,
  type RouterVocabulary,
  readRouters,
  registrationsDecorating,
  wrappersOf,
} from "./registrations"

/** A framework whose routes are registered on apps and routers a module holds under names. */
export interface RouterFramework extends RouterVocabulary {
  /** The id Component autodetect records it under. */
  readonly id: string
  /** Those whose registrations read as this one's, so only an import tells the two apart. */
  readonly readsAlike: readonly string[]
  /** What every `extKind` and `derivedBy` of the plugin starts with, `framework:flask`. */
  readonly prefix: string
  /** What a function itself asks to run ahead of it, as FastAPI's parameters do. */
  aheadOfRoute(definition: Node, file: PythonFile): Ahead
}

type Classify = (
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
) => SymbolClassification | null

const ROOT = "/"

/** Reads a Symbol as `framework` does: an app, a router, a route, or what registers them. */
export function routerClassifier(framework: RouterFramework): Classify {
  const moduleRouters = moduleRoutersOf(framework)
  return (symbol, ctx) => {
    const node = asPythonNode(symbol.fullNode)
    if (node === null) return null
    const isWrittenAgainst = importsModule(ctx.imports, framework.module)
    if (!isWrittenAgainst && !isOnlyRouterOf(ctx, framework)) return null
    const file = pythonFileOf(ctx, node)
    const reading = { framework, file, module: moduleRouters(ctx, node), isWrittenAgainst }
    switch (symbol.kind) {
      case "const":
      case "variable":
        return routerSymbol(symbol.name, reading)
      case "module":
        return moduleSymbol(reading)
      case "function":
      case "method":
      case "constructor":
        return routeSymbol(node, reading) ?? registrarSymbol(node, reading)
      default:
        return null
    }
  }
}

/** The files `framework` reads beside one it may classify Symbols of. */
export function routerCompanions(
  ctx: FrameworkFileContext,
  framework: RouterFramework,
): readonly string[] {
  return importsModule(ctx.imports, framework.module) || isOnlyRouterOf(ctx, framework)
    ? companionFilesOf(ctx)
    : []
}

/** Whether a file that imports no framework is, by its Component, written against this one alone. */
function isOnlyRouterOf(
  { component }: FrameworkFileContext,
  { id, readsAlike }: RouterFramework,
): boolean {
  const frameworks = component?.frameworks ?? []
  return frameworks.includes(id) && !frameworks.some((other) => readsAlike.includes(other))
}

interface Reading {
  readonly framework: RouterFramework
  readonly file: PythonFile
  readonly module: RouterBlock
  /** Whether the file imports the framework. */
  readonly isWrittenAgainst: boolean
}

function routerSymbol(name: string, reading: Reading): SymbolClassification | null {
  const { framework, module } = reading
  const router = module.held.get(name)
  if (router !== undefined) {
    return classified(framework, router.role, [router.role], "high", {
      ahead: headed(router.ahead, `use ${spelledPath(router.prefix ?? ROOT)}`),
      routes: [scopeOf(router)],
    })
  }
  if (!isGivenRouter(name, module)) return null
  const maker = module.given.get(name) ?? ""
  const isApp = APPLICATION.test(name) || APPLICATION.test(maker)
  return classified(
    framework,
    isApp ? "app" : "router",
    [`given-by:${maker}`],
    confidenceOf([], reading),
    {
      routes: [
        { kind: "scope", protocol: "http", ...(isApp ? { root: true } : {}) },
        { kind: "mount", protocol: "http", path: ROOT, name: maker },
      ],
    },
  )
}

// Nothing in the file says what a function gives but the names it goes by: `create_app`, `app`.
const APPLICATION = /(?:^|_)app(?:lication)?$/i

/**
 * Whether a name holds an app a function of the workspace gives, `app = create_app()`: the module
 * registers a path on it. A class is another framework's.
 */
function isGivenRouter(name: string, { given, registered }: RouterBlock): boolean {
  const maker = given.get(name)?.split(".").at(-1)
  if (maker === undefined || /^[A-Z]/.test(maker)) return false
  return registered.some(({ on, registration }) => on === name && registersPath(registration))
}

/** What a module's own statements register, each on the app or router it names. */
function moduleSymbol(reading: Reading): SymbolClassification | null {
  const { framework, module } = reading
  const registered = module.registered.filter(
    (each) => each.decorated === null && isOnRouter(each, reading),
  )
  const routes = [
    ...registered.flatMap((each) => routesOn(each, NOTHING_BOUND)),
    ...module.handed.map(
      ({ name, to }): RouteDeclaration => ({
        kind: "mount",
        protocol: "http",
        path: ROOT,
        name: to,
        ...within(name),
      }),
    ),
  ]
  const ahead = joinAhead(
    registered.map((each) => headedAhead(each, ownPrefix(each, module), reading)),
  )
  if (registered.length === 0 && !module.handed.some(({ isOwn }) => isOwn)) return null
  const evidence = registered.map(({ on, method }) => `${on}.${method}`)
  const confidence = confidenceOf(registered, reading)
  return classified(
    framework,
    "registrar",
    evidence.length === 0 ? module.handed.map(({ name }) => `hands:${name}`) : evidence,
    confidence,
    { ahead, routes },
  )
}

/** A function its decorators register: a route, or what the framework calls for another reason. */
function routeSymbol(definition: Node, reading: Reading): SymbolClassification | null {
  const { framework, file } = reading
  const statement = definition.parent
  if (statement === null) return null
  const registered = registrationsDecorating(statement, file, framework).filter((each) =>
    isOnRouter(each, reading),
  )
  const [first] = registered
  if (first === undefined) return null
  const routed = registered.filter(({ registration }) => registration.kind === "route")
  const { registration } = routed[0] ?? first
  const role = registration.kind === "role" ? registration.role : "route"
  const evidence = registered.map(({ on, method }) => `${on}.${method}`)
  const [route, ...more] = routed
  // One name could not say which of several routes a guard is ahead of.
  const ahead =
    more.length > 0
      ? joinAhead(routed.map((each) => headedAhead(each, ownPrefix(each, reading.module), reading)))
      : route === undefined
        ? NOTHING_AHEAD
        : aheadOfRoute(route, reading)
  return {
    ...classified(framework, role, evidence, confidenceOf(registered, reading), {
      ahead,
      routes: routed.flatMap((each) => routesOn(each, NOTHING_BOUND)),
    }),
    decoratorBoundaries: Object.fromEntries(evidence.map((name) => [name, true])),
  }
}

/** A function that registers on an app it makes or is handed: it stands for that app. */
function registrarSymbol(definition: Node, reading: Reading): SymbolClassification | null {
  const { framework, file, module } = reading
  const body = definition.childForFieldName("body")
  if (body === null || definition.type !== "function_definition") return null
  const handed = handedRouters(definition, file, framework)
  const block = readRouters(body, file, framework, handed.held)
  const own = ownRouter(block)
  const registered = block.registered.filter(
    ({ on, registration }) =>
      block.held.has(on) || module.held.has(on) || registersPath(registration),
  )
  const makes = own?.made === true
  if (registered.length === 0 && block.handed.length === 0 && !makes) return null
  // Nothing but its name says that such a parameter is an app, so a path has to agree.
  const isToldByName = !makes && handed.isConventional
  if (isToldByName && !registered.some(({ registration }) => registersPath(registration))) {
    return null
  }
  const placed = placedWithin(block, own)
  const bound = new Set([...block.bound, ...parameterNames(definition)])
  const routes: RouteDeclaration[] = [
    { kind: "scope", protocol: "http", ...(makes && own.root ? { root: true } : {}) },
  ]
  const ahead: Ahead[] =
    own === null ? [] : [headed(own.ahead, `use ${spelledPath(own.prefix ?? ROOT)}`)]
  for (const each of registered) {
    if (!block.held.has(each.on)) {
      routes.push(...(bound.has(each.on) ? [] : routesOn(each, bound)))
      ahead.push(headedAhead(each, ownPrefix(each, reading.module), reading))
      continue
    }
    for (const prefix of placed.get(each.on) ?? []) {
      routes.push(...routesOf(each, prefix, {}, bound))
      ahead.push(headedAhead(each, prefix, reading))
    }
  }
  for (const { name, to } of block.handed) {
    for (const path of placed.get(name) ?? []) {
      routes.push({ kind: "mount", protocol: "http", path, name: to })
    }
  }
  const evidence = makes
    ? [`makes:${own.name}`]
    : registered.length > 0
      ? registered.map(({ on, method }) => `${on}.${method}`)
      : block.handed.map(({ name }) => `hands:${name}`)
  return classified(
    framework,
    makes ? "factory" : "registrar",
    evidence,
    isToldByName ? "medium" : confidenceOf(registered, reading),
    { ahead: joinAhead(ahead), routes },
  )
}

/** The app or router a function stands for: what it returns, the application it makes, or what it is handed. */
function ownRouter({ held, returned }: RouterBlock): HeldRouter | null {
  const all = [...held.values()]
  return (
    (returned === null ? undefined : held.get(returned)) ??
    all.find(({ made, root }) => made && root) ??
    all.find(({ made }) => !made) ??
    all[0] ??
    null
  )
}

/** Where, under the router a function stands for, each router it holds serves its routes. */
function placedWithin(
  block: RouterBlock,
  own: HeldRouter | null,
): ReadonlyMap<string, readonly string[]> {
  const placed = new Map<string, string[]>()
  if (own === null) return placed
  placed.set(own.name, [own.prefix ?? ROOT])
  // A mount may be written before the one that places the router it is made on, so each pass places
  // what the one before it reached.
  for (let pass = 0; pass < block.held.size; pass++) {
    let grew = false
    for (const { on, registration } of block.registered) {
      if (registration.kind !== "mount" || registration.mounted === null) continue
      const mounted = block.held.get(registration.mounted)
      if (mounted === undefined || mounted.name === own.name) continue
      for (const prefix of placed.get(on) ?? []) {
        const at = joined(prefix, registration.path)
        const under = registration.replacesPrefix ? at : joined(at, mounted.prefix ?? ROOT)
        const known = placed.get(mounted.name) ?? []
        if (known.includes(under)) continue
        placed.set(mounted.name, [...known, under])
        grew = true
      }
    }
    if (!grew) break
  }
  return placed
}

function scopeOf({ root, prefix }: HeldRouter): RouteDeclaration {
  return {
    kind: "scope",
    protocol: "http",
    ...(root ? { root } : {}),
    ...(prefix === null ? {} : { prefix }),
  }
}

/** The routes a registration declares on the name it is made on. */
function routesOn(each: Registered, bound: ReadonlySet<string>): RouteDeclaration[] {
  // A member of another module's, `users.router`, is no name a file binds, so its place goes unsaid.
  return isQnameSegment(each.on)
    ? routesOf(each, "", within(each.on), bound)
    : routesOf(each, UNKNOWN_HTTP_PREFIX, {}, bound)
}

const within = (name: string): { readonly on?: string } =>
  isQnameSegment(name) ? { on: name } : {}

/** The routes one registration declares, under `prefix`. */
function routesOf(
  { registration }: Registered,
  prefix: string,
  scope: { readonly on?: string },
  bound: ReadonlySet<string>,
): RouteDeclaration[] {
  if (registration.kind === "route") {
    const { path } = registration
    if (path === null) return []
    return methodsAnswered(registration).map((method) => {
      const handler = handlerOf(registration, method, bound)
      return {
        kind: "endpoint",
        protocol: "http",
        method,
        path: joined(prefix, path),
        ...scope,
        ...(handler === null ? {} : { handler }),
      }
    })
  }
  if (registration.kind !== "mount") return []
  const name = nameOutside(registration.mounted, bound)
  if (name === null) return []
  const { path, replacesPrefix } = registration
  return [
    {
      kind: "mount",
      protocol: "http",
      path: joined(prefix, path),
      name,
      ...scope,
      ...(replacesPrefix ? { replacesPrefix } : {}),
    },
  ]
}

type RouteRegistration = Extract<Registration, { kind: "route" }>

/** The methods a route answers: those it is registered for, a class view's own, or `GET`. */
function methodsAnswered({ methods, answeredBy }: RouteRegistration): readonly string[] {
  if (methods !== null) return methods
  const { handler } = answeredBy === "decorated" ? { handler: null } : answeredBy
  return handler !== null && classViewed(handler) !== null ? [ANY] : ["GET"]
}

/** What answers one method of a route: of a class view, the method of the class that is named for it. */
function handlerOf(
  { answeredBy }: RouteRegistration,
  method: string,
  bound: ReadonlySet<string>,
): string | null {
  if (answeredBy === "decorated") return null
  const name = nameOutside(answeredBy.handler, bound)
  const viewed = name === null ? null : classViewed(name)
  if (viewed === null) return name
  return method === ANY ? viewed : `${viewed}.${method.toLowerCase()}`
}

const ANY = "*"
const NOTHING_BOUND: ReadonlySet<string> = new Set()

/** What a file outside the block may know a value by: null for a name the block itself binds. */
function nameOutside(name: string | null, bound: ReadonlySet<string>): string | null {
  const [head = ""] = name?.split(".") ?? []
  return bound.has(head) ? null : name
}

function joined(prefix: string, path: string): string {
  return path.startsWith(UNKNOWN_HTTP_PREFIX) ? path : `${prefix}/${path}`
}

/**
 * What runs ahead of a registration, each name behind the method and the path it is ahead of, and a
 * route that nothing is ahead of marked by those alone, as `middleware` says of several routes.
 */
function headedAhead(each: Registered, prefix: string, reading: Reading): Ahead {
  const { registration } = each
  if (registration.kind === "role") return NOTHING_AHEAD
  const path = spelledPath(registration.path === null ? null : joined(prefix, registration.path))
  if (registration.kind !== "route") return headed(registration.ahead, `use ${path}`)
  const ahead = aheadOfRoute(each, reading)
  const headings = methodsAnswered(registration).map(
    (method) => `${method === ANY ? "all" : method.toLowerCase()} ${path}`,
  )
  return {
    names: headings.flatMap((heading) =>
      ahead.names.length === 0 ? [JSON.stringify(heading)] : headed(ahead, heading).names,
    ),
    calls: ahead.calls,
  }
}

/** What the router a registration is made on leads its path with, where the module makes it. */
function ownPrefix({ on }: Registered, { held }: RouterBlock): string {
  return held.get(on)?.prefix ?? ""
}

/** What runs ahead of a route: what registers it says, what its function asks for, what wraps it. */
function aheadOfRoute(
  { registration, decorated }: Registered,
  { framework, file }: Reading,
): Ahead {
  const stated = registration.kind === "role" ? NOTHING_AHEAD : registration.ahead
  if (decorated === null) return stated
  return joinAhead([
    stated,
    framework.aheadOfRoute(decorated, file),
    wrappersOf(decorated, file, framework),
  ])
}

function headed({ names, calls }: Ahead, of: string): Ahead {
  return { names: names.map((name) => `${JSON.stringify(of)} ${name}`), calls }
}

/** Whether a registration is made on what the framework registers on, as far as the file says. */
function isOnRouter({ on, registration }: Registered, { file, module }: Reading): boolean {
  if (module.held.has(on)) return true
  if (!registersPath(registration) || isFromPackage(file.imports, on)) return false
  return !module.given.has(on) || isGivenRouter(on, module)
}

/** Whether a registration says where it serves something, as no other library's call does. */
function registersPath(registration: Registration): boolean {
  return (
    registration.kind === "mount" || (registration.kind === "route" && registration.path !== null)
  )
}

function confidenceOf(
  registered: readonly Registered[],
  { module, isWrittenAgainst }: Reading,
): Confidence {
  return isWrittenAgainst || registered.some(({ on }) => module.held.has(on)) ? "high" : "medium"
}

function classified(
  framework: RouterFramework,
  role: string,
  evidence: readonly string[],
  confidence: Confidence,
  { ahead = NOTHING_AHEAD, routes }: { ahead?: Ahead; routes: readonly RouteDeclaration[] },
): SymbolClassification {
  const extKind = `${framework.prefix}:${role}` as ExtKind
  const calls = calledOnce(ahead.calls)
  return {
    extKind,
    derivedBy: [...new Set(evidence)].map((shown) => `${extKind}:${shown}`).join(";"),
    confidence,
    ...(ahead.names.length === 0 ? {} : { middleware: ahead.names }),
    ...(calls.length === 0 ? {} : { calls }),
    ...(routes.length === 0 ? {} : { routes }),
  }
}

/** Each call once for where it is written, however many routes it runs ahead of. */
function calledOnce(calls: readonly FrameworkCall[]): FrameworkCall[] {
  const written = new Map(calls.map((call) => [`${call.line} ${call.target}`, call]))
  return [...written.values()]
}

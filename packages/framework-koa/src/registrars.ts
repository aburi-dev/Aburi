import {
  calledNode,
  chainCalls,
  importBindsLocal,
  namesBoundIn,
  propertyKeyName,
  type SyntaxNode,
  unwrapValue,
  valuesReturnedBy,
  writtenChildren,
} from "@aburi/core"
import { annotatedType } from "@aburi/javascript-support"
import type { FrameworkClassifyContext } from "@aburi/types"
import { type KoaNames, koaNamesOf } from "./library"
import { pathWithin, UNSAID_PATH } from "./paths"
import {
  type HeldKind,
  type NameScope,
  type Reference,
  type Registration,
  readChain,
  registrationsGiven,
} from "./registrations"
import { BlockScope, koaModuleOf } from "./scopes"
import { isServed, isWrittenAgainstKoa, registersRoute } from "./written-against"

/** A function that registers on an app or a router: one it is handed, or one it makes. */
export interface Registrar {
  /** What says so: the type of the parameter, or what the function does. */
  readonly evidence: string
  /** Whether Koa's packages are imported to say so, rather than a name or a shape. */
  readonly isDeclared: boolean
  /** Whether the function stands for an app or a router, and for which. */
  readonly standsFor: "app" | "router" | null
  readonly registered: readonly PlacedRegistration[]
  /** The names it binds itself, which reach nothing the module declares. */
  readonly locals: ReadonlySet<string>
}

/** A registration at the paths it has within what the function stands for, or within `on`. */
export interface PlacedRegistration {
  readonly registration: Registration
  /** The app or the router of the module it is made on, where it is made on one. */
  readonly on: string | null
}

/** A registration on what a function calls by a name, its own or the module's. */
interface NamedRegistration {
  readonly on: string
  readonly registration: Registration
}

function madeOn(on: string, registrations: readonly Registration[]): NamedRegistration[] {
  return registrations.map((registration) => ({ on, registration }))
}

/** What the function gives back without a name for it. */
const RETURNED = ""

export function registrarOf(fn: SyntaxNode, ctx: FrameworkClassifyContext): Registrar | null {
  const body = fn.childForFieldName("body")
  if (body === null || !isWrittenAgainstKoa(ctx)) return null
  const names = koaNamesOf(ctx)
  const module = koaModuleOf(ctx, fn)
  const locals = namesBoundIn(fn)
  const parameters = parametersOf(fn, names)
  const scope = new BlockScope(body, names, new FunctionNames(parameters, locals, module))
  const made = new Set(scope.holders())
  const returned = returnedBy(fn, scope, made)

  const written: readonly NamedRegistration[] = [
    ...[...made].flatMap((name) => madeOn(name, scope.holderOf(name)?.registrations ?? [])),
    ...scope.chains.flatMap(({ on, chain }) => madeOn(on, chain.registrations)),
    ...[...scope.handedTo].flatMap(([on, to]) => madeOn(on, to.map(mountedAtRoot))),
    ...madeOn(RETURNED, returned.registrations),
  ]
  const registeredOn = (name: string) =>
    written.flatMap(({ on, registration }) => (on === name ? [registration] : []))

  const isReached = (name: string) => {
    if (locals.has(name)) return false
    const isKnown =
      module.heldBy(name) !== null || ctx.imports.some((edge) => importBindsLocal(edge, name))
    return isKnown && isServed(name, registeredOn(name), module, scope)
  }
  const handed = parameters.filter(({ name, holds }) => {
    const own = registeredOn(name)
    if (made.has(name) || own.length === 0 || holds === "other") return false
    return holds !== null || registersRoute(own, scope)
  })
  // Handed an app beside its routers, a function stands for the app they are mounted on.
  const [stoodFor, ...others] = handed.toSorted(
    (a, b) => Number(b.holds === "app") - Number(a.holds === "app"),
  )
  const isOne = stoodFor?.holds === "app" || others.length === 0
  const primary = new Set(
    stoodFor !== undefined
      ? isOne
        ? [stoodFor.name]
        : []
      : [
          ...[...made].filter((name) => scope.heldBy(name) === "app"),
          ...returned.names,
          ...(returned.registrations.length > 0 ? [RETURNED] : []),
        ],
  )
  const placedHere = new Set([...made, ...handed.map(({ name }) => name)])
  const placements = new Placements(scope, placedHere, primary, written, isReached)
  const registered = written.flatMap((each) => placements.placed(each))
  if (registered.length === 0) return null
  const makesApp = [...primary].some((name) => made.has(name) && scope.heldBy(name) === "app")
  const isDeclared =
    stoodFor === undefined
      ? names.isImported && registered.every(({ on }) => on === null || module.heldBy(on) !== null)
      : handed.every(({ evidence }) => evidence !== null)
  const standsForNone = primary.size === 0 && stoodFor === undefined
  return {
    evidence: evidenceOf(stoodFor, primary),
    isDeclared,
    standsFor: standsForNone ? null : makesApp || returned.makesApp ? "app" : "router",
    registered,
    locals,
  }
}

/**
 * What a module's own code registers where no statement of its own does it: in a condition or a loop,
 * or in a function it calls in place or hands to another to call, as `connect().then(() => { … })`.
 */
export function moduleRegistrars(node: SyntaxNode, ctx: FrameworkClassifyContext): Registrar[] {
  if (!isWrittenAgainstKoa(ctx)) return []
  const names = koaNamesOf(ctx)
  const module = koaModuleOf(ctx, node)
  const made = new Set(module.nestedHolders())
  const apps = [...made].filter((name) => module.heldBy(name) === "app")
  const chains = module.chains.filter(({ isNested }) => isNested)
  const written: readonly NamedRegistration[] = [
    ...[...made].flatMap((name) => madeOn(name, module.holderOf(name)?.registrations ?? [])),
    ...chains.flatMap(({ on, chain }) => madeOn(on, chain.registrations)),
    ...[...made].flatMap((name) =>
      madeOn(name, (module.handedTo.get(name) ?? []).map(mountedAtRoot)),
    ),
  ]
  const isReached = (name: string) =>
    isServed(
      name,
      written.flatMap(({ on, registration }) => (on === name ? [registration] : [])),
      module,
    )
  const placements = new Placements(module, made, new Set(apps), written, isReached)
  const registered = written.flatMap((each) => placements.placed(each))
  const own: Registrar = {
    evidence: "registers-in-block",
    isDeclared: names.isImported,
    standsFor: apps.length > 0 ? "app" : null,
    registered,
    locals: new Set(),
  }
  const called = module.otherCalls
    .flatMap(functionsRunBy)
    .flatMap((fn) => registrarOf(fn, ctx) ?? [])
  return [...(registered.length > 0 ? [own] : []), ...called.map(withinModule)]
}

/** The functions a chain of calls calls where they are written, or is handed. */
function functionsRunBy(chain: SyntaxNode): SyntaxNode[] {
  return chainCalls(chain).flatMap((call) => {
    const callee = calledNode(call)
    const given = writtenChildren(call.childForFieldName("arguments"))
    return (callee === null ? given : [callee, ...given])
      .map(unwrapValue)
      .filter(({ type }) => INLINE_FUNCTIONS.has(type))
  })
}

const INLINE_FUNCTIONS: ReadonlySet<string> = new Set(["arrow_function", "function_expression"])

/** Nothing says where a router that only such a function is handed, or gives back, is served. */
function withinModule(registrar: Registrar): Registrar {
  if (registrar.standsFor !== "router") return registrar
  const registered = registrar.registered.map(({ on, registration }) => ({
    on,
    registration: on === null ? placedUnder(registration, UNSAID_PATH) : registration,
  }))
  return { ...registrar, standsFor: null, registered }
}

function evidenceOf(handed: Parameter | undefined, primary: ReadonlySet<string>): string {
  if (handed !== undefined) return handed.evidence ?? "registers-on-parameter"
  if (primary.size === 0) return "registers-on-module"
  return primary.has(RETURNED) ? "gives-routes" : "registers-on-own"
}

function mountedAtRoot(target: Reference): Registration {
  return { kind: "mount", by: target.name, paths: ["/"], target, isCertain: false }
}

interface Returned {
  /** The apps and routers of the function's own it gives back, or gives the routes of. */
  readonly names: readonly string[]
  /** What it registers on one it names nowhere. */
  readonly registrations: readonly Registration[]
  readonly makesApp: boolean
}

function returnedBy(fn: SyntaxNode, scope: BlockScope, made: ReadonlySet<string>): Returned {
  const names: string[] = []
  const registrations: Registration[] = []
  let makesApp = false
  for (const value of valuesReturnedBy(fn)) {
    const chain = readChain(value, scope)
    if (chain?.start.kind === "made") {
      const { holds } = chain.start
      const prefix = chain.prefix === undefined ? chain.start.prefix : chain.prefix
      const under = prefix === undefined ? "/" : pathWithin("/", prefix)
      registrations.push(...chain.registrations.map((each) => placedUnder(each, under)))
      makesApp ||= holds === "app"
      continue
    }
    const named = chain?.start.kind === "named" ? scope.namedFor(chain.start.name) : null
    if (named !== null && made.has(named)) {
      names.push(named)
      continue
    }
    const given = registrationsGiven([value], "return", ["/"], scope)
    if (given.some((each) => each.kind === "mount" && each.isCertain)) registrations.push(...given)
  }
  return { names, registrations, makesApp }
}

function placedUnder(registration: Registration, prefix: string): Registration {
  return { ...registration, paths: registration.paths.map((path) => withinOrNull(prefix, path)) }
}

function withinOrNull(prefix: string, path: string | null): string | null {
  return path === null ? null : pathWithin(prefix, path)
}

interface Placement {
  readonly on: string | null
  readonly path: string
}

/** Where a function puts each router it makes or is handed, by what it mounts it on. */
class Placements {
  readonly #known = new Map<string, readonly Placement[]>()

  constructor(
    private readonly scope: BlockScope,
    /** The apps and the routers that only what the function does with them says the place of. */
    private readonly held: ReadonlySet<string>,
    private readonly primary: ReadonlySet<string>,
    private readonly written: readonly NamedRegistration[],
    private readonly isReached: (name: string) => boolean,
  ) {}

  /** A registration wherever what it is made on is; nothing for a mount of a router placed here. */
  placed({ on: name, registration }: NamedRegistration): PlacedRegistration[] {
    if (registration.kind === "mount" && this.isPlacedHere(registration.target)) return []
    return this.of(name).map(({ on, path }) => ({
      on,
      registration: placedUnder(registration, path),
    }))
  }

  private isPlacedHere({ name, module }: Reference): boolean {
    return module === undefined && this.held.has(name)
  }

  private of(name: string): readonly Placement[] {
    const known = this.#known.get(name)
    if (known !== undefined) return known
    // Two routers mounted on each other are placed by whatever else mounts either.
    this.#known.set(name, [])
    const found = this.found(name).map(({ on, path }) => {
      const prefix = this.held.has(name) ? this.scope.prefixOf(name) : undefined
      return { on, path: prefix === undefined ? path : pathWithin(path, prefix) }
    })
    this.#known.set(name, found)
    return found
  }

  private found(name: string): readonly Placement[] {
    if (this.primary.has(name)) return [{ on: null, path: "/" }]
    if (!this.held.has(name)) return this.isReached(name) ? [{ on: name, path: "/" }] : []
    const mounts = this.written.flatMap(({ on, registration }) =>
      registration.kind === "mount" &&
      registration.target.module === undefined &&
      registration.target.name === name
        ? registration.paths.map((path) => ({ on, path }))
        : [],
    )
    const placed = mounts.flatMap(({ on, path }) =>
      this.of(on).map((under) => ({ on: under.on, path: pathWithin(under.path, path) })),
    )
    return placed.length > 0 ? placed : [{ on: null, path: UNSAID_PATH }]
  }
}

interface Parameter {
  readonly name: string
  /** What it is, by its type or by the name Koa's documentation gives it; null where neither says. */
  readonly holds: "app" | "router" | "other" | null
  /** The type of Koa's an import binds; null where nothing imported says what it is. */
  readonly evidence: string | null
}

const CONVENTIONAL_NAMES: ReadonlyMap<string, "app" | "router"> = new Map([
  ["app", "app"],
  ["koa", "app"],
  ["router", "router"],
])
const CONVENTIONAL_TYPES: ReadonlyMap<string, "app" | "router"> = new Map([
  ["Koa", "app"],
  ["Router", "router"],
  ["KoaRouter", "router"],
])
const UNSAID_TYPES: ReadonlySet<string> = new Set(["any", "unknown"])

function parametersOf(fn: SyntaxNode, names: KoaNames): Parameter[] {
  const bare = fn.childForFieldName("parameter")
  const parameters = bare === null ? writtenChildren(fn.childForFieldName("parameters")) : [bare]
  return parameters.flatMap((parameter): Parameter[] => {
    const pattern = parameter.childForFieldName("pattern") ?? parameter
    if (pattern.type === "identifier") {
      return [parameterNamed(pattern.text, pattern.text, annotatedType(parameter), names)]
    }
    if (pattern.type !== "object_pattern") return []
    const types = memberTypesOf(parameter)
    return writtenChildren(pattern).flatMap((entry) => {
      const [name, key] = namesTakenBy(entry)
      if (name === null || key === null) return []
      return [parameterNamed(name, key, types.get(key) ?? null, names)]
    })
  })
}

/** What a parameter is, by its type, or by what it `isCalled` where it has none. */
function parameterNamed(
  name: string,
  isCalled: string,
  type: string | null,
  names: KoaNames,
): Parameter {
  if (type === null || UNSAID_TYPES.has(type)) {
    return { name, holds: CONVENTIONAL_NAMES.get(isCalled) ?? null, evidence: null }
  }
  const role = names.roleNamed(type)
  if (role === "app" || role === "router") return { name, holds: role, evidence: type }
  return { name, holds: CONVENTIONAL_TYPES.get(type) ?? "other", evidence: null }
}

/** The name an entry of an object's pattern binds, and the key it takes it by: `{ router: r }`. */
function namesTakenBy(entry: SyntaxNode): readonly [string | null, string | null] {
  if (entry.type === "pair_pattern") {
    const key = entry.childForFieldName("key")
    return [takenName(entry.childForFieldName("value")), key === null ? null : propertyKeyName(key)]
  }
  const name = takenName(entry)
  return [name, name]
}

/** The name a pattern binds, its default aside; null for one that takes a value apart. */
function takenName(pattern: SyntaxNode | null): string | null {
  const name = pattern?.childForFieldName("left") ?? pattern
  return name !== null && TAKEN_NAMES.has(name.type) ? name.text : null
}

const TAKEN_NAMES: ReadonlySet<string> = new Set([
  "identifier",
  "shorthand_property_identifier_pattern",
])

/** The types an object type written in place gives its members: `{ router: Router }`. */
function memberTypesOf(parameter: SyntaxNode): ReadonlyMap<string, string> {
  const [type] = writtenChildren(parameter.childForFieldName("type"))
  const members = type?.type === "object_type" ? writtenChildren(type) : []
  return new Map(
    members.flatMap((member) => {
      const key = member.childForFieldName("name")
      const name = key === null ? null : propertyKeyName(key)
      const written = annotatedType(member)
      return name === null || written === null ? [] : [[name, written] as const]
    }),
  )
}

/** What the names a function's body reads hold, those its own statements bind aside. */
class FunctionNames implements NameScope {
  readonly names: KoaNames

  constructor(
    private readonly parameters: readonly Parameter[],
    private readonly locals: ReadonlySet<string>,
    private readonly module: BlockScope,
  ) {
    this.names = module.names
  }

  heldBy(name: string): HeldKind | null {
    const parameter = this.parameters.find((each) => each.name === name)
    if (parameter !== undefined) return parameter.holds
    return this.locals.has(name) ? null : this.module.heldBy(name)
  }

  namedFor(name: string): string {
    return this.locals.has(name) ? name : this.module.namedFor(name)
  }

  textOf(name: string): string | null {
    return this.locals.has(name) ? null : this.module.textOf(name)
  }

  valueOf(name: string): SyntaxNode | null | undefined {
    return this.locals.has(name) ? null : this.module.valueOf(name)
  }
}

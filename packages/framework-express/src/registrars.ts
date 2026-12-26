import {
  calleeName,
  declaredFunction,
  importBindsLocal,
  isStringValue,
  referenceCalls,
  type SyntaxNode,
  unwrapValue,
  walkReceiverChain,
  writtenChildren,
} from "@aburi/core"
import type { FrameworkClassifyContext, ImportEdge } from "@aburi/types"
import { isFunctionLike } from "./ast-helpers"
import { callsRunBy, namesBoundIn } from "./function-scope"
import { hasExpressImport } from "./imports"
import { type InstanceType, instanceTypeOf, saysNothing, saysPath } from "./instance-types"
import { functionArity } from "./middleware"
import { type Registration, registersRoute, registrationsOf } from "./registration-middleware"
import { bindingsOf, moduleBindings } from "./router"
import { type LeadNamed, leadsBoundIn } from "./use-lead"

/** A function that registers on an app or a router: one it is handed, or one it makes itself. */
export interface Registrar {
  /** What says so: Express's name for the parameter's type, or what the function does. */
  readonly evidence: string
  /** Whether Express itself is imported to say so, rather than a name or a shape. */
  readonly declared: boolean
  /** What each of its own statements registers, in the order written. */
  readonly statements: readonly (readonly Registration[])[]
  /** What it does with the app it is handed; null where it is handed none. */
  readonly handed: HandedApp | null
  /** The names it binds itself, which reach nothing the module declares. */
  readonly locals: ReadonlySet<string>
}

export interface HandedApp {
  readonly parameter: string
  /** What it registers on it. */
  readonly registrations: readonly Registration[]
  /** The functions the module declares or imports that it hands it on to, as it names them. */
  readonly to: readonly string[]
}

const SHAPE_EVIDENCE = "registers-on-parameter"
const NAME_EVIDENCE = "conventional-name"
const OWN_EVIDENCE = "registers-on-own"
// What Express's documentation calls an app and a router throughout.
const CONVENTIONAL_NAMES: ReadonlySet<string> = new Set(["app", "router"])

export function registrarOf(
  declaration: SyntaxNode,
  name: string,
  ctx: FrameworkClassifyContext,
): Registrar | null {
  const fn = declaredFunction(declaration, name)
  const body = fn?.childForFieldName("body") ?? null
  if (fn === null || body === null) return null
  const own = bindingsOf(body, ctx.imports)
  const parameters = parametersOf(fn, ctx.imports)
  const parameter = handedParameter(parameters)
  const calls = callsOn(body, new Set([parameter?.name, ...own.routers, ...own.apps]))
  const handedTo = parameter === null ? [] : (own.handedOn.get(parameter.name) ?? [])
  if (calls.length === 0 && handedTo.length === 0) return null

  const locals = namesBoundIn(fn)
  const module = moduleBindings(ctx, fn)
  const reachesModule = (target: string): boolean => {
    const head = headOf(target)
    if (locals.has(head)) return false
    return module.declared.has(head) || ctx.imports.some((edge) => importBindsLocal(edge, head))
  }
  const paths = new Set(parameters.filter(({ path }) => path).map((each) => each.name))
  const ownLead = leadsBoundIn(own)
  const moduleLead = leadsBoundIn(module)
  const leadNamed: LeadNamed = (each) => {
    if (own.declared.has(each)) return ownLead(each)
    if (paths.has(each)) return { kind: "path", paths: [null] }
    return locals.has(each) ? { kind: "either" } : moduleLead(each)
  }
  const statements = calls.flatMap(({ call, on }) => {
    const registrations = registrationsOf(call, leadNamed)
    return registrations.length === 0 ? [] : [{ on, registrations }]
  })
  const importsExpress = hasExpressImport(ctx)
  if (parameter !== null) {
    const handed: HandedApp = {
      parameter: parameter.name,
      registrations: statements
        .filter(({ on }) => on === parameter.name)
        .flatMap(({ registrations }) => registrations),
      to: handedTo.filter(reachesModule),
    }
    const said = saysHandedApp(parameter, handed, importsExpress, reachesModule)
    if (said !== null) {
      return { ...said, statements: statements.map((each) => each.registrations), handed, locals }
    }
  }
  const onOwn = statements
    .filter(({ on }) => on !== parameter?.name)
    .map(({ registrations }) => registrations)
  return onOwn.length === 0
    ? null
    : {
        evidence: OWN_EVIDENCE,
        declared: importsExpress,
        statements: onOwn,
        handed: null,
        locals,
      }
}

/** The calls a function's own statements make on each of `names`, however long the chain. */
function callsOn(
  body: SyntaxNode,
  names: ReadonlySet<string | undefined>,
): { readonly call: SyntaxNode; readonly on: string }[] {
  return callsRunBy(body).flatMap((call) => {
    const { root } = walkReceiverChain(call)
    return root.type === "identifier" && names.has(root.text) ? [{ call, on: root.text }] : []
  })
}

/** The parameter Express's types say is an app, or the first where it is written with no type. */
function handedParameter(parameters: readonly Parameter[]): Parameter | null {
  const [first] = parameters
  const typed = parameters.find(({ instance }) => instance !== null)
  return typed ?? (first?.untyped === true ? first : null)
}

function saysHandedApp(
  { instance }: Parameter,
  handed: HandedApp,
  importsExpress: boolean,
  reachesModule: (target: string) => boolean,
): Pick<Registrar, "evidence" | "declared"> | null {
  const { parameter, registrations, to } = handed
  if (registrations.length + to.length === 0) return null
  if (instance !== null) return { evidence: instance.name, declared: instance.imported }
  const conventional = CONVENTIONAL_NAMES.has(parameter)
  // Nothing it registers says whose app it is, so only what it calls it does.
  if (registrations.length === 0) {
    return conventional ? { evidence: NAME_EVIDENCE, declared: false } : null
  }
  if (!importsExpress && !conventional) return null
  // A Vue app takes plugins by `use` too.
  const asExpressDoes = registrations.some((registration) =>
    registersRoute(registration)
      ? servesRoute(registration, (target) => conventional || reachesModule(target))
      : importsExpress,
  )
  return asExpressDoes ? { evidence: SHAPE_EVIDENCE, declared: false } : null
}

/**
 * Whether a call written as a route serves one: a cache is read by `get` too, and a client requests
 * a path with one, handing it options or a callback. A route's path starts with `/`, and what
 * answers it is a function of a request and a response, or a value `answers` takes for one by what
 * names or makes it, empty where nothing does.
 */
function servesRoute(
  { at, handlers }: Registration,
  answers: (target: string) => boolean,
): boolean {
  const answering = handlers.at(-1)
  if (answering === undefined || !at.some((path) => path?.startsWith("/"))) return false
  const value = unwrapValue(answering)
  if (isFunctionLike(value)) return functionArity(value) >= REQUEST_AND_RESPONSE
  const target =
    value.type === "call_expression" ? calleeName(value)?.name : referenceCalls([value])[0]?.target
  return answers(target ?? "")
}

const REQUEST_AND_RESPONSE = 2

interface Parameter {
  readonly name: string
  readonly instance: InstanceType | null
  readonly untyped: boolean
  /** Whether its type or its default says it is a path. */
  readonly path: boolean
}

function parametersOf(fn: SyntaxNode, imports: readonly ImportEdge[]): Parameter[] {
  const bare = fn.childForFieldName("parameter")
  if (bare !== null) return [{ name: bare.text, instance: null, untyped: true, path: false }]
  return writtenChildren(fn.childForFieldName("parameters")).flatMap((parameter) => {
    const pattern = parameter.childForFieldName("pattern") ?? parameter
    if (pattern.type !== "identifier") return []
    const [type] = writtenChildren(parameter.childForFieldName("type"))
    const fallback = parameter.childForFieldName("value")
    return [
      {
        name: pattern.text,
        instance: type === undefined ? null : instanceTypeOf(type, imports),
        untyped: type === undefined || saysNothing(type),
        path:
          type === undefined
            ? fallback !== null && isStringValue(unwrapValue(fallback))
            : saysPath(type),
      },
    ]
  })
}

/** The name a dotted reference starts from. */
export function headOf(target: string): string {
  return target.split(".", 1)[0] ?? target
}

import { declaredFunction, type SyntaxNode, walkReceiverChain, writtenChildren } from "@aburi/core"
import type { FrameworkClassifyContext, ImportEdge } from "@aburi/types"
import { callsRunBy, namesBoundIn } from "./function-scope"
import { hasExpressImport } from "./imports"
import { type InstanceType, instanceTypeOf, saysNothing } from "./instance-types"
import {
  type LeadNamed,
  leadsBoundIn,
  type Registration,
  registersRoute,
  registrationsOf,
} from "./registration-middleware"
import { bindingsOf, moduleBindings } from "./router"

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
  /** The functions it hands it on to, as it names them. */
  readonly to: readonly string[]
}

const SHAPE_EVIDENCE = "registers-on-parameter"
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
  const parameter = handedParameter(parametersOf(fn, ctx.imports))
  const calls = callsOn(body, new Set([parameter?.name, ...own.routers, ...own.apps]))
  const handedTo = parameter === null ? [] : (own.handedOn.get(parameter.name) ?? [])
  if (calls.length === 0 && handedTo.length === 0) return null

  const locals = namesBoundIn(fn)
  const ownLead = leadsBoundIn(own)
  const moduleLead = leadsBoundIn(moduleBindings(ctx, fn))
  const leadNamed: LeadNamed = (each) => (locals.has(each) ? ownLead(each) : moduleLead(each))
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
      to: handedTo.filter((to) => !locals.has(headOf(to))),
    }
    const said = saysHandedApp(parameter, handed, importsExpress)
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
): Pick<Registrar, "evidence" | "declared"> | null {
  if (instance === null) {
    return registersAsExpressDoes(handed, importsExpress)
      ? { evidence: SHAPE_EVIDENCE, declared: false }
      : null
  }
  return handed.registrations.length + handed.to.length === 0
    ? null
    : { evidence: instance.name, declared: instance.imported }
}

/**
 * Whether registrations on a parameter no type describes are Express's. A cache is read by `get`
 * and a Vue app takes plugins by `use`, so a route's path has to be one, and a `use` counts only in a
 * file that imports Express.
 */
function registersAsExpressDoes(
  { parameter, registrations }: HandedApp,
  importsExpress: boolean,
): boolean {
  if (!importsExpress && !CONVENTIONAL_NAMES.has(parameter)) return false
  return registrations.some((registration) =>
    registersRoute(registration)
      ? registration.at.some((path) => path?.startsWith("/"))
      : importsExpress,
  )
}

interface Parameter {
  readonly name: string
  readonly instance: InstanceType | null
  readonly untyped: boolean
}

function parametersOf(fn: SyntaxNode, imports: readonly ImportEdge[]): Parameter[] {
  const bare = fn.childForFieldName("parameter")
  if (bare !== null) return [{ name: bare.text, instance: null, untyped: true }]
  return writtenChildren(fn.childForFieldName("parameters")).flatMap((parameter) => {
    const pattern = parameter.childForFieldName("pattern") ?? parameter
    if (pattern.type !== "identifier") return []
    const [type] = writtenChildren(parameter.childForFieldName("type"))
    return [
      {
        name: pattern.text,
        instance: type === undefined ? null : instanceTypeOf(type, imports),
        untyped: type === undefined || saysNothing(type),
      },
    ]
  })
}

/** The name a dotted reference starts from. */
export function headOf(target: string): string {
  return target.split(".", 1)[0] ?? target
}

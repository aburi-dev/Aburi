import type { ClassifiedFile } from "@aburi/core"
import { oncePerModule } from "@aburi/core"
import { line, throughParentheses, Unread, writtenChildren } from "@aburi/tree-sitter-support"
import type { FrameworkCall } from "@aburi/types"
import type { Node } from "web-tree-sitter"
import { decoratorNodesOf, definitionOf, dottedName } from "./ast"
import { canonicalText } from "./canonical-text"
import { lineageOf } from "./lineage"
import {
  argumentOf,
  argumentsOf,
  assignmentOf,
  type CallArguments,
  classNamed,
  entriesOf,
  functionNamed,
  heldBy,
  importedName,
  isImported,
  isOfWorkspace,
  isOwnPackage,
  NO_ARGUMENTS,
  type PythonFile,
  pythonFileOf,
  referredName,
  wholeText,
} from "./reading"
import { branchesOf, type RunStatement, statementsRunBy } from "./statements"
import { stringValueOf } from "./strings"

/** What a framework runs ahead of a handler: each by name, and those a call of the name reaches. */
export interface Ahead {
  readonly names: readonly string[]
  readonly calls: readonly FrameworkCall[]
}

export const NOTHING_AHEAD: Ahead = { names: [], calls: [] }

/** What a route is registered with, past what wraps it there. */
export interface Answering {
  /** By name, a class view by the call that makes one; null for a value no name spells. */
  readonly handler: string | null
  readonly wrappers: Ahead
}

/** What one call on an app or a router registers there. */
export type Registration =
  | {
      readonly kind: "route"
      /** Upper-cased, or `*` for any; null where the registration leaves them to what answers. */
      readonly methods: readonly string[] | null
      /** Each in the core's grammar; null where the source does not say it, or no path of it can. */
      readonly path: string | null
      /** What answers it: `decorated`, for a call that registers what it is applied to. */
      readonly answeredBy: "decorated" | Answering
      /** What the registration itself says runs ahead of the handler. */
      readonly ahead: Ahead
      /** Whether it answers a WebSocket, which no request of a method and a path reaches. */
      readonly isSocket?: true
    }
  | {
      readonly kind: "mount"
      readonly path: string
      readonly replacesPrefix: boolean
      /** The name of what is served under the path; null for a value no name spells. */
      readonly mounted: string | null
      readonly ahead: Ahead
    }
  /** What runs ahead of every route of the app or the router, or of those under `path`. */
  | { readonly kind: "ahead"; readonly path: string; readonly ahead: Ahead }
  /** A function the framework calls for another reason than a route, such as an error handler. */
  | { readonly kind: "role"; readonly role: string }

/** What an app or a router is made of. */
export interface RouterMaker {
  /** What the framework calls one, which ends its `extKind`. */
  readonly role: string
  /** Whether it is served from the root, as an application is. */
  readonly root: boolean
}

/** How one framework writes what the reading of `readRouters` asks of it. */
export interface RouterVocabulary {
  /** The module whose import says that a file is written against the framework. */
  readonly module: string
  /** By the name the framework exports each class or function under, module included. */
  readonly makers: ReadonlyMap<string, RouterMaker>
  /** The path an app or a router says its own routes are under: null where it says none. */
  prefixOf(made: CallArguments, file: PythonFile): string | null
  /** What an app or a router says runs ahead of its own routes. */
  aheadOf(made: CallArguments, file: PythonFile): Ahead
  /**
   * What `receiver.method(…)` registers on the receiver, as a statement of its own or, applied to a
   * function, above it; null for no registration.
   */
  registrationOf(method: string, args: CallArguments, file: PythonFile): Registration | null
}

/** An app or a router a block holds under a name. */
export interface HeldRouter extends RouterMaker {
  readonly name: string
  readonly prefix: string | null
  readonly ahead: Ahead
  /** Whether the block makes it, rather than being handed it. */
  readonly made: boolean
}

export interface Registered {
  /** The name the registration is made on, `app` or `self.app`. */
  readonly on: string
  readonly method: string
  readonly registration: Registration
  /** The function it decorates; null for a registration by a call. */
  readonly decorated: Node | null
}

export interface Handed {
  readonly name: string
  readonly to: string
  /** Whether the file's own spelling says that what is called is the workspace's. */
  readonly isOwn: boolean
}

/** What a module or a function does with apps and routers in the statements it runs itself. */
export interface RouterBlock {
  readonly held: ReadonlyMap<string, HeldRouter>
  /** By a name a call gives, what is called: `app` by `create_app`. */
  readonly given: ReadonlyMap<string, string>
  readonly registered: readonly Registered[]
  /** What each call hands an app or a router to, which may register on it too. */
  readonly handed: readonly Handed[]
  /** Every name the block binds but by an import. */
  readonly bound: ReadonlySet<string>
  /** The name the block returns, for a function. */
  readonly returned: string | null
}

/** What a block holds ahead of its first statement: the parameters of a function. */
export type HeldAtFirst = ReadonlyMap<string, HeldRouter>

export function readRouters(
  block: Node,
  file: PythonFile,
  vocabulary: RouterVocabulary,
  parameters: HeldAtFirst = new Map(),
): RouterBlock {
  const held = new Map(parameters)
  const bound = new Set(parameters.keys())
  const given = new Map<string, string>()
  const registered: Registered[] = []
  const passed: { readonly args: CallArguments; readonly to: string }[] = []
  let returned: string | null = null
  for (const run of statementsRunBy(block, file)) {
    const { statement, each } = run
    for (const name of each.keys()) bound.add(name)
    const definition = definitionOf(statement)
    const defined = DEFINITIONS.has(definition.type) ? definition.childForFieldName("name") : null
    if (defined !== null) bound.add(defined.text)
    const assignment = assignmentOf(statement)
    if (assignment !== null) {
      const { target, value } = assignment
      bound.add(target)
      const calls = branchesOf(value).filter(({ type }) => type === "call")
      const made = calls
        .map((call) => madeRouter(target, call, file, vocabulary))
        .find((router) => router !== null)
      const [called] = calls.map(referredName)
      if (made !== undefined) held.set(target, made)
      else if (called !== undefined && called !== null) given.set(target, called)
    } else if (statement.type === "return_statement") {
      const [value] = writtenChildren(statement)
      returned = value === undefined ? null : dottedName(throughParentheses(value))
    }
    registered.push(...registrationsIn(run, file, vocabulary))
    const call = callOf(statement)
    const to = call === null ? null : referredName(call)
    if (call !== null && to !== null) passed.push({ args: argumentsOf(call), to })
  }
  const handed = passed.flatMap(({ args, to }) =>
    [...args.positional, ...args.keywords.values()].flatMap((argument) => {
      const name = dottedName(argument)
      if (name === null || !held.has(name)) return []
      const isOwn = isOwnFunction(to, file)
      return isOwn || importedName(file.imports, to) !== null ? [{ name, to, isOwn }] : []
    }),
  )
  return { held, given, registered, handed, bound, returned }
}

const DEFINITIONS: ReadonlySet<string> = new Set(["function_definition", "class_definition"])

/** `readRouters` of a module, read once for all of its Symbols. */
export function moduleRoutersOf(
  vocabulary: RouterVocabulary,
): (ctx: ClassifiedFile, node: Node) => RouterBlock {
  return oncePerModule((ctx, program) => {
    const file = pythonFileOf(ctx, program as unknown as Node)
    return readRouters(file.module, file, vocabulary)
  }) as (ctx: ClassifiedFile, node: Node) => RouterBlock
}

/** What a route is registered with: a view by its name, or by the name of the class it is one of. */
export function answeringBy(written: Node | null, file: PythonFile): Answering {
  if (written === null) return { handler: null, wrappers: NOTHING_AHEAD }
  const { view, wrappers } = unwrapped(written, file)
  return { handler: referredName(view), wrappers: aheadBy(wrappers, file) }
}

/** A view, and what wraps it, outermost first: `login_required(views.home)`. */
export interface Wrapped {
  readonly view: Node
  readonly wrappers: readonly Node[]
}

const NAMES_FOLLOWED = 4

export function unwrapped(
  written: Node,
  file: PythonFile,
  follow: number = NAMES_FOLLOWED,
): Wrapped {
  const wrappers: Node[] = []
  let view = throughParentheses(written)
  while (view.type === "call") {
    const wrapper = view.childForFieldName("function")
    const [wrapped] = argumentsOf(view).positional
    if (wrapper === null || wrapped === undefined || !isView(wrapped, file)) break
    wrappers.push(wrapper)
    view = wrapped
  }
  const held = view.type === "identifier" ? file.assigned.get(view.text) : undefined
  if (held?.type !== "call" || follow === 0) return { view, wrappers }
  const inner = unwrapped(held, file, follow - 1)
  // A name for what a function made answers under its own name.
  return inner.wrappers.length > 0 || isClassView(inner.view)
    ? { view: inner.view, wrappers: [...wrappers, ...inner.wrappers] }
    : { view, wrappers }
}

/** Whether what a call is handed is a view it wraps, and no value it makes a view of. */
function isView(written: Node, file: PythonFile): boolean {
  let node = throughParentheses(written)
  while (node.type === "call" && !isClassView(node)) {
    const [handed] = argumentsOf(node).positional
    if (handed === undefined) return false
    node = handed
  }
  if (node.type === "call" || node.type === "lambda") return true
  const name = dottedName(node)
  if (name === null || NAMES_A_CLASS.test(name)) return false
  const held = heldBy(name, file)?.value
  return (
    held === undefined || (held.type === "call" && (isClassView(held) || wrapsView(held, file)))
  )
}

function wrapsView(call: Node, file: PythonFile): boolean {
  const [handed] = argumentsOf(call).positional
  const name = handed === undefined ? null : dottedName(handed)
  return name !== null && functionNamed(name, file) !== null
}

function isClassView(node: Node): boolean {
  return node.type === "call" && classViewed(referredName(node) ?? "") !== null
}

const NAMES_A_CLASS = /(?:^|\.)[A-Z]\w*$/

/** The class `UserAPI.as_view` gives a view of; null for any other name. */
export function classViewed(name: string): string | null {
  return name.endsWith(AS_VIEW) ? name.slice(0, -AS_VIEW.length) : null
}

const AS_VIEW = ".as_view"

// A program's modules import each other as they import a package's, so a function imported by its own
// name may be either's; `uvicorn.run(app)` and `CORS(app)` are not such functions.
const FUNCTION_NAME = /^[a-z_]\w*$/

function isOwnFunction(name: string, { path, imports, functions }: PythonFile): boolean {
  const imported = importedName(imports, name)
  if (imported === null) return functions.get(name) !== undefined
  return isOwnPackage(imported, path) || FUNCTION_NAME.test(name)
}

function madeRouter(
  name: string,
  call: Node,
  file: PythonFile,
  vocabulary: RouterVocabulary,
): HeldRouter | null {
  const called = referredName(call)
  const maker = called === null ? undefined : makerNamed(called, file, vocabulary)
  if (maker === undefined) return null
  const args = argumentsOf(call)
  return {
    ...maker,
    name,
    prefix: vocabulary.prefixOf(args, file),
    ahead: vocabulary.aheadOf(args, file),
    made: true,
  }
}

function makerNamed(
  written: string,
  file: PythonFile,
  vocabulary: RouterVocabulary,
): RouterMaker | undefined {
  return vocabulary.makers.get(importedName(file.imports, written) ?? written)
}

const CONVENTIONAL_NAMES: ReadonlySet<string> = new Set([
  "app",
  "application",
  "api",
  "blueprint",
  "bp",
  "router",
])

/**
 * The apps and routers a function is handed: each parameter its annotation says is one, and one
 * with no annotation under a name such as `app`, `isConventional` saying so for the caller to weigh.
 */
export function handedRouters(
  definition: Node,
  file: PythonFile,
  vocabulary: RouterVocabulary,
): {
  readonly held: HeldAtFirst
  readonly isConventional: boolean
  /** The parameters whose annotation says that they are something else of a package's. */
  readonly others: ReadonlySet<string>
} {
  const typed = new Map<string, HeldRouter>()
  const named = new Map<string, HeldRouter>()
  const others = new Set<string>()
  for (const parameter of parametersOf(definition)) {
    const name = parameterName(parameter)
    if (name === null) continue
    const annotation = annotationOf(parameter)
    const router = { name, prefix: null, ahead: NOTHING_AHEAD, made: false }
    if (annotation === null) {
      if (CONVENTIONAL_NAMES.has(name)) named.set(name, { role: "router", root: false, ...router })
      continue
    }
    const written = stringValueOf(annotation) ?? dottedName(annotation)
    const maker = written === null ? undefined : makerNamed(written, file, vocabulary)
    if (maker !== undefined) typed.set(name, { ...maker, ...router })
    else if (written !== null && isImported(file, written) && !isOfWorkspace(file, written)) {
      others.add(name)
    }
  }
  return typed.size > 0
    ? { held: typed, isConventional: false, others }
    : { held: named, isConventional: true, others }
}

export function parametersOf(definition: Node): Node[] {
  const parameters = definition.childForFieldName("parameters")
  return parameters === null ? [] : writtenChildren(parameters)
}

/** Every name a function's parameters bind but a splat's. */
export function parameterNames(definition: Node): string[] {
  return parametersOf(definition).flatMap((parameter) => parameterName(parameter) ?? [])
}

/** The name a parameter binds, past its type and its default; null for `*`, `/` and a splat. */
function parameterName(parameter: Node): string | null {
  if (parameter.type === "identifier") return parameter.text
  const [first] = writtenChildren(parameter)
  const name = parameter.childForFieldName("name") ?? first
  return PARAMETERS.has(parameter.type) && name?.type === "identifier" ? name.text : null
}

const PARAMETERS: ReadonlySet<string> = new Set([
  "typed_parameter",
  "default_parameter",
  "typed_default_parameter",
])

/** The type a parameter is annotated with, or null. */
export function annotationOf(parameter: Node): Node | null {
  const type = parameter.childForFieldName("type")
  const [written] = type === null ? [] : writtenChildren(type)
  return written ?? null
}

function registrationsIn(
  { statement, each }: RunStatement,
  file: PythonFile,
  vocabulary: RouterVocabulary,
): Registered[] {
  if (statement.type === "decorated_definition") {
    return registrationsDecorating(statement, file, vocabulary)
  }
  const call = callOf(statement)
  if (call === null) return []
  const callee = call.childForFieldName("function")
  // `app.get("/")(home)` applies the decorator by hand.
  const applied = callee?.type === "call" ? registrationBy(callee, file, vocabulary) : null
  if (applied !== null) {
    const [handler] = argumentsOf(call).positional
    const { registration } = applied
    if (registration.kind !== "route" || handler === undefined) return []
    return [
      { ...applied, registration: { ...registration, answeredBy: answeringBy(handler, file) } },
    ]
  }
  const made = registrationBy(call, file, vocabulary)
  if (made === null) return []
  const { registration } = made
  // `client.get("/users")` hands back a decorator that is applied to nothing, if it is an app's.
  if (registration.kind === "route" && registration.answeredBy === "decorated") return []
  if (registration.kind !== "mount" || registration.mounted === null) return [made]
  return inTurn(registration.mounted, each).map((mounted) => ({
    ...made,
    registration: { ...registration, mounted },
  }))
}

/** What a name written in a loop stands for in turn, `users.router` for the `module.router` of one. */
function inTurn(written: string, each: RunStatement["each"]): readonly (string | null)[] {
  const [head = "", ...members] = written.split(".")
  const listed = each.get(head)
  if (listed === undefined) return [written]
  return listed.map((value) => {
    const name = referredName(value)
    return name === null ? null : [name, ...members].join(".")
  })
}

/** What the decorators above a definition register it as, outermost first. */
export function registrationsDecorating(
  statement: Node,
  file: PythonFile,
  vocabulary: RouterVocabulary,
): Registered[] {
  const definition = definitionOf(statement)
  if (definition.type !== "function_definition") return []
  return decoratorNodesOf(statement).flatMap((decorator) => {
    const [written] = writtenChildren(decorator)
    const value = written === undefined ? null : throughParentheses(written)
    const registered = value === null ? null : registrationBy(value, file, vocabulary)
    return registered === null ? [] : [{ ...registered, decorated: definition }]
  })
}

/** The registration a call, or a bare member a decorator names, makes on its receiver. */
function registrationBy(
  value: Node,
  file: PythonFile,
  vocabulary: RouterVocabulary,
): Registered | null {
  const isCall = value.type === "call"
  const written = isCall ? value.childForFieldName("function") : value
  const callee = written === null ? null : throughParentheses(written)
  if (callee?.type !== "attribute") return null
  const object = callee.childForFieldName("object")
  const method = callee.childForFieldName("attribute")?.text
  const on = object === null ? null : dottedName(object)
  if (on === null || method === undefined) return null
  const args = isCall ? argumentsOf(value) : NO_ARGUMENTS
  const registration = vocabulary.registrationOf(method, args, file)
  return registration === null ? null : { on, method, registration, decorated: null }
}

function callOf(statement: Node): Node | null {
  if (statement.type !== "expression_statement") return null
  const [value, ...more] = writtenChildren(statement)
  if (value === undefined || more.length > 0) return null
  const [made] = value.type === "await" ? writtenChildren(value) : [value]
  return made?.type === "call" ? made : null
}

/** The methods a framework runs of what it is handed, the first a class has being the one. */
export interface Runs {
  /** Of a class it makes an instance of itself. */
  readonly ofClass?: readonly string[]
  /** Of an instance the file makes. */
  readonly ofInstance?: readonly string[]
}

/** What is run ahead under the names `values` are written with, each called where a name says it. */
export function aheadBy(values: readonly Node[], file: PythonFile, runs: Runs = {}): Ahead {
  return {
    names: values.map((value) => canonicalText(value)),
    calls: values.flatMap(operandsOf).flatMap((value) => {
      const target = targetRun(value, file, runs)
      return target === null ? [] : [{ target, line: line(value) }]
    }),
  }
}

/** What a guard combines, each of `IsOwner | ~IsBlocked`; the value itself for any other. */
function operandsOf(written: Node): Node[] {
  const operands: Node[] = []
  const unread = new Unread([written])
  for (const next of unread) {
    const node = throughParentheses(next)
    if (COMBINES.has(node.type)) unread.add(writtenChildren(node))
    else operands.push(node)
  }
  return operands
}

const COMBINES: ReadonlySet<string> = new Set(["binary_operator", "unary_operator"])

function targetRun(value: Node, file: PythonFile, { ofClass = [], ofInstance = [] }: Runs) {
  const name = referredName(value)
  if (name === null) return null
  if (value.type !== "call" && classNamed(name, file) !== null) {
    return methodRun(name, file, ofClass) ?? name
  }
  const made = value.type === "call" ? value : file.assigned.get(name)
  const maker = made?.type === "call" ? referredName(made) : null
  return (maker === null ? null : methodRun(maker, file, ofInstance)) ?? name
}

/** The first of `methods` a class of the workspace has, by the name a call of it there goes by. */
function methodRun(name: string, file: PythonFile, methods: readonly string[]): string | null {
  const declared = methods.length === 0 ? null : classNamed(name, file)
  if (declared === null) return null
  const lineage = lineageOf(declared.value, declared.file)
  const run = methods.find((method) => lineage.method(method) !== null)
  return run === undefined ? null : `${name}.${run}`
}

/** What `written` says runs ahead, for a Symbol of `reader`: a call is made where its line is. */
export function aheadFrom(written: PythonFile, reader: PythonFile, ahead: Ahead): Ahead {
  return written.path === reader.path ? ahead : { names: ahead.names, calls: [] }
}

export function joinAhead(each: readonly Ahead[]): Ahead {
  return { names: each.flatMap(({ names }) => names), calls: each.flatMap(({ calls }) => calls) }
}

/** The decorators beneath the first that registers a function, which wrap what it registers. */
export function wrappersOf(
  definition: Node,
  file: PythonFile,
  vocabulary: RouterVocabulary,
): Ahead {
  const statement = definition.parent
  if (statement === null) return NOTHING_AHEAD
  const written = decoratorNodesOf(statement).flatMap((decorator) => {
    const [value] = writtenChildren(decorator)
    if (value === undefined) return []
    const bare = throughParentheses(value)
    return [{ value: bare, registers: registrationBy(bare, file, vocabulary) !== null }]
  })
  const first = written.findIndex(({ registers }) => registers)
  return aheadBy(
    written.slice(first + 1).flatMap(({ value, registers }) => (registers ? [] : [value])),
    file,
  )
}

/** What runs ahead by its text alone, for what a file lists elsewhere. */
export function namedAhead(value: Node): Ahead {
  return { names: [canonicalText(value)], calls: [] }
}

/** The methods a `methods=` lists, null without one and any where the file does not say which. */
export function methodsOf(args: CallArguments, file: PythonFile): readonly string[] | null {
  const listed = argumentOf(args, "methods")
  return listed === null ? null : methodsIn(listed, file)
}

/** The methods a list of their names writes, any where the file does not say which. */
export function methodsIn(listed: Node, file: PythonFile): readonly string[] {
  const written = entriesOf(listed, file)?.map((entry) => wholeText(entry, file)?.toUpperCase())
  return written?.every((method) => method !== undefined) === true ? [...new Set(written)] : ["*"]
}

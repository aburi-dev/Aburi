import {
  calleeName,
  declaratorValue,
  moduleRoot,
  oncePerFile,
  type SyntaxNode,
  unwrapValue,
  writtenChildren,
} from "@aburi/core"
import type { FrameworkClassifyContext } from "@aburi/types"
import { type ChainScope, isFactory, isStringValue, pathOf, readChain } from "./chain"
import { type HonoImports, honoImportsOf } from "./imports"
import type { WrittenPath } from "./paths"

export interface AppBinding {
  /** The app the routes registered through the name are in: the name itself, or the app it is a view of. */
  readonly origin: string
  readonly basePaths: readonly WrittenPath[]
  /** Whether the module makes the app, as against an import handing it over. */
  readonly made: boolean
  /** Whether the name is bound to a chain on another name, as against the app or a copy of it. */
  readonly view: boolean
}

/** What a module binds and serves at its top level. */
export interface HonoModule extends ChainScope {
  readonly apps: ReadonlyMap<string, AppBinding>
  /** Bound to anything but an app: no chain of Hono's methods starts from it. */
  readonly others: ReadonlySet<string>
  /** The declarator binding each name at the module's top level. */
  readonly declarators: ReadonlyMap<string, SyntaxNode>
  /** How the module serves each name it hands a runtime: the evidence for each. */
  readonly served: ReadonlyMap<string, readonly string[]>
}

/** The reading of the module `node` is written in. */
export const honoModuleOf: (ctx: FrameworkClassifyContext, node: SyntaxNode) => HonoModule =
  oncePerFile((ctx, node) => readModule(moduleRoot(node), honoImportsOf(ctx)))

function readModule(program: SyntaxNode, imports: HonoImports): HonoModule {
  const apps = new Map<string, AppBinding>()
  const others = new Set<string>()
  const declarators = new Map<string, SyntaxNode>()
  const strings = new Map<string, WrittenPath>()
  const handlers = new Set<string>()
  const factories = new Set<string>()
  const scope: ChainScope = {
    imports,
    strings,
    handlers,
    factories,
    basePathsOf: (name) => apps.get(name)?.basePaths ?? [],
  }
  const bind = (name: string, value: SyntaxNode | null, constant: boolean): void => {
    if (value === null) {
      others.add(name)
      return
    }
    // A `let` or `var` may be reassigned before the registration reads it.
    if (isStringValue(value)) strings.set(name, constant ? pathOf(value, scope) : null)
    if (isFactory(value, scope)) factories.add(name)
    const app = appBindingOf(name, value, scope, apps, others)
    if (app !== null) {
      apps.set(name, app)
      return
    }
    others.add(name)
    if (HANDLER_VALUES.has(value.type)) handlers.add(name)
  }
  for (const statement of writtenChildren(program)) {
    const declaration =
      statement.type === "export_statement" ? statement.childForFieldName("declaration") : statement
    if (declaration === null) continue
    if (declaration.type !== "lexical_declaration" && declaration.type !== "variable_declaration") {
      const name = declaration.childForFieldName("name")
      if (name?.type !== "identifier") continue
      others.add(name.text)
      if (FUNCTION_DECLARATIONS.has(declaration.type)) handlers.add(name.text)
      continue
    }
    const constant = declaration.childForFieldName("kind")?.text === "const"
    for (const declarator of writtenChildren(declaration)) {
      const name = declarator.childForFieldName("name")
      if (declarator.type !== "variable_declarator" || name?.type !== "identifier") continue
      if (!declarators.has(name.text)) declarators.set(name.text, declarator)
      bind(name.text, declaratorValue(declaration, name.text), constant)
    }
  }
  return { ...scope, apps, others, declarators, served: servedNames(program) }
}

function appBindingOf(
  name: string,
  value: SyntaxNode,
  scope: ChainScope,
  apps: ReadonlyMap<string, AppBinding>,
  others: ReadonlySet<string>,
): AppBinding | null {
  if (value.type === "identifier") {
    const copied = apps.get(value.text)
    return copied === undefined ? null : { ...copied, view: false }
  }
  const chain = readChain(value, scope)
  if (chain === null || !chain.handsBackApp) return null
  if (chain.start.kind === "made") {
    return { origin: name, basePaths: chain.basePaths, made: true, view: false }
  }
  const { name: start } = chain.start
  if (others.has(start)) return null
  const base = apps.get(start)
  return {
    origin: base?.origin ?? start,
    basePaths: chain.basePaths,
    made: base?.made ?? false,
    view: true,
  }
}

const FUNCTION_DECLARATIONS: ReadonlySet<string> = new Set([
  "function_declaration",
  "generator_function_declaration",
])

// A call's result is a handler a factory makes (`cors()`, `createMiddleware(…)`) far more often
// than a path.
const HANDLER_VALUES: ReadonlySet<string> = new Set([
  "arrow_function",
  "function_expression",
  "call_expression",
])

const DEFAULT_EXPORT = "export-default"
const FETCH_EXPORT = "fetch"
const FETCH = "fetch"
/** A server's or an adapter's function handed the app or its `fetch`: `serve`, `Bun.serve`, `handle`. */
const RUNTIMES: ReadonlySet<string> = new Set(["serve", "handle"])

/** The names the module serves, each with how: its default export, or a runtime it hands it to. */
function servedNames(program: SyntaxNode): Map<string, string[]> {
  const served = new Map<string, string[]>()
  const add = (name: string | null, how: string): void => {
    if (name === null) return
    served.set(name, [...new Set([...(served.get(name) ?? []), how])])
  }
  const readCall = (node: SyntaxNode): void => {
    const value = unwrapValue(node)
    const call =
      value.type === "await_expression" || value.type === "unary_expression"
        ? writtenChildren(value).at(-1)
        : value
    if (call?.type !== "call_expression") return
    const callee = calleeName(call)
    if (callee === null || !RUNTIMES.has(callee.leaf)) return
    for (const argument of writtenChildren(call.childForFieldName("arguments"))) {
      add(servedApp(argument), callee.name)
    }
  }
  for (const statement of writtenChildren(program)) {
    if (statement.type === "expression_statement") {
      for (const expression of writtenChildren(statement)) readCall(expression)
      continue
    }
    const exported = statement.type === "export_statement"
    const value = exported ? statement.childForFieldName("value") : null
    if (value !== null) {
      const unwrapped = unwrapValue(value)
      if (unwrapped.type === "identifier") add(unwrapped.text, DEFAULT_EXPORT)
      if (unwrapped.type === "object") add(fetchedApp(unwrapped), FETCH_EXPORT)
      readCall(unwrapped)
      continue
    }
    for (const specifier of exported ? exportSpecifiers(statement) : []) {
      if (specifier.childForFieldName("alias")?.text === "default") {
        add(specifier.childForFieldName("name")?.text ?? null, DEFAULT_EXPORT)
      }
    }
    const declaration = exported ? statement.childForFieldName("declaration") : statement
    if (
      declaration?.type !== "lexical_declaration" &&
      declaration?.type !== "variable_declaration"
    ) {
      continue
    }
    for (const declarator of writtenChildren(declaration)) {
      const initial = declarator.childForFieldName("value")
      if (initial !== null) readCall(initial)
    }
  }
  return served
}

function exportSpecifiers(statement: SyntaxNode): SyntaxNode[] {
  return writtenChildren(statement)
    .filter((child) => child.type === "export_clause")
    .flatMap((clause) => writtenChildren(clause))
    .filter((child) => child.type === "export_specifier")
}

/** The app a runtime's argument hands it: the app, its `fetch`, or an object whose `fetch` is one. */
function servedApp(argument: SyntaxNode): string | null {
  const value = unwrapValue(argument)
  if (value.type === "identifier") return value.text
  if (value.type === "object") return fetchedApp(value)
  return appOfFetch(value)
}

function fetchedApp(object: SyntaxNode): string | null {
  for (const entry of writtenChildren(object)) {
    if (entry.type === "pair" && entry.childForFieldName("key")?.text === FETCH) {
      const value = entry.childForFieldName("value")
      if (value === null) continue
      return appOfFetch(unwrapValue(value)) ?? appFetchedIn(value)
    }
    if (entry.type === "method_definition" && entry.childForFieldName("name")?.text === FETCH) {
      return appFetchedIn(entry)
    }
  }
  return null
}

/** `app.fetch`, or `app.fetch.bind(app)`. */
function appOfFetch(value: SyntaxNode): string | null {
  const member =
    value.type === "call_expression" &&
    value.childForFieldName("function")?.type === "member_expression" &&
    value.childForFieldName("function")?.childForFieldName("property")?.text === "bind"
      ? value.childForFieldName("function")?.childForFieldName("object")
      : value
  if (member?.type !== "member_expression") return null
  if (member.childForFieldName("property")?.text !== FETCH) return null
  const object = member.childForFieldName("object")
  return object !== null && unwrapValue(object).type === "identifier"
    ? unwrapValue(object).text
    : null
}

/** The app a function written as the default export's `fetch` hands the request to. */
function appFetchedIn(node: SyntaxNode): string | null {
  if (node.type === "call_expression") {
    const callee = node.childForFieldName("function")
    const app = callee === null ? null : appOfFetch(unwrapValue(callee))
    if (app !== null) return app
  }
  for (const child of writtenChildren(node)) {
    const app = appFetchedIn(child)
    if (app !== null) return app
  }
  return null
}

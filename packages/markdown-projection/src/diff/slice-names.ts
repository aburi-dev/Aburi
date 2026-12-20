import {
  type Decorator,
  type Symbol as IRSymbol,
  lastSegment,
  representativeSymbol,
  type SymbolChange,
} from "@aburi/types"
import { compareStrings, inlineCode } from "../format"
import { type CallGraph, type ImpactOf, isHandler } from "./impact"

/** What a Slice's heading says it is, in place of the members its trees start from. */
export interface SliceName {
  /** The entry points are above the Slice in the head, not among its members. */
  readonly reached: boolean
  readonly subject: string
}

export type SliceNamer = (
  members: readonly IRSymbol[],
  starts: readonly IRSymbol[],
) => SliceName | null

interface EntryLabel {
  readonly text: string
  /** The path a request reaches the entry point by, where the label holds one. */
  readonly path: string | null
}

const NESTJS_HTTP_METHODS: ReadonlyMap<string, string> = new Map([
  ["Get", "GET"],
  ["Post", "POST"],
  ["Put", "PUT"],
  ["Delete", "DELETE"],
  ["Patch", "PATCH"],
  ["Options", "OPTIONS"],
  ["Head", "HEAD"],
  ["Search", "SEARCH"],
  ["All", "ALL"],
  // NestJS serves an event stream over GET.
  ["Sse", "GET"],
])

/** NestJS decorators whose first argument names the event or message the method handles. */
const NAMED_BY_FIRST_ARGUMENT: ReadonlySet<string> = new Set([
  "OnEvent",
  "EventPattern",
  "MessagePattern",
  "SubscribeMessage",
])

const NESTJS_ROLE = /^framework:nestjs:(route|trigger|handler):(.+)$/

const NEXT_FILE_ROLES: ReadonlyMap<string, string> = new Map([
  ["framework:next:page", "page"],
  ["framework:next:layout", "layout"],
  ["framework:next:template", "template"],
  ["framework:next:loading", "loading"],
  ["framework:next:error", "error"],
  ["framework:next:not-found", "not-found"],
])

const EXPRESS_ROUTE = "framework:express:route:"
const HONO_METHOD = "framework:hono:method:"
const HONO_PATH = "framework:hono:path:"
const UNSAID_PREFIX = "*/"
const ANY_METHOD = "*"
const CHAINED_CALL = "chained-call"
const PATH_LITERAL = "path-literal:"
const NEXT_ROUTE = "framework:next:route:"
const NEXT_DATA = "framework:next:data:"
const NEXT_PAGES_ROUTER = "framework:next:pages-router"
/** `(.)`, `(..)` and `(...)`, the App Router's markers of a route intercepted from elsewhere. */
const INTERCEPTING = /^\(\.{1,3}\)/
const TRPC_PROCEDURE = "framework:trpc:procedure:"

export function sliceNamer(
  changes: readonly SymbolChange[],
  head: CallGraph | undefined,
  impactOf: ImpactOf | null,
): SliceNamer {
  const ownerOf = classIndex(changes, head)
  return (members, starts) => {
    const held = subjectOf(members.flatMap((member) => labelOf(member, ownerOf) ?? []))
    if (held !== null) return { reached: false, subject: held }
    if (impactOf === null) return null
    const above = new Map<string, IRSymbol>()
    for (const start of starts) {
      const { reach } = impactOf(start)
      if (reach.kind !== "walked") continue
      // Part of the entry points would be named as if they were all.
      if (reach.stopped) return null
      for (const { symbol } of reach.entryPoints) above.set(symbol.id, symbol)
    }
    const reached = subjectOf(
      [...above.values()]
        .sort((a, b) => compareStrings(a.id, b.id))
        .flatMap((symbol) => labelOf(symbol, ownerOf) ?? []),
    )
    return reached === null ? null : { reached: true, subject: reached }
  }
}

function subjectOf(labels: readonly EntryLabel[]): string | null {
  const distinct = [...new Map(labels.map((label) => [label.text, label])).values()]
  const [first, ...rest] = distinct
  if (first === undefined) return null
  if (rest.length === 0) return inlineCode(first.text)
  const prefix = sharedPath(distinct)
  return prefix === null
    ? `${inlineCode(first.text)} and ${rest.length} more`
    : `${distinct.length} entry points under ${inlineCode(prefix)}`
}

/** The longest run of whole leading segments every label's path shares; none for the root alone. */
function sharedPath(labels: readonly EntryLabel[]): string | null {
  let shared: string[] | null = null
  for (const { path } of labels) {
    if (path === null) return null
    const segments = pathSegments(path)
    shared = shared === null ? segments : shared.slice(0, commonLength(shared, segments))
  }
  return shared === null || shared.length === 0 ? null : `/${shared.join("/")}`
}

function commonLength(a: readonly string[], b: readonly string[]): number {
  let length = 0
  while (length < a.length && length < b.length && a[length] === b[length]) length++
  return length
}

function pathSegments(path: string): string[] {
  return path.split("/").filter((segment) => segment.length > 0)
}

function joinPath(...parts: readonly string[]): string {
  return `/${parts.flatMap(pathSegments).join("/")}`
}

type OwnerOf = (symbol: IRSymbol) => IRSymbol | null

/**
 * The class declaring a member, read from the head first, then from the changes for one the head
 * no longer holds.
 */
function classIndex(changes: readonly SymbolChange[], head: CallGraph | undefined): OwnerOf {
  // Built on the first route that asks, so a report with none never walks the head.
  let classes: Map<string, IRSymbol> | null = null
  const index = (): Map<string, IRSymbol> => {
    const built = new Map<string, IRSymbol>()
    const add = (symbol: IRSymbol) => {
      const key = classKey(symbol.source.file, symbol.name)
      if (symbol.kind === "class" && !built.has(key)) built.set(key, symbol)
    }
    for (const symbol of head?.symbols ?? []) add(symbol)
    for (const change of changes) add(representativeSymbol(change))
    return built
  }
  return (symbol) => {
    const dot = symbol.name.lastIndexOf(".")
    if (dot <= 0) return null
    classes ??= index()
    return classes.get(classKey(symbol.source.file, symbol.name.slice(0, dot))) ?? null
  }
}

function classKey(file: string, name: string): string {
  return `${file}\u0000${name}`
}

function labelOf(symbol: IRSymbol, ownerOf: OwnerOf): EntryLabel | null {
  if (!isHandler(symbol)) return null
  const nestjs = nestjsRoleOf(symbol)
  if (nestjs !== null) {
    return nestjs.role === "handler" ? null : nestjsLabel(symbol, nestjs.decorator, ownerOf)
  }
  switch (symbol.extKind) {
    case "framework:express:route":
      return expressRouteLabel(symbol)
    case "framework:hono:app":
    case "framework:hono:route":
      return honoRouteLabel(symbol)
    case "framework:next:route":
      return nextRouteLabel(symbol)
    case "framework:next:api-route":
      return nextApiRouteLabel(symbol)
    case "framework:next:data":
      return nextDataLabel(symbol)
    case "framework:next:server-action":
      return { text: `server action ${symbol.name}`, path: null }
    case "framework:trpc:procedure":
      return trpcProcedureLabel(symbol)
  }
  const role = NEXT_FILE_ROLES.get(symbol.extKind ?? "")
  if (role !== undefined) {
    const path = symbol.derivedBy.includes(NEXT_PAGES_ROUTER)
      ? nextPagesRoutedPath(symbol.source.file)
      : nextRoutedPath(symbol.source.file)
    return path === null ? null : { text: `${role} ${path}`, path }
  }
  const decorator = symbol.decorators.find((each) => each.boundary)
  return decorator === undefined ? null : { text: `@${decorator.name} ${symbol.name}`, path: null }
}

/** The role NestJS's plugin gave a method, and the decorator, by its exported name, that gave it. */
function nestjsRoleOf(symbol: IRSymbol): { role: string; decorator: string } | null {
  for (const entry of symbol.derivedBy) {
    const [, role, decorator] = NESTJS_ROLE.exec(entry) ?? []
    if (role !== undefined && decorator !== undefined) return { role, decorator }
  }
  return null
}

function nestjsLabel(symbol: IRSymbol, canonical: string, ownerOf: OwnerOf): EntryLabel {
  const decorator = symbol.decorators.find((each) => each.boundary && each.name === canonical)
  const method = NESTJS_HTTP_METHODS.get(canonical)
  if (method !== undefined && decorator !== undefined) {
    const path = nestjsRoutePath(decorator, ownerOf(symbol))
    if (path !== null) return { text: `${method} ${path}`, path }
  }
  const named =
    decorator !== undefined && NAMED_BY_FIRST_ARGUMENT.has(canonical)
      ? firstArgumentValue(decorator)
      : null
  return { text: `@${canonical} ${named || symbol.name}`, path: null }
}

function nestjsRoutePath(decorator: Decorator, owner: IRSymbol | null): string | null {
  const controller = owner?.decorators.find((each) => each.boundary && each.name === "Controller")
  if (controller === undefined) return null
  const prefix = firstArgumentValue(controller)
  const own = firstArgumentValue(decorator)
  return prefix === null || own === null ? null : joinPath(prefix, own)
}

/** The string literal a decorator is handed first, `""` when it is handed nothing. */
function firstArgumentValue(decorator: Decorator): string | null {
  const [first] = decorator.arguments
  return first === undefined ? "" : stringLiteralValue(first)
}

/**
 * The value of a string literal in the canonical spelling a decorator's arguments are written in: a
 * string between `"` with JSON's escapes, or a template with nothing substituted.
 */
function stringLiteralValue(text: string): string | null {
  if (text.length >= 2 && text.startsWith("`") && text.endsWith("`")) {
    const body = text.slice(1, -1)
    // A backtick inside is where one template ends and another begins: `a/` + SEG + `/b`.
    return body.includes("`") || body.includes("${") || body.includes("\\") ? null : body
  }
  if (text.length < 2 || !text.startsWith('"') || !text.endsWith('"')) return null
  try {
    const value: unknown = JSON.parse(text)
    return typeof value === "string" ? value : null
  } catch {
    return null
  }
}

// A chain keeps only the earliest path any of its calls writes, `use` included, which may be no
// route's: `app.use("/api", mw).get("/x", h)`.
function expressRouteLabel(symbol: IRSymbol): EntryLabel | null {
  if (symbol.derivedBy.includes(CHAINED_CALL)) return null
  const methods = new Set(
    symbol.derivedBy
      .filter((entry) => entry.startsWith(EXPRESS_ROUTE))
      .map((entry) => lastSegment(entry.slice(EXPRESS_ROUTE.length)).toUpperCase()),
  )
  const path = symbol.derivedBy.find((entry) => entry.startsWith(PATH_LITERAL))
  if (methods.size !== 1 || path === undefined) return null
  const [method] = methods
  const value = path.slice(PATH_LITERAL.length)
  return { text: `${method} ${value}`, path: value }
}

// The path the scan served the route at says where its app is mounted; where it serves none, or
// several, or one under a prefix no file says, the path its registration writes stands in.
function honoRouteLabel(symbol: IRSymbol): EntryLabel | null {
  const served = (symbol.routes ?? []).filter((route) => route.protocol === "http")
  const paths = new Set(served.map((route) => route.path))
  const [path] = paths
  if (paths.size === 1 && path !== undefined && !path.startsWith(UNSAID_PREFIX)) {
    return { text: `${methodList(served.map(({ method }) => method))} ${path}`, path }
  }
  const methods = symbol.derivedBy
    .filter((entry) => entry.startsWith(HONO_METHOD))
    .map((entry) => entry.slice(HONO_METHOD.length))
  const written = symbol.derivedBy.find((entry) => entry.startsWith(HONO_PATH))
  if (methods.length === 0 || written === undefined) return null
  const value = written.slice(HONO_PATH.length)
  return { text: `${methodList(methods)} ${value}`, path: value }
}

function methodList(methods: readonly string[]): string {
  return [...new Set(methods.map((method) => (method === ANY_METHOD ? "ALL" : method)))]
    .sort(compareStrings)
    .join(", ")
}

function nextRouteLabel(symbol: IRSymbol): EntryLabel | null {
  const verbs = new Set(
    symbol.derivedBy
      .filter((entry) => entry.startsWith(NEXT_ROUTE))
      .map((entry) => entry.slice(NEXT_ROUTE.length)),
  )
  const path = nextRoutedPath(symbol.source.file)
  if (verbs.size === 0 || path === null) return null
  return { text: `${[...verbs].join(", ")} ${path}`, path }
}

/**
 * The path the App Router serves a file's directory at, where one directory named `app` says where
 * routing starts. A directory that intercepts another route serves that route's path, which is no
 * feature of its own.
 */
function nextRoutedPath(file: string): string | null {
  const directories = file.split("/").slice(0, -1)
  const app = directories.indexOf("app")
  if (app < 0 || directories.indexOf("app", app + 1) >= 0) return null
  const below = directories.slice(app + 1)
  if (below.some((segment) => INTERCEPTING.test(segment))) return null
  return joinPath(...below.filter((segment) => !isRouteGroup(segment) && !segment.startsWith("@")))
}

/** The names directly in `pages/` that Next.js keeps for itself, which no request reaches. */
const NEXT_PAGES_UNROUTED: ReadonlySet<string> = new Set(["_app", "_document", "_error"])

/**
 * The path the Pages Router serves a file at, where one directory named `pages` says where routing
 * starts: its directories, then its name unless that is `index`. None for `_app`, `_document` and
 * `_error` directly in `pages/`.
 */
function nextPagesRoutedPath(file: string): string | null {
  const segments = file.split("/")
  const directories = segments.slice(0, -1)
  const pages = directories.indexOf("pages")
  if (pages < 0 || directories.indexOf("pages", pages + 1) >= 0) return null
  const below = directories.slice(pages + 1)
  const last = segments.at(-1) ?? ""
  const name = last.includes(".") ? last.slice(0, last.lastIndexOf(".")) : last
  if (below.length === 0 && NEXT_PAGES_UNROUTED.has(name)) return null
  return joinPath(...below, name === "index" ? "" : name)
}

// An API route answers every method, as Express's `all` does.
function nextApiRouteLabel(symbol: IRSymbol): EntryLabel | null {
  const path = nextPagesRoutedPath(symbol.source.file)
  return path === null ? null : { text: `ALL ${path}`, path }
}

function nextDataLabel(symbol: IRSymbol): EntryLabel | null {
  const names = symbol.derivedBy
    .filter((entry) => entry.startsWith(NEXT_DATA))
    .map((entry) => entry.slice(NEXT_DATA.length))
  const path = nextPagesRoutedPath(symbol.source.file)
  if (names.length === 0 || path === null) return null
  return { text: `${names.join(", ")} ${path}`, path }
}

function isRouteGroup(segment: string): boolean {
  return segment.startsWith("(") && segment.endsWith(")")
}

function trpcProcedureLabel(symbol: IRSymbol): EntryLabel | null {
  const entry = symbol.derivedBy.find((each) => each.startsWith(TRPC_PROCEDURE))
  if (entry === undefined) return null
  return { text: `${lastSegment(entry.slice(TRPC_PROCEDURE.length))} ${symbol.name}`, path: null }
}

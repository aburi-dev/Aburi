import {
  findFirstDescendantOfType,
  middlewareNames,
  readStaticString,
  type SyntaxNode,
  topLevelValue,
  writtenChildren,
} from "@aburi/core"
import { normalizeAppPath, withoutExtension } from "./app-directory"
import { FILE_ROUTE_EXTENSIONS, type FileRouteDirectory, ignoredPatterns } from "./flat-routes"
import { argumentsOf, isAbsent, isNameReference, objectEntries, writtenValue } from "./syntax"

/** A route the config names a module for: its URL path, null where the config computes it. */
export interface ConfigRoute {
  readonly path: string | null
  readonly index: boolean
  readonly pathless: boolean
}

/** What the route config says about which modules are routes. */
export interface RouteTable {
  /** Each module the config names, relative to the app directory and without its extension. */
  readonly modules: ReadonlyMap<string, readonly ConfigRoute[]>
  /** The directories whose modules are routes by the file conventions. */
  readonly fileRoutes: readonly FileRouteDirectory[]
  /** False where the config holds what the plugin cannot read, which may name more modules. */
  readonly complete: boolean
}

/** Remix's routes where the app has no route config: the file routes of `app/routes`. */
export const FILE_ROUTES_ONLY: RouteTable = {
  modules: new Map(),
  fileRoutes: [{ directory: "routes", ignored: ignoredPatterns([]), base: "" }],
  complete: true,
}

/** A config the plugin could not read at all, or none where React Router requires one. */
export const UNREAD_TABLE: RouteTable = { modules: new Map(), fileRoutes: [], complete: false }

type Helper = "route" | "index" | "layout" | "prefix" | "flatRoutes"

const HELPER_MODULES: ReadonlyMap<string, readonly Helper[]> = new Map([
  ["@react-router/dev/routes", ["route", "index", "layout", "prefix"]],
  ["@remix-run/route-config", ["route", "index", "layout", "prefix"]],
  ["@react-router/fs-routes", ["flatRoutes"]],
  ["@remix-run/fs-routes", ["flatRoutes"]],
])

/** The helpers the config imports, by the names it binds them to. */
interface Helpers {
  readonly named: ReadonlyMap<string, Helper>
  /** A namespace import of a helper module, by the name it binds. */
  readonly namespaces: ReadonlyMap<string, readonly Helper[]>
}

/** A route entry as the config writes it, before its path is joined to its parent's. */
export interface WrittenRoute {
  readonly kind: "route"
  /** Relative to the app directory and without its extension; null where the config computes it. */
  readonly file: string | null
  /** `undefined` where none is written; null where the config computes it. */
  readonly path: string | null | undefined
  readonly index: boolean
  readonly children: readonly Written[]
}

/** What a `flatRoutes()` call adds where it is written. */
export interface WrittenFileRoutes {
  readonly kind: "file-routes"
  readonly directory: string
  readonly ignored: FileRouteDirectory["ignored"]
  /** The path a `prefix()` around the call puts the routes under; null where it is computed. */
  readonly base: string | null
}

/** What the plugin cannot read where the config writes routes, which may add some. */
export interface UnreadRoutes {
  readonly kind: "unread"
  readonly name: string
  /** As `WrittenFileRoutes`'. */
  readonly base: string | null
}

export type Written = WrittenRoute | WrittenFileRoutes | UnreadRoutes

interface Read<T> {
  readonly value: T
  readonly complete: boolean
}

/** The entries the default export of the route config at `program` writes. */
export function writtenRoutes(program: SyntaxNode): Read<readonly Written[]> {
  const exported = defaultExportOf(program)
  return exported === null
    ? UNREAD
    : new ConfigReader(program, helpersOf(program)).entries(exported)
}

/** The table the route config at `program` describes. */
export function readRouteTable(program: SyntaxNode): RouteTable {
  const read = writtenRoutes(program)
  const modules = new Map<string, ConfigRoute[]>()
  const fileRoutes: FileRouteDirectory[] = []
  for (const route of read.value) addRoutes(route, "", modules, fileRoutes)
  return { modules, fileRoutes, complete: read.complete && !holdsSkippedText(program) }
}

/** Whether the parser skipped text of `node` it could not read, which may name more routes. */
function holdsSkippedText(node: SyntaxNode): boolean {
  return findFirstDescendantOfType(node, "ERROR") !== null
}

function helpersOf(program: SyntaxNode): Helpers {
  const named = new Map<string, Helper>()
  const namespaces = new Map<string, readonly Helper[]>()
  for (const statement of writtenChildren(program)) {
    if (statement.type !== "import_statement") continue
    const source = statement.childForFieldName("source")
    const provided =
      source === null ? undefined : HELPER_MODULES.get(readStaticString(source) ?? "")
    if (provided === undefined) continue
    const clause = writtenChildren(statement).find((child) => child.type === "import_clause")
    for (const binding of clause === undefined ? [] : writtenChildren(clause)) {
      if (binding.type === "namespace_import") {
        const [local] = writtenChildren(binding)
        if (local !== undefined) namespaces.set(local.text, provided)
      }
      if (binding.type !== "named_imports") continue
      for (const specifier of writtenChildren(binding)) {
        const imported = specifier.childForFieldName("name")?.text
        const local = specifier.childForFieldName("alias")?.text ?? imported
        const helper = provided.find((name) => name === imported)
        if (local !== undefined && helper !== undefined) named.set(local, helper)
      }
    }
  }
  return { named, namespaces }
}

/** What `export default` writes, or the binding an export clause exports as `default`. */
function defaultExportOf(program: SyntaxNode): SyntaxNode | null {
  for (const statement of writtenChildren(program)) {
    if (statement.type !== "export_statement") continue
    if (statement.children.some((child) => child?.type === "default")) {
      return statement.childForFieldName("value")
    }
    if (statement.childForFieldName("source") !== null) continue
    const clause = writtenChildren(statement).find((child) => child.type === "export_clause")
    for (const specifier of clause === undefined ? [] : writtenChildren(clause)) {
      if (specifier.childForFieldName("alias")?.text === "default") {
        return specifier.childForFieldName("name")
      }
    }
  }
  return null
}

class ConfigReader {
  readonly #program: SyntaxNode
  readonly #helpers: Helpers
  /** The names being followed, so a binding that refers to itself reads as unread, not forever. */
  readonly #following = new Set<string>()

  constructor(program: SyntaxNode, helpers: Helpers) {
    this.#program = program
    this.#helpers = helpers
  }

  /** The routes an array, a `flatRoutes()` call, a `prefix()` call or a name bound to one gives. */
  entries(node: SyntaxNode): Read<Written[]> {
    return this.#through(
      node,
      (value) => {
        if (value.type === "array") return this.#array(value)
        if (value.type !== "call_expression") return UNREAD
        const helper = this.#helperOf(value)
        if (helper === "flatRoutes") return this.#flatRoutes(value)
        if (helper === "prefix") return this.#prefix(value)
        return UNREAD
      },
      UNREAD,
    )
  }

  /** `read` of the value `node` writes, followed through the top-level bindings it names. */
  #through<T>(node: SyntaxNode, read: (value: SyntaxNode) => T, unread: T): T {
    const value = writtenValue(node)
    if (!isNameReference(value)) return read(value)
    const name = value.text
    const bound = this.#following.has(name) ? null : topLevelValue(this.#program, name)
    if (bound === null) return unread
    this.#following.add(name)
    try {
      return this.#through(bound, read, unread)
    } finally {
      this.#following.delete(name)
    }
  }

  #string(node: SyntaxNode): string | null {
    return this.#through(node, (value) => readStaticString(value), null)
  }

  #objectOf(node: SyntaxNode): SyntaxNode | null {
    return this.#through(node, (value) => (value.type === "object" ? value : null), null)
  }

  #array(array: SyntaxNode): Read<Written[]> {
    const routes: Written[] = []
    let complete = true
    for (const element of writtenChildren(array)) {
      const read = element.type === "spread_element" ? this.#spread(element) : this.#entry(element)
      routes.push(...(read === UNREAD ? unread(element) : read.value))
      complete &&= read.complete
    }
    return { value: routes, complete }
  }

  #spread(element: SyntaxNode): Read<Written[]> {
    const [spread] = writtenChildren(element)
    return spread === undefined ? UNREAD : this.entries(spread)
  }

  /** One route entry: a helper call or an object literal, or a name bound to one. */
  #entry(node: SyntaxNode): Read<Written[]> {
    return this.#through(
      node,
      (value) => {
        if (value.type === "object") return this.#objectRoute(value)
        return value.type === "call_expression" ? this.#helperRoute(value) : UNREAD
      },
      UNREAD,
    )
  }

  #helperRoute(call: SyntaxNode): Read<Written[]> {
    const args = argumentsOf(call)
    switch (this.#helperOf(call)) {
      case "index": {
        const [file] = args
        return single({ file: this.#file(file), path: undefined, index: true }, EMPTY)
      }
      case "route": {
        const [path, file, optionsOrChildren, children] = args
        return single(
          { file: this.#file(file), path: this.#path(path), index: false },
          this.#children(this.#isOptions(optionsOrChildren) ? children : optionsOrChildren),
        )
      }
      case "layout": {
        const [file, optionsOrChildren, children] = args
        return single(
          { file: this.#file(file), path: undefined, index: false },
          this.#children(this.#isOptions(optionsOrChildren) ? children : optionsOrChildren),
        )
      }
      default:
        return UNREAD
    }
  }

  #children(node: SyntaxNode | undefined): Read<Written[]> {
    if (node === undefined) return EMPTY
    const read = this.entries(node)
    return read === UNREAD ? { ...UNREAD, value: unread(node) } : read
  }

  /** `{ path, file, index, children }`; a key a spread or a computed key may write is unknown. */
  #objectRoute(object: SyntaxNode): Read<Written[]> {
    const read = objectEntries(object)
    if (read === null) return UNREAD
    const { entries, complete } = read
    const path = entries.get("path")
    const index = entries.get("index")
    const known = (node: SyntaxNode | undefined): boolean => node !== undefined || complete
    return single(
      {
        file: this.#file(entries.get("file")),
        path: known(path) && known(index) ? this.#path(path) : null,
        index: index !== undefined && this.#through(index, (value) => value.type === "true", false),
      },
      this.#children(entries.get("children")),
      complete,
    )
  }

  /** `prefix(path, routes)`, as React Router applies it to each route it is handed. */
  #prefix(call: SyntaxNode): Read<Written[]> {
    const [path, routes] = argumentsOf(call)
    const prefixPath = path === undefined ? null : this.#string(path)
    const read = this.#children(routes)
    return {
      value: read.value.map((route) => prefixed(prefixPath, route)),
      complete: read.complete,
    }
  }

  /**
   * The directory `flatRoutes(options)` reads. One the config computes is unread; computed
   * `ignoredRouteFiles` leave the directory known but which of its files are routes unknown.
   */
  #flatRoutes(call: SyntaxNode): Read<Written[]> {
    const [options] = argumentsOf(call)
    const object = options === undefined ? null : this.#objectOf(options)
    const read = object === null ? null : objectEntries(object)
    if (options !== undefined && read === null) return UNREAD
    const entries = read?.entries ?? new Map<string, SyntaxNode>()
    const complete = read?.complete ?? true
    const directoryNode = entries.get("rootDirectory")
    const written =
      directoryNode === undefined ? (complete ? "routes" : null) : this.#string(directoryNode)
    const directory = written === null ? null : normalizeAppPath(written)
    if (directory === null || directory === "") return UNREAD
    const ignoredNode = entries.get("ignoredRouteFiles")
    const globs = ignoredNode === undefined ? (complete ? [] : null) : this.#strings(ignoredNode)
    const ignored = globs === null ? null : ignoredPatterns(globs)
    return { value: [{ kind: "file-routes", directory, ignored, base: "" }], complete: true }
  }

  #strings(node: SyntaxNode): string[] | null {
    return this.#through(
      node,
      (array) => {
        if (array.type !== "array") return null
        const strings: string[] = []
        for (const element of writtenChildren(array)) {
          const value = element.type === "spread_element" ? null : this.#string(element)
          if (value === null) return null
          strings.push(value)
        }
        return strings
      },
      null,
    )
  }

  #file(node: SyntaxNode | undefined): string | null {
    const written = node === undefined ? null : this.#string(node)
    const path = written === null ? null : normalizeAppPath(written)
    return path === null ? null : withoutExtension(path, FILE_ROUTE_EXTENSIONS)
  }

  /** A route's path: `undefined` where none is written, null where the config computes it. */
  #path(node: SyntaxNode | undefined): string | null | undefined {
    if (node === undefined || this.#through(node, (value) => isAbsent(value), false)) {
      return undefined
    }
    return this.#string(node)
  }

  #isOptions(node: SyntaxNode | undefined): boolean {
    return node !== undefined && this.#objectOf(node) !== null
  }

  #helperOf(call: SyntaxNode): Helper | null {
    const callee = call.childForFieldName("function")
    if (callee === null) return null
    if (callee.type === "identifier") return this.#helpers.named.get(callee.text) ?? null
    if (callee.type !== "member_expression") return null
    const object = callee.childForFieldName("object")
    const property = callee.childForFieldName("property")?.text
    const provided = object === null ? undefined : this.#helpers.namespaces.get(object.text)
    return provided?.find((helper) => helper === property) ?? null
  }
}

const EMPTY: Read<Written[]> = { value: [], complete: true }

/** What the plugin cannot read: routes it may not see. */
const UNREAD: Read<Written[]> = { value: [], complete: false }

function unread(entry: SyntaxNode): UnreadRoutes[] {
  return middlewareNames([entry]).map((name) => ({ kind: "unread", name, base: "" }))
}

/** A route with its children; a computed file leaves a module unnamed that may be the route. */
function single(
  route: Omit<WrittenRoute, "kind" | "children">,
  children: Read<Written[]>,
  complete = true,
): Read<Written[]> {
  return {
    value: [{ kind: "route", ...route, children: children.value }],
    complete: complete && children.complete && route.file !== null,
  }
}

/** React Router's `prefix` for one route; a prefix the config computes leaves the path unknown. */
function prefixed(prefix: string | null, route: Written): Written {
  if (route.kind !== "route") {
    const base = prefix === null || route.base === null ? null : joinRoutePaths(prefix, route.base)
    return { ...route, base }
  }
  if (route.index || typeof route.path === "string") {
    if (prefix === null) return { ...route, path: null }
    return { ...route, path: route.path ? joinRoutePaths(prefix, route.path) : prefix }
  }
  if (route.path === null) return route
  return { ...route, children: route.children.map((child) => prefixed(prefix, child)) }
}

function joinRoutePaths(first: string, second: string): string {
  return `${first.replace(/\/+$/, "")}/${second.replace(/^\/+/, "")}`
}

/**
 * Adds each module the route names, with the full path each route is at, under `parent`'s, and
 * each directory of file routes, under the path it is nested at.
 */
function addRoutes(
  route: Written,
  parent: string | null,
  modules: Map<string, ConfigRoute[]>,
  fileRoutes: FileRouteDirectory[],
): void {
  if (route.kind === "unread") return
  if (route.kind === "file-routes") {
    const base = pathUnder(parent, route.base)
    fileRoutes.push({ directory: route.directory, ignored: route.ignored, base })
    return
  }
  const path = pathUnder(parent, route.path)
  if (route.file !== null) {
    const routes = modules.get(route.file) ?? []
    routes.push({
      path: path === null ? null : `/${path}`,
      index: route.index,
      pathless: route.path === undefined && !route.index,
    })
    modules.set(route.file, routes)
  }
  for (const child of route.children) addRoutes(child, path, modules, fileRoutes)
}

/** `path` under its parent's, without slashes at its ends; null where either is computed. */
export function pathUnder(parent: string | null, path: string | null | undefined): string | null {
  if (path === undefined) return parent
  if (path === null || parent === null) return null
  return segmentsOf(path.startsWith("/") ? path : `${parent}/${path}`)
}

function segmentsOf(path: string): string {
  return path
    .split("/")
    .filter((segment) => segment.length > 0)
    .join("/")
}

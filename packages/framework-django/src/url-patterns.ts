import {
  aheadBy,
  angledSegment,
  argumentOf,
  argumentsOf,
  type CallArguments,
  dottedName,
  givenIn,
  isImported,
  type Node,
  type PythonFile,
  referredName,
  textPieces,
  unwrapped,
  wholeText,
} from "@aburi/python-support"
import {
  type Ahead,
  NOTHING_AHEAD,
  pathOf,
  throughParentheses,
  Unread,
  writtenChildren,
} from "@aburi/tree-sitter-support"
import type { RouteDeclaration } from "@aburi/types"
import { exportedName } from "./names"
import { regexPath } from "./regex-paths"
import { isRouter } from "./routers"
import { methodsProvided } from "./view-classes"

/** What the lists of a module route to, by the name each is held under. */
export type UrlPatterns = ReadonlyMap<string, readonly Pattern[]>

/** One entry of a list of patterns. */
export interface Pattern {
  /** Null where the source does not say it, or no path of the core's grammar can. */
  readonly path: string | null
  readonly routes: readonly RouteDeclaration[]
  /** What wraps the view where the pattern names it. */
  readonly ahead: Ahead
  /** Whether it is written as nothing but a pattern is: by a call such as `path(…)`, or a router's `urls`. */
  readonly isRouted: boolean
}

const PATTERNS_NAME = "urlpatterns"

/** The lists of URL patterns a module holds, each with what is added to it later. */
export function urlPatternsOf(file: PythonFile): UrlPatterns {
  const held = new Map<string, Pattern[]>()
  for (const [name, given] of givenIn(file)) {
    const patterns = given.flatMap(({ value }) => patternsIn(value, ROOT, file))
    // A list that names other values alone may hold anything.
    if (name === PATTERNS_NAME || patterns.some(({ isRouted }) => isRouted)) {
      held.set(name, patterns)
    }
  }
  return held
}

const ROOT = "/"

/** Every pattern a value holds under `prefix`, whichever way the lists it adds up are written. */
function patternsIn(value: Node, prefix: string, file: PythonFile): Pattern[] {
  const patterns: Pattern[] = []
  const unread = new Unread([{ node: value, prefix }])
  for (const { node: written, prefix: under } of unread) {
    const node = throughParentheses(written)
    const within = (nodes: readonly Node[]) =>
      unread.add(nodes.map((inner) => ({ node: inner, prefix: under })))
    switch (node.type) {
      case "list":
      case "tuple":
      case "list_splat":
      case "binary_operator":
        within(writtenChildren(node))
        break
      case "identifier":
      case "attribute": {
        const routes = mountsOf(node, under, file)
        const router = routerWhoseUrls(node)
        const isRouted = router !== null && isRouter(router, file)
        if (routes.length > 0)
          patterns.push({ path: under, routes, ahead: NOTHING_AHEAD, isRouted })
        break
      }
      case "call": {
        const kind = exportedName(referredName(node) ?? "", file)
        const args = argumentsOf(node)
        if (kind === "i18n_patterns") {
          const inner = joined(under, "/{language}")
          unread.add(args.positional.map((each) => ({ node: each, prefix: inner })))
        } else if (kind === "format_suffix_patterns") within(args.positional.slice(0, 1))
        else if (kind === "path" || kind === "re_path" || kind === "url") {
          const view = argumentOf(args, "view", 1)
          if (view === null) break
          const included = includedIn(view, file)
          const path = pathWritten(kind, args, included === null, file)
          const at = path === null ? null : joined(under, path)
          if (included?.type === "list" || included?.type === "tuple") {
            if (at !== null) unread.add([{ node: included, prefix: at }])
          } else patterns.push(patternOf(view, included, at, file))
        }
        break
      }
    }
  }
  return patterns
}

const joined = (prefix: string, path: string): string =>
  path.startsWith("*") ? path : `${prefix}/${path}`

function pathWritten(
  kind: "path" | "re_path" | "url",
  args: CallArguments,
  isWhole: boolean,
  file: PythonFile,
): string | null {
  const route = argumentOf(args, kind === "path" ? "route" : "regex", 0)
  if (route === null) return null
  if (kind === "path") {
    return pathOf([ROOT, ...textPieces(route, file)], angledSegment)
  }
  const pattern = wholeText(route, file)
  return pattern === null ? null : regexPath(pattern, isWhole)
}

/** What an `include(…)` takes in, past the application name beside it; null for a view. */
function includedIn(view: Node, file: PythonFile): Node | null {
  if (view.type !== "call" || exportedName(referredName(view) ?? "", file) !== "include")
    return null
  const included = argumentOf(argumentsOf(view), "arg", 0)
  if (included?.type !== "tuple") return included
  const [first, second] = writtenChildren(included).map(throughParentheses)
  // `include((patterns, "blog"))` names the application the patterns are of.
  return first !== undefined && second?.type === "string" ? first : included
}

function patternOf(
  view: Node,
  included: Node | null,
  path: string | null,
  file: PythonFile,
): Pattern {
  if (included !== null) {
    const routes = path === null ? [] : mountsOf(included, path, file)
    return { path, routes, ahead: NOTHING_AHEAD, isRouted: true }
  }
  const { answers, ahead } = viewIn(view, file)
  return {
    path,
    routes: path === null ? [] : answers.map((answer) => ({ ...answer, path })),
    ahead,
    isRouted: true,
  }
}

const URLS = ".urls"

/** The name of what an expression reads the `urls` of, as a router's are; null for any other. */
function routerWhoseUrls(node: Node): string | null {
  const written = dottedName(node)
  return written?.endsWith(URLS) === true ? written.slice(0, -URLS.length) : null
}

/**
 * What includes the patterns a value names under a path: a module's, a list's or a router's. What an
 * imported name is, the file does not say, so each it can be is mounted, and one that is not there
 * mounts nothing.
 */
function mountsOf(included: Node, path: string, file: PythonFile): RouteDeclaration[] {
  const mount = { kind: "mount", protocol: "http", path } as const
  const module = wholeText(included, file)
  if (module !== null) return [{ ...mount, module, name: PATTERNS_NAME }]
  const written = dottedName(included)
  if (written === null) return []
  const router = routerWhoseUrls(included)
  // The admin's own URLs are the models' it holds, which no list names.
  if (router !== null && exportedName(router, file) !== null) return []
  const names = [
    written,
    ...(router === null ? [] : [router]),
    ...(isImported(file, written) ? [`${written}.${PATTERNS_NAME}`] : []),
  ]
  return names.map((name) => ({ ...mount, name }))
}

type Answer = Omit<Extract<RouteDeclaration, { kind: "endpoint"; protocol: "http" }>, "path">

const ANSWERED = { kind: "endpoint", protocol: "http" } as const
const ANY = "*"

/** What answers a pattern, and what wraps it there: `login_required(views.home)`. */
function viewIn(
  written: Node,
  file: PythonFile,
): { readonly answers: readonly Answer[]; readonly ahead: Ahead } {
  const { view, wrappers } = unwrapped(written, file)
  const ahead = aheadBy(wrappers, file)
  const name = referredName(view)
  if (view.type === "call") {
    // A consumer of Channels answers a socket, not a request.
    if (name?.endsWith(".as_asgi") === true) return { answers: [], ahead: NOTHING_AHEAD }
    if (name?.endsWith(AS_VIEW) === true) {
      return {
        answers: classAnswers(name.slice(0, -AS_VIEW.length), argumentsOf(view), file),
        ahead,
      }
    }
  } else if (name?.endsWith(URLS) === true && exportedName(name, file) !== null) {
    return { answers: [], ahead }
  }
  return {
    answers: [{ ...ANSWERED, method: ANY, ...(name === null ? {} : { handler: name }) }],
    ahead,
  }
}

const AS_VIEW = ".as_view"

/** What `X.as_view(…)` answers: the actions it maps methods to, or whatever the class does. */
function classAnswers(viewed: string, args: CallArguments, file: PythonFile): Answer[] {
  const mapped = argumentOf(args, "actions", 0)
  const actions = mapped?.type === "dictionary" ? actionsMapped(mapped, file) : null
  if (actions !== null) {
    return actions.map(({ method, action }) => ({
      ...ANSWERED,
      method,
      handler: `${viewed}.${action}`,
    }))
  }
  const exported = exportedName(viewed, file)
  const methods = exported === null ? [] : methodsProvided(exported)
  if (methods.length > 0) return methods.map((method) => ({ ...ANSWERED, method }))
  return [{ ...ANSWERED, method: ANY, ...(exported === null ? { handler: viewed } : {}) }]
}

function actionsMapped(
  mapped: Node,
  file: PythonFile,
): { readonly method: string; readonly action: string }[] | null {
  const pairs = writtenChildren(mapped).map((pair) => {
    const [key, value] = [pair.childForFieldName("key"), pair.childForFieldName("value")]
    const method = key === null ? null : wholeText(key, file)?.toUpperCase()
    const action = value === null ? null : wholeText(value, file)
    return typeof method === "string" && typeof action === "string" ? { method, action } : null
  })
  return pairs.every((pair) => pair !== null) ? pairs : null
}

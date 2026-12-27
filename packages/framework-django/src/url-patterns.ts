import {
  aheadBy,
  angledSegment,
  argumentOf,
  argumentsOf,
  assignmentOf,
  type CallArguments,
  dottedName,
  importedName,
  type Node,
  type PythonFile,
  referredName,
  statementsRunBy,
  textPieces,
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
import { exportedName, lastSegment } from "./names"
import { regexPath } from "./regex-paths"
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
}

const PATTERNS_NAME = "urlpatterns"

/** The lists of URL patterns a module holds, each with what is added to it later. */
export function urlPatternsOf(file: PythonFile): UrlPatterns {
  const held = new Map<string, Pattern[]>()
  for (const { statement } of statementsRunBy(file.module, file)) {
    const added = assignmentOf(statement) ?? additionOf(statement)
    if (added === null) continue
    const patterns = patternsIn(added.value, ROOT, file)
    if (patterns.length === 0 && added.target !== PATTERNS_NAME) continue
    held.set(added.target, [...(held.get(added.target) ?? []), ...patterns])
  }
  return held
}

const ROOT = "/"

/** What `name += value`, `name.append(value)` or `name.extend(value)` adds. */
function additionOf(statement: Node): { readonly target: string; readonly value: Node } | null {
  const [written] = writtenChildren(statement)
  if (written?.type === "augmented_assignment") {
    const left = written.childForFieldName("left")
    const value = written.childForFieldName("right")
    const target = left === null ? null : dottedName(left)
    return target === null || value === null ? null : { target, value: throughParentheses(value) }
  }
  if (written?.type !== "call") return null
  const called = referredName(written)
  const [value] = argumentsOf(written).positional
  if (called === null || value === undefined || !/\.(?:append|extend)$/.test(called)) return null
  return { target: called.slice(0, called.lastIndexOf(".")), value }
}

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
        const mounted = mountOf(node, file)
        if (mounted !== null)
          patterns.push({ path: under, routes: [mounted(under)], ahead: NOTHING_AHEAD })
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
    const mounted = mountOf(included, file)
    const routes = path === null || mounted === null ? [] : [mounted(path)]
    return { path, routes, ahead: NOTHING_AHEAD }
  }
  const { answers, ahead } = viewIn(view, file)
  return {
    path,
    routes: path === null ? [] : answers.map((answer) => ({ ...answer, path })),
    ahead,
  }
}

/** What includes the patterns a value names: a module's, a list's or a router's. */
function mountOf(included: Node, file: PythonFile): ((path: string) => RouteDeclaration) | null {
  const mount = { kind: "mount", protocol: "http" } as const
  const module = wholeText(included, file)
  if (module !== null) return (path) => ({ ...mount, path, module, name: PATTERNS_NAME })
  const written = dottedName(included)
  if (written === null) return null
  if (written.endsWith(".urls")) {
    const router = written.slice(0, -".urls".length)
    // The admin's own URLs are the models' it holds, which no list names.
    return exportedName(router, file) === null ? (path) => ({ ...mount, path, name: router }) : null
  }
  const imported = importedName(file.imports, written)
  const isList = imported === null || /patterns$/i.test(lastSegment(imported))
  const name = isList ? written : `${written}.${PATTERNS_NAME}`
  return (path) => ({ ...mount, path, name })
}

type Answer = Omit<Extract<RouteDeclaration, { kind: "endpoint"; protocol: "http" }>, "path">

const ANSWERED = { kind: "endpoint", protocol: "http" } as const
const ANY = "*"

/** What answers a pattern, and what wraps it there: `login_required(views.home)`. */
function viewIn(
  view: Node,
  file: PythonFile,
): { readonly answers: readonly Answer[]; readonly ahead: Ahead } {
  const wrappers: Node[] = []
  let node = view
  for (;;) {
    if (node.type !== "call") return { answers: answersOf(node, file), ahead: aheadBy(wrappers) }
    const called = referredName(node)
    const args = argumentsOf(node)
    // A consumer of Channels answers a socket, not a request.
    if (called?.endsWith(".as_asgi") === true) return { answers: [], ahead: NOTHING_AHEAD }
    if (called?.endsWith(AS_VIEW) === true) {
      const answers = classAnswers(called.slice(0, -AS_VIEW.length), args, file)
      return { answers, ahead: aheadBy(wrappers) }
    }
    const wrapper = node.childForFieldName("function")
    const [wrapped] = args.positional
    if (wrapper === null || wrapped === undefined) {
      return { answers: [{ ...ANSWERED, method: ANY }], ahead: aheadBy(wrappers) }
    }
    wrappers.push(wrapper)
    node = wrapped
  }
}

const AS_VIEW = ".as_view"

function answersOf(view: Node, file: PythonFile): Answer[] {
  const handler = dottedName(view)
  if (handler?.endsWith(".urls") === true && exportedName(handler, file) !== null) return []
  return [{ ...ANSWERED, method: ANY, ...(handler === null ? {} : { handler }) }]
}

/** What `X.as_view(…)` answers: the actions it maps methods to, or whatever the class does. */
function classAnswers(viewed: string, args: CallArguments, file: PythonFile): Answer[] {
  const [mapped] = args.positional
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

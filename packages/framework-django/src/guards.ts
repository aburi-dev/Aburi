import {
  aheadBy,
  aheadFrom,
  argumentsOf,
  type Declared,
  entriesOf,
  type Lineage,
  type Node,
  namedAhead,
  type PythonFile,
  type Runs,
  referredName,
} from "@aburi/python-support"
import { type Ahead, joinAhead, NOTHING_AHEAD } from "@aburi/tree-sitter-support"
import { exportedName, lastSegment } from "./names"

/** What a view lists its guards under, in the order REST framework runs them, and what it runs of each. */
const GUARD_LISTS: ReadonlyMap<string, Runs> = new Map([
  ["authentication_classes", { ofClass: ["authenticate"] }],
  ["permission_classes", { ofClass: ["has_permission"] }],
  ["throttle_classes", { ofClass: ["allow_request"] }],
])

const NO_GUARD: ReadonlySet<string> = new Set([
  "action",
  "api_view",
  "content_negotiation_class",
  "metadata_class",
  "parser_classes",
  "renderer_classes",
  "schema",
  "versioning_class",
])

/** The guards a class lists, `among` holding those a method lists in their place. */
export function listedGuards(lineage: Lineage, among: ReadonlyMap<string, Declared>): Ahead {
  return joinAhead(
    [...GUARD_LISTS].map(([name, runs]) => {
      const listed = among.get(name) ?? lineage.attribute(name)
      return listed === null
        ? NOTHING_AHEAD
        : aheadFrom(listed.file, lineage.file, listedAhead(listed, runs))
    }),
  )
}

function listedAhead({ value, file }: Declared, runs: Runs): Ahead {
  const entries = entriesOf(value, file)
  return entries === null ? namedAhead(value) : aheadBy(entries, file, runs)
}

/** What a view's decorators run ahead of it: each by its text, or the guards one of them lists. */
export function decoratingAhead(decorators: readonly Node[], file: PythonFile): Ahead {
  return joinAhead(
    decorators.map((decorator) => {
      const called = referredName(decorator) ?? ""
      const name = exportedName(called, file)
      if (name === null) return isMapping(called) ? NOTHING_AHEAD : aheadBy([decorator], file)
      if (NO_GUARD.has(name) || isMethodDecorator(name)) return NOTHING_AHEAD
      const [listed] = decorator.type === "call" ? argumentsOf(decorator).positional : []
      if (listed === undefined) return aheadBy([decorator], file)
      const runs = GUARD_LISTS.get(name)
      if (runs !== undefined) return listedAhead({ value: listed, file }, runs)
      // `method_decorator(login_required)` makes a function's decorator one of a method.
      return name === "method_decorator"
        ? decoratingAhead(decoratorsIn(listed, file), file)
        : aheadBy([decorator], file)
    }),
  )
}

export function decoratorsIn(listed: Node, file: PythonFile): readonly Node[] {
  return entriesOf(listed, file) ?? [listed]
}

const METHOD_DECORATORS: ReadonlyMap<string, readonly string[]> = new Map([
  ["require_GET", ["GET"]],
  ["require_POST", ["POST"]],
  ["require_safe", ["GET", "HEAD"]],
])

/** By the decorator that is handed a list of methods, the parameter it takes the list as. */
const LISTS_METHODS: ReadonlyMap<string, string> = new Map([
  ["api_view", "http_method_names"],
  ["require_http_methods", "request_method_list"],
])

export function isMethodDecorator(name: string): boolean {
  return METHOD_DECORATORS.has(name) || LISTS_METHODS.has(name)
}

/** The methods a decorator of a function view limits it to: a list of them, or those it is for. */
export function methodsLimitedTo(
  name: string,
):
  | { readonly kind: "listed"; readonly parameter: string }
  | { readonly kind: "own"; readonly methods: readonly string[] }
  | null {
  const own = METHOD_DECORATORS.get(name)
  if (own !== undefined) return { kind: "own", methods: own }
  const parameter = LISTS_METHODS.get(name)
  return parameter === undefined ? null : { kind: "listed", parameter }
}

// `@set_password.mapping.delete` routes another method of an action, and runs nothing ahead of it.
function isMapping(called: string): boolean {
  return lastSegment(called.slice(0, Math.max(called.lastIndexOf("."), 0))) === "mapping"
}

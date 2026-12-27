import {
  aheadBy,
  argumentsOf,
  type Declared,
  entriesOf,
  type Node,
  namedAhead,
  type PythonFile,
  referredName,
} from "@aburi/python-support"
import { type Ahead, joinAhead, NOTHING_AHEAD } from "@aburi/tree-sitter-support"
import { exportedName, lastSegment } from "./names"

/** What a view lists its guards under, in the order REST framework runs them. */
const GUARD_LISTS: readonly string[] = [
  "authentication_classes",
  "permission_classes",
  "throttle_classes",
]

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
export function listedGuards(
  attribute: (name: string) => Declared | null,
  among: ReadonlyMap<string, Declared> = new Map(),
): Ahead {
  return joinAhead(
    GUARD_LISTS.map((name) => {
      const listed = among.get(name) ?? attribute(name)
      return listed === null ? NOTHING_AHEAD : listedAhead(listed)
    }),
  )
}

function listedAhead({ value, file }: Declared): Ahead {
  const entries = entriesOf(value, file)
  return entries === null ? namedAhead(value) : aheadBy(entries)
}

/** What a view's decorators run ahead of it: each by its text, or the guards one of them lists. */
export function decoratingAhead(decorators: readonly Node[], file: PythonFile): Ahead {
  return joinAhead(
    decorators.map((decorator) => {
      const called = referredName(decorator) ?? ""
      const name = exportedName(called, file)
      if (name === null) return isMapping(called) ? NOTHING_AHEAD : aheadBy([decorator])
      if (NO_GUARD.has(name) || isMethodDecorator(name)) return NOTHING_AHEAD
      const [listed] = decorator.type === "call" ? argumentsOf(decorator).positional : []
      if (listed === undefined) return aheadBy([decorator])
      if (GUARD_LISTS.includes(name)) return listedAhead({ value: listed, file })
      // `method_decorator(login_required)` makes a function's decorator one of a method.
      return name === "method_decorator"
        ? decoratingAhead(decoratorsIn(listed, file), file)
        : aheadBy([decorator])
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

const LISTS_METHODS: ReadonlySet<string> = new Set(["api_view", "require_http_methods"])

export function isMethodDecorator(name: string): boolean {
  return METHOD_DECORATORS.has(name) || LISTS_METHODS.has(name)
}

/** The methods a decorator of a function view limits it to: a list of them, or those it is for. */
export function methodsLimitedTo(
  name: string,
):
  | { readonly kind: "listed" }
  | { readonly kind: "own"; readonly methods: readonly string[] }
  | null {
  const own = METHOD_DECORATORS.get(name)
  if (own !== undefined) return { kind: "own", methods: own }
  return LISTS_METHODS.has(name) ? { kind: "listed" } : null
}

// `@set_password.mapping.delete` routes another method of an action, and runs nothing ahead of it.
function isMapping(called: string): boolean {
  return lastSegment(called.slice(0, Math.max(called.lastIndexOf("."), 0))) === "mapping"
}

import {
  aheadBy,
  type ClassView,
  type ClassViewFramework,
  decoratorsAbove,
  entriesOf,
  type Lineage,
  methodsIn,
  namedAhead,
  type ServedAt,
} from "@aburi/python-support"
import { type Ahead, joinAhead, NOTHING_AHEAD } from "@aburi/tree-sitter-support"
import { FLASK_PREFIX } from "./ext-kinds"

const VIEWS: ReadonlyMap<string, "methods" | "dispatch"> = new Map([
  ["MethodView", "methods"],
  ["View", "dispatch"],
])

const FLASK: ReadonlySet<string> = new Set(["flask"])

const HTTP_METHODS: ReadonlySet<string> = new Set([
  "get",
  "post",
  "head",
  "options",
  "delete",
  "put",
  "trace",
  "patch",
])

const NOTHING_PROVIDED: ReadonlyMap<string, readonly ServedAt[]> = new Map()

/** How Flask answers a request with an instance of a class. */
export const FLASK_VIEWS: ClassViewFramework = {
  prefix: FLASK_PREFIX,
  viewOf,
}

function viewOf(lineage: Lineage): ClassView | null {
  for (const base of lineage.inheritedFrom(FLASK)) {
    const answersBy = VIEWS.get(base)
    if (answersBy === undefined) continue
    return {
      role: "view",
      evidence: base,
      serves:
        answersBy === "methods"
          ? (method) =>
              HTTP_METHODS.has(method) ? [{ method: method.toUpperCase(), path: "/" }] : []
          : (method) => (method === "dispatch_request" ? dispatched(lineage) : []),
      provided: NOTHING_PROVIDED,
      aheadOf: (_, definition) =>
        joinAhead([
          decorating(lineage),
          definition === null ? NOTHING_AHEAD : aheadBy(decoratorsAbove(definition)),
        ]),
    }
  }
  return null
}

/** What a view that takes every request itself is registered for: its `methods`, or `GET`. */
function dispatched(lineage: Lineage): ServedAt[] {
  const listed = lineage.attribute("methods")
  const methods = listed === null ? ["GET"] : methodsIn(listed.value, listed.file)
  return methods.map((method) => ({ method, path: "/" }))
}

/** What a class's `decorators` wrap its view in, the last of them outermost. */
function decorating(lineage: Lineage): Ahead {
  const listed = lineage.attribute("decorators")
  if (listed === null) return NOTHING_AHEAD
  const entries = entriesOf(listed.value, listed.file)
  return entries === null ? namedAhead(listed.value) : aheadBy(entries.toReversed())
}

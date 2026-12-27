import {
  aheadFrom,
  argumentOf,
  argumentsOf,
  type CallArguments,
  type ClassView,
  type ClassViewFramework,
  type Declared,
  decoratorsAbove,
  type Lineage,
  methodsIn,
  type Node,
  type PythonFile,
  referredName,
  type ServedAt,
  wholeText,
} from "@aburi/python-support"
import { type Ahead, joinAhead, NOTHING_AHEAD } from "@aburi/tree-sitter-support"
import { DJANGO_PREFIX } from "./ext-kinds"
import { decoratingAhead, decoratorsIn, listedGuards } from "./guards"
import { exportedName, PACKAGES } from "./names"
import { regexPath } from "./regex-paths"
import { ACTIONS, knownBases } from "./view-classes"

const HTTP_METHODS: ReadonlySet<string> = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "options",
  "trace",
])

/** The bases of Django's that guard whatever a class answers. */
const GUARD_MIXINS: ReadonlySet<string> = new Set([
  "AccessMixin",
  "LoginRequiredMixin",
  "PermissionRequiredMixin",
  "UserPassesTestMixin",
])

/** How Django and REST framework answer a request with an instance of a class. */
export const DJANGO_VIEWS: ClassViewFramework = { prefix: DJANGO_PREFIX, viewOf }

function viewOf(lineage: Lineage): ClassView | null {
  const inherited = lineage.inheritedFrom(PACKAGES)
  const known = knownBases(inherited)
  if (known === null) return null
  const isAllowed = allowedBy(lineage)
  const guards = inherited.filter((name) => GUARD_MIXINS.has(name))
  const answersByMethod =
    known.provided.size > 0 || [...lineage.methodNames].some((name) => HTTP_METHODS.has(name))
  const allowed = (served: readonly ServedAt[]) => served.filter(({ method }) => isAllowed(method))
  return {
    role: known.role,
    evidence: known.evidence,
    provided: new Map(
      [...known.provided].flatMap(([method, served]) => {
        const kept = allowed(served)
        return kept.length === 0 ? [] : [[method, kept] as const]
      }),
    ),
    serves(method, definition) {
      if (known.role === "view") {
        if (method === DISPATCH && !answersByMethod) return [{ method: "*", path: "/" }]
        return HTTP_METHODS.has(method)
          ? allowed([{ method: method.toUpperCase(), path: "/" }])
          : []
      }
      const action = ACTIONS.get(method)
      return allowed(action === undefined ? extraAction(definition, lineage) : [action])
    },
    aheadOf(method, definition) {
      const { file } = lineage
      const decorators = definition === null ? [] : decoratorsAbove(definition)
      return joinAhead([
        // A decorator of `dispatch` wraps the one the mixins define.
        dispatchGuards(method, lineage),
        { names: guards, calls: [] },
        listedGuards(lineage, given(decorators, file, lineage)),
        decoratingAhead(decorators, file),
      ])
    },
  }
}

const fileOf = (method: string, lineage: Lineage): PythonFile | null =>
  lineage.method(method)?.file ?? null

/** What a class's `http_method_names` leaves out of what it answers. */
function allowedBy(lineage: Lineage): (method: string) => boolean {
  const listed = lineage.attribute("http_method_names")
  if (listed === null) return () => true
  const methods = new Set(methodsIn(listed.value, listed.file))
  return (method) => methods.has("*") || methods.has(method)
}

/** The method Django hands every request of a class to, which hands it on to the one it names. */
const DISPATCH = "dispatch"

/**
 * What runs ahead of one of a class's methods with the `dispatch` every request goes through: each
 * `@method_decorator(guard, name="dispatch")` above the class, and what decorates its own.
 */
function dispatchGuards(method: string, lineage: Lineage): Ahead {
  const written = method === DISPATCH ? null : lineage.method(DISPATCH)
  return joinAhead([
    ...namedGuards(method, lineage),
    written === null
      ? NOTHING_AHEAD
      : aheadFrom(
          written.file,
          lineage.file,
          decoratingAhead(decoratorsAbove(written.value), written.file),
        ),
  ])
}

/** What each `@method_decorator(guard, name=…)` above a class or a base of it wraps the method in. */
function namedGuards(method: string, lineage: Lineage): Ahead[] {
  return lineage.classes.flatMap(({ value, file }) =>
    decoratorsAbove(value).map((decorator) => {
      if (decorator.type !== "call") return NOTHING_AHEAD
      if (exportedName(referredName(decorator) ?? "", file) !== "method_decorator") {
        return NOTHING_AHEAD
      }
      const args = argumentsOf(decorator)
      const guard = argumentOf(args, "decorator", 0)
      const name = argumentOf(args, "name", 1)
      const wraps = name === null ? null : wholeText(name, file)
      return guard !== null && (wraps === DISPATCH || wraps === method)
        ? aheadFrom(file, lineage.file, decoratingAhead(decoratorsIn(guard, file), file))
        : NOTHING_AHEAD
    }),
  )
}

/** The `@action(…)` above a method of a viewset, whose keywords stand in for the class's attributes. */
function actionAbove(decorators: readonly Node[], file: PythonFile): CallArguments | null {
  const decorator = decorators.find(
    (each) => each.type === "call" && exportedName(referredName(each) ?? "", file) === "action",
  )
  return decorator === undefined ? null : argumentsOf(decorator)
}

/** What the action a method is, or adds a method to, lists in place of its class. */
function given(
  decorators: readonly Node[],
  file: PythonFile,
  lineage: Lineage,
): ReadonlyMap<string, Declared> {
  const own = actionAbove(decorators, file)
  const [action = null] =
    own === null
      ? decorators.flatMap((each) => mappedBy(each, lineage) ?? [])
      : [{ args: own, file }]
  return new Map(
    [...(action?.args.keywords ?? [])].map(([name, value]) => [
      name,
      { value, file: action?.file ?? file },
    ]),
  )
}

/** The action `@<action>.mapping.<method>` answers another method of, as its own decorator says it. */
interface MappedAction {
  readonly name: string
  readonly method: string
  readonly args: CallArguments
  readonly file: PythonFile
}

function mappedBy(decorator: Node, lineage: Lineage): MappedAction | null {
  const [name, mapping, method, ...more] = referredName(decorator)?.split(".") ?? []
  if (name === undefined || mapping !== "mapping" || method === undefined) return null
  const to = more.length > 0 ? null : lineage.method(name)
  const args = to === null ? null : actionAbove(decoratorsAbove(to.value), to.file)
  return to === null || args === null
    ? null
    : { name, method: method.toUpperCase(), args, file: to.file }
}

/** Where a router serves a method `@action` marks, or `@<action>.mapping.<method>` adds to one. */
function extraAction(definition: Node, lineage: Lineage): readonly ServedAt[] {
  const name = definition.childForFieldName("name")?.text ?? ""
  const file = fileOf(name, lineage)
  if (file === null) return []
  const decorators = decoratorsAbove(definition)
  const action = actionAbove(decorators, file)
  if (action !== null) {
    const path = actionPath(name, action, file)
    const listed = argumentOf(action, "methods", 0)
    const methods = listed === null ? ["GET"] : methodsIn(listed, file)
    return path === null ? [] : methods.map((method) => ({ method, path }))
  }
  return decorators.flatMap((decorator) => {
    const mapped = mappedBy(decorator, lineage)
    const path = mapped === null ? null : actionPath(mapped.name, mapped.args, mapped.file)
    return mapped === null || path === null ? [] : [{ method: mapped.method, path }]
  })
}

function actionPath(name: string, action: CallArguments, file: PythonFile): string | null {
  const written = argumentOf(action, "url_path")
  const pattern = written === null ? name : wholeText(written, file)
  const path = pattern === null ? null : regexPath(`^${pattern}$`, true)
  if (path === null) return null
  return argumentOf(action, "detail", 1)?.type === "true" ? `/{pk}${path}` : path
}

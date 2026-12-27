import {
  argumentOf,
  argumentsOf,
  classNamed,
  dottedName,
  givenIn,
  importedName,
  lineageOf,
  type Node,
  type PythonFile,
  referredName,
  statementsRunBy,
  wholeText,
} from "@aburi/python-support"
import { writtenChildren } from "@aburi/tree-sitter-support"
import type { ExtKind, RouteDeclaration, SymbolClassification } from "@aburi/types"
import { DJANGO_PREFIX } from "./ext-kinds"
import { exportedName, lastSegment, PACKAGES } from "./names"
import { regexPath } from "./regex-paths"

/** The routers of REST framework, and what a workspace's own inherit from. */
const ROUTERS: ReadonlySet<string> = new Set(["BaseRouter", "DefaultRouter", "SimpleRouter"])

/** Reads a variable bound to a router, whose viewsets are served wherever its `urls` are included. */
export function routerSymbol(name: string, file: PythonFile): SymbolClassification | null {
  const kind = routerHeld(name, file)
  if (kind === null) return null
  const extKind = `${DJANGO_PREFIX}:router` as ExtKind
  return {
    extKind,
    derivedBy: `${extKind}:${kind}`,
    confidence: "high",
    routes: [{ kind: "scope", protocol: "http" }],
  }
}

/** The class of the router a name holds, whichever way the module chooses it; null for none. */
function routerHeld(name: string, file: PythonFile): string | null {
  const given = givenIn(file).get(name) ?? []
  return given.map(({ value }) => routerMade(value, file)).find((kind) => kind !== null) ?? null
}

function routerMade(made: Node, file: PythonFile): string | null {
  const called = made.type === "call" ? referredName(made) : null
  if (called === null) return null
  const exported = exportedName(called, file)
  if (exported !== null) return ROUTERS.has(exported) ? exported : null
  const declared = classNamed(called, file)
  if (declared === null) return null
  const inherited = lineageOf(declared.value, declared.file).inheritedFrom(PACKAGES)
  return inherited.find((name) => ROUTERS.has(name)) ?? null
}

/** Reads a module's own statements, for the viewsets they register on a router. */
export function registrarSymbol(file: PythonFile): SymbolClassification | null {
  const evidence = new Set<string>()
  const routes: RouteDeclaration[] = []
  for (const { statement } of statementsRunBy(file.module, file)) {
    const [call] = statement.type === "expression_statement" ? writtenChildren(statement) : []
    const called = call?.type === "call" ? referredName(call) : null
    if (call === undefined || called === null) continue
    const registered = registeredBy(called, call, file)
    if (registered === null) continue
    evidence.add(called)
    routes.push(...registered)
  }
  if (evidence.size === 0) return null
  const extKind = `${DJANGO_PREFIX}:registrar` as ExtKind
  return {
    extKind,
    derivedBy: [...evidence].map((called) => `${extKind}:${called}`).join(";"),
    confidence: "high",
    ...(routes.length === 0 ? {} : { routes }),
  }
}

const REGISTER = ".register"
const EXTEND = ".registry.extend"
const REGISTRY = ".registry"

/** What `router.register(prefix, viewset)`, or `router.registry.extend(other.registry)`, serves. */
function registeredBy(called: string, call: Node, file: PythonFile): RouteDeclaration[] | null {
  const args = argumentsOf(call)
  if (called.endsWith(EXTEND)) {
    const on = called.slice(0, -EXTEND.length)
    const [taken] = args.positional
    const from = taken === undefined ? null : dottedName(taken)
    if (!isRouter(on, file) || from?.endsWith(REGISTRY) !== true) return null
    return [{ ...MOUNT, on, path: "/", name: from.slice(0, -REGISTRY.length) }]
  }
  if (!called.endsWith(REGISTER)) return null
  const on = called.slice(0, -REGISTER.length)
  const [prefix, viewset] = [argumentOf(args, "prefix", 0), argumentOf(args, "viewset", 1)]
  if (!isRouter(on, file) || prefix === null || viewset === null) return null
  const pattern = wholeText(prefix, file)
  const path = pattern === null ? null : regexPath(`^${pattern}$`, true)
  const name = dottedName(viewset)
  return path === null || name === null
    ? []
    : [{ kind: "endpoint", protocol: "http", method: "*", on, path, handler: name }]
}

const MOUNT = { kind: "mount", protocol: "http" } as const

/** Whether a name is a router the module makes, or one it imports under a name that says so. */
export function isRouter(name: string, file: PythonFile): boolean {
  if (name.includes(".")) return false
  if (givenIn(file).has(name)) return routerHeld(name, file) !== null
  const imported = importedName(file.imports, name)
  return imported !== null && /router$/i.test(lastSegment(imported))
}

import {
  asPythonNode,
  classViewClassifier,
  importsModule,
  joinAhead,
  type PythonFile,
  pythonFileOf,
  spelledPath,
} from "@aburi/python-support"
import type {
  ExtKind,
  FrameworkClassifyContext,
  ImportEdge,
  OpaqueAstNode,
  RouteDeclaration,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { DJANGO_VIEWS } from "./class-views"
import { DJANGO_PREFIX } from "./ext-kinds"
import { functionView } from "./function-views"
import { PACKAGES } from "./names"
import { registrarSymbol, routerSymbol } from "./routers"
import { settingSymbol } from "./settings"
import { type UrlPatterns, urlPatternsOf } from "./url-patterns"

const classifyClassView = classViewClassifier(DJANGO_VIEWS)

/** Reads a Symbol as Django and REST framework serve requests with it. */
export function classifyDjangoSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const node = asPythonNode(symbol.fullNode)
  if (node === null) return null
  const isWrittenAgainst = isWrittenAgainstDjango(ctx.imports)
  switch (symbol.kind) {
    case "const":
    case "variable": {
      const file = pythonFileOf(ctx, node)
      // A settings module imports nothing of Django's.
      const setting = settingSymbol(symbol.name, file)
      if (setting !== null || !isWrittenAgainst) return setting
      return urlconfSymbol(symbol.name, patternsOf(file)) ?? routerSymbol(symbol.name, file)
    }
    case "module":
      return isWrittenAgainst ? registrarSymbol(pythonFileOf(ctx, node)) : null
    case "function":
      return isWrittenAgainst ? functionView(node, pythonFileOf(ctx, node)) : null
    case "class":
    case "method":
      return classifyClassView(symbol, ctx)
    default:
      return null
  }
}

export function isWrittenAgainstDjango(imports: readonly ImportEdge[]): boolean {
  return [...PACKAGES].some((name) => importsModule(imports, name))
}

const read = new WeakMap<PythonFile, UrlPatterns>()

function patternsOf(file: PythonFile): UrlPatterns {
  let patterns = read.get(file)
  if (patterns === undefined) {
    patterns = urlPatternsOf(file)
    read.set(file, patterns)
  }
  return patterns
}

/** A list of URL patterns: what it routes to, and what wraps a view where a pattern names it. */
function urlconfSymbol(name: string, held: UrlPatterns): SymbolClassification | null {
  const patterns = held.get(name)
  if (patterns === undefined) return null
  const wrapping = joinAhead(
    patterns.map(({ path, ahead }) => ({
      names: ahead.names.map(
        (wrapper) => `${JSON.stringify(`all ${spelledPath(path)}`)} ${wrapper}`,
      ),
      calls: ahead.calls,
    })),
  )
  const extKind = `${DJANGO_PREFIX}:urlconf` as ExtKind
  const scope: RouteDeclaration = { kind: "scope", protocol: "http" }
  return {
    extKind,
    derivedBy: `${extKind}:${name}`,
    confidence: "high",
    ...(wrapping.names.length === 0 ? {} : { middleware: wrapping.names }),
    ...(wrapping.calls.length === 0 ? {} : { calls: wrapping.calls }),
    routes: [scope, ...patterns.flatMap(({ routes }) => routes)],
  }
}

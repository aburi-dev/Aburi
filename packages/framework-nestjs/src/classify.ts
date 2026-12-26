import { CoreError } from "@aburi/core"
import type {
  Confidence,
  Decorator,
  FrameworkClassifyContext,
  ImportEdge,
  OpaqueAstNode,
  SymbolCandidate,
  SymbolClassification,
} from "@aburi/types"
import { fileConstantsAround, importsNestjs, injectionsOf, providersOf } from "./container"
import {
  classifyClassDecorator,
  isFromDefiningPackage,
  isMethodBoundaryDecorator,
  methodRoleOf,
  NESTJS_CLASS_DECORATORS,
  NESTJS_DECORATOR_PACKAGES,
  NESTJS_GRAPHQL_OPERATION_DECORATORS,
  NESTJS_HANDLER_DECORATORS,
  NESTJS_HANDLER_HOST_ROLES,
  NESTJS_HTTP_METHOD_DECORATORS,
  NESTJS_METHOD_ROLES,
  NESTJS_PATTERN_DECORATORS,
  NESTJS_TRIGGER_DECORATORS,
  type NestjsClassDecorator,
  type NestjsClassRole,
  type NestjsMethodRole,
} from "./decorators"
import {
  type ImportedBindings,
  type ResolvedDecoratorName,
  readImportedNames,
  resolveDecoratorName,
} from "./imports"
import { NESTJS_DERIVED_BY_PREFIX } from "./manifest"
import { placeOfController, routesOfMethod } from "./routes"

/** One extKind for every way a request reaches a method; a trigger is not reached by one, so it stays unkinded. */
const ROUTE_EXT_KIND = "framework:nestjs:route"

export function classifyNestjsSymbol(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  if (symbol.kind === "constructor") return classifyConstructor(symbol, ctx)
  if (symbol.kind !== "class" && symbol.kind !== "method") return null
  if (symbol.decorators.length === 0) return null

  const names = importedNamesFor(ctx)
  if (symbol.kind === "class") return classifyClass(symbol, names)
  return classifyMethod(symbol, names)
}

// The classification carries what the container hands the constructor and adds no rationale, so
// the Symbol reads as it would without it.
function classifyConstructor(
  symbol: SymbolCandidate<OpaqueAstNode>,
  ctx: FrameworkClassifyContext,
): SymbolClassification | null {
  const parameters = symbol.signature?.inputs ?? []
  if (parameters.length === 0 || !importsNestjs(ctx.imports)) return null
  const injections = injectionsOf(parameters, importedNamesFor(ctx))
  return injections.length === 0 ? null : { derivedBy: "", injections }
}

const importedNamesByFile = new WeakMap<readonly ImportEdge[], ImportedBindings>()

function importedNamesFor(ctx: FrameworkClassifyContext): ImportedBindings {
  const cached = importedNamesByFile.get(ctx.imports)
  if (cached !== undefined) return cached
  const names = readImportedNames(ctx.imports, ctx.file.path)
  importedNamesByFile.set(ctx.imports, names)
  return names
}

function classifyClass(
  symbol: SymbolCandidate<OpaqueAstNode>,
  names: ImportedBindings,
): SymbolClassification | null {
  const boundaries: Record<string, true> = {}
  const handlerKeys: string[] = []
  let hostsHandlers = false
  let winner: NestjsClassDecorator | null = null
  let winning: Decorator | null = null
  let confidence: Confidence = "high"

  for (const decorator of symbol.decorators) {
    const resolved = resolveNestjsDecorator(decorator, symbol.id, names)
    if (resolved === null) continue
    if (NESTJS_HANDLER_DECORATORS.has(resolved.canonical)) {
      handlerKeys.push(boundaryKey(decorator))
      continue
    }
    const hit = NESTJS_CLASS_DECORATORS.get(resolved.canonical)
    if (hit === undefined) continue
    boundaries[boundaryKey(decorator)] = true
    if (NESTJS_HANDLER_HOST_ROLES.has(hit.role)) hostsHandlers = true
    if (winner !== null) continue
    winner = hit
    winning = decorator
    confidence = resolved.confidence
  }
  if (winner === null || winning === null) return null
  if (hostsHandlers) for (const key of handlerKeys) boundaries[key] = true
  const providers =
    winner.role === "module" ? providersOf(winning, fileConstantsAround(symbol.fullNode)) : []
  const routes = placeOfController(symbol, names)

  return {
    extKind: winner.extKind,
    decoratorBoundaries: boundaries,
    // The semantic role, not the identifier: `@Injectable` means "provider".
    derivedBy: `${NESTJS_DERIVED_BY_PREFIX}:${winner.role}`,
    ...confidenceOverride(confidence),
    ...(providers.length === 0 ? {} : { providers }),
    ...(routes.length === 0 ? {} : { routes }),
  }
}

function classifyMethod(
  symbol: SymbolCandidate<OpaqueAstNode>,
  names: ImportedBindings,
): SymbolClassification | null {
  const boundaries: Record<string, true> = {}
  const firstOfRole = new Map<NestjsMethodRole, ResolvedDecoratorName>()

  for (const decorator of symbol.decorators) {
    const resolved = resolveNestjsDecorator(decorator, symbol.id, names)
    if (resolved === null) continue
    const role = methodRoleOf(resolved.canonical)
    if (role === null) continue
    boundaries[boundaryKey(decorator)] = true
    if (!firstOfRole.has(role)) firstOfRole.set(role, resolved)
  }

  for (const role of NESTJS_METHOD_ROLES) {
    const winner = firstOfRole.get(role)
    if (winner === undefined) continue
    const routes = role === "route" ? routesOfMethod(symbol, names) : []
    return {
      ...(role === "route" ? { extKind: ROUTE_EXT_KIND } : {}),
      decoratorBoundaries: boundaries,
      derivedBy: `${NESTJS_DERIVED_BY_PREFIX}:${role}:${winner.canonical}`,
      ...confidenceOverride(winner.confidence),
      ...(routes.length === 0 ? {} : { routes }),
    }
  }
  return null
}

/** `null` for a decorator traced to another framework, or for a name one NestJS package alone gives this meaning when the scan did not trace it there. */
function resolveNestjsDecorator(
  decorator: Decorator,
  symbolId: string,
  names: ImportedBindings,
): ResolvedDecoratorName | null {
  assertDecoratorName(decorator.name, symbolId)
  assertDecoratorQualifier(decorator.qualifier, decorator.name, symbolId)
  const resolved = resolveDecoratorName(decorator, names)
  if (resolved === null) return null
  return isFromDefiningPackage(resolved.canonical, resolved.nestjsPackage) ? resolved : null
}

/** `high` is the documented meaning of an omitted `confidence`, so it is spread as nothing. */
function confidenceOverride(confidence: Confidence): { confidence?: Confidence } {
  return confidence === "high" ? {} : { confidence }
}

function boundaryKey(decorator: Decorator): string {
  const { qualifier } = decorator
  return qualifier === undefined ? decorator.name : `${qualifier}.${decorator.name}`
}

/** An empty decorator name is a language-plugin grammar regression; fail fast rather than let it fall through `Map.get("")`. */
function assertDecoratorName(name: string, symbolId: string): void {
  if (name.length > 0) return
  throw new CoreError(
    `Empty decorator name on Symbol "${symbolId}"; the upstream language plugin produced an unexpected grammar shape and this classifier refuses to silently skip it`,
    { code: "anonymous-symbol-id-attempted", value: symbolId },
  )
}

function assertDecoratorQualifier(
  qualifier: string | undefined,
  name: string,
  symbolId: string,
): void {
  if (qualifier === undefined) return
  if (qualifier.length > 0 && !qualifier.startsWith(".")) return
  throw new CoreError(
    `Decorator "${name}" on Symbol "${symbolId}" carries an unusable qualifier "${qualifier}"; the upstream language plugin produced an unexpected grammar shape and this classifier refuses to silently skip it`,
    { code: "anonymous-symbol-id-attempted", value: symbolId },
  )
}

export {
  classifyClassDecorator,
  isMethodBoundaryDecorator,
  NESTJS_CLASS_DECORATORS,
  NESTJS_DECORATOR_PACKAGES,
  NESTJS_GRAPHQL_OPERATION_DECORATORS,
  NESTJS_HANDLER_DECORATORS,
  NESTJS_HANDLER_HOST_ROLES,
  NESTJS_HTTP_METHOD_DECORATORS,
  NESTJS_PATTERN_DECORATORS,
  NESTJS_TRIGGER_DECORATORS,
  type NestjsClassDecorator,
  type NestjsClassRole,
}

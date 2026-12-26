import {
  assertNonEmptySegments,
  databaseDerivedBy,
  type ImportedReceiver,
  importedReceiverOf,
  importGate,
  isTypeormModule,
  type NonEmptySegments,
  type PackagePath,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  typeormReceiverNamed,
  typeormRoleNamed,
} from "@aburi/plugin-registry/plugin-input"
import { readStatementArgument } from "@aburi/plugin-registry/statements"
import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  ImportEdge,
  PackageReference,
} from "@aburi/types"
import { EFFECTS_TYPEORM_DERIVED_BY_PREFIX, EFFECTS_TYPEORM_PLUGIN_NAME } from "./constants"
import {
  DATA_SOURCE_METHODS,
  type DatabaseEffect,
  ENTITY_METHODS,
  EXECUTE,
  MANAGER_METHODS,
  type MethodEffect,
  QUERY_BUILDER_METHODS,
  QUERY_RUNNER_METHODS,
  RAW_QUERY_METHODS,
  REPOSITORY_METHODS,
} from "./methods"
import {
  continuedBuilderRole,
  exportedChainRole,
  exportedRole,
  isBuilderChain,
  isQueryBuilderRole,
  memberRole,
  producedRole,
  type TypeormRole,
} from "./receivers"

const DERIVED_BY: Readonly<Record<DatabaseEffect, string>> = databaseDerivedBy(
  EFFECTS_TYPEORM_DERIVED_BY_PREFIX,
)

const RAW_QUERY: EffectDecline = { declined: `${EFFECTS_TYPEORM_DERIVED_BY_PREFIX}:raw-query` }

const UNPLACED_QUERY: EffectDecline = {
  declined: `${EFFECTS_TYPEORM_DERIVED_BY_PREFIX}:query-builder`,
}

/**
 * How a receiver was placed. One a type, an import or a value places is TypeORM's on that alone;
 * one a method's name or the receiver's own name places is only where the file reaches TypeORM.
 */
interface Placement {
  readonly role: TypeormRole
  readonly byName: boolean
}

export function classifyTypeormCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | EffectDecline | null {
  const origin: PluginInputOrigin = { plugin: EFFECTS_TYPEORM_PLUGIN_NAME, filePath: ctx.file.path }
  const { segments, last: method } = assertNonEmptySegments(call.target, origin)
  if (call.inNew || segments.length < 2) return null
  const imports = ctx.file.imports
  const placement = placementOf(call, segments, imports, origin)
  if (placement === null) return null
  if (placement.byName && importGate(imports, segments[0], origin, isTypeormModule) === null) {
    return null
  }
  const { role } = placement
  if (RAW_QUERY_METHODS.has(method) && !isQueryBuilderRole(role)) return rawQueryAnswer(call)
  const effect = methodsOf(role).get(method)
  if (effect === undefined) {
    return role === "query" && method === EXECUTE ? UNPLACED_QUERY : null
  }
  return {
    effectId: effect.effectId,
    confidence: call.argumentCount > effect.maxArguments ? "medium" : "high",
    derivedBy: DERIVED_BY[effect.effectId],
  }
}

/** `query(text, parameters)` and the `sql` tag, read off the statement where the call spells it. */
function rawQueryAnswer(call: CallCandidate): EffectClassification | EffectDecline | null {
  const statement = readStatementArgument(call, 0)
  if (statement === null) return RAW_QUERY
  if (statement.effect === "none") return null
  return {
    effectId: statement.effect,
    confidence: "high",
    derivedBy: DERIVED_BY[statement.effect],
    clauses: statement.clauses,
  }
}

function methodsOf(role: TypeormRole): ReadonlyMap<string, MethodEffect> {
  switch (role) {
    case "repository":
      return REPOSITORY_METHODS
    case "manager":
      return MANAGER_METHODS
    case "dataSource":
      return DATA_SOURCE_METHODS
    case "queryRunner":
      return QUERY_RUNNER_METHODS
    case "entity":
      return ENTITY_METHODS
    default:
      return QUERY_BUILDER_METHODS[role]
  }
}

// What the source declares the receiver to be decides alone: its type, or what an imported name
// holds. The call it is the result of places it where that is TypeORM's or a method's name says
// what it gives back, and its name where nothing else does: a workspace method that gives back a
// builder says nothing either way.
function placementOf(
  call: CallCandidate,
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null {
  if (call.receiverType !== undefined && call.receiverType.length > 0) {
    const role =
      roleOfPackagePath(packagePathOf(imports, call.receiverType, origin)) ??
      roleOfReference(call.inheritedFrom)
    return role === null ? null : { role, byName: false }
  }
  const produced =
    call.receiverCall === undefined
      ? null
      : producedPlacement(call.receiverCall.target, imports, origin)
  if (produced !== null) return produced
  if (call.importedReceiver === true) {
    const imported = importedReceiverOf(imports, segments, origin)
    if (imported !== null) return heldPlacement(imported)
  }
  const named = typeormReceiverNamed(segments)
  if (named !== null) return { role: named, byName: true }
  const chain = chainOnNamedBuilder(segments)
  return chain === null ? null : { role: continuedBuilderRole(chain), byName: true }
}

// `qb.update().set(…).execute()` after `const qb = repo.createQueryBuilder()`: the builder's own calls
// between the builder its name places and the one read.
function chainOnNamedBuilder(segments: NonEmptySegments): readonly string[] | null {
  const head = segments[0] === "this" ? 1 : 0
  const builder = segments[head]
  if (builder === undefined || typeormRoleNamed(builder) !== "query") return null
  const chain = segments.slice(head + 1, -1)
  return chain.length > 0 && isBuilderChain(chain) ? chain : null
}

function producedPlacement(
  target: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null {
  const path = packagePathOf(imports, target, origin)
  if (path !== null && isTypeormModule(path.source)) {
    const role = producedByTypeorm(path)
    return role === null ? null : { role, byName: false }
  }
  const role = producedRole(target.split("."))
  return role === null ? null : { role, byName: true }
}

function heldPlacement({ value, members }: ImportedReceiver): Placement | null {
  const held =
    value.type === undefined
      ? producedByTypeorm(packagePathOfReference(value.call))
      : roleOfReference(value.type)
  const role = held === null ? null : memberRole(held, members.slice(0, -1))
  return role === null ? null : { role, byName: false }
}

function producedByTypeorm({ source, path }: PackagePath): TypeormRole | null {
  return isTypeormModule(source) ? exportedChainRole(path) : null
}

function roleOfReference(reference: PackageReference | undefined): TypeormRole | null {
  return reference === undefined ? null : roleOfPackagePath(packagePathOfReference(reference))
}

function roleOfPackagePath(path: PackagePath | null): TypeormRole | null {
  return path === null || !isTypeormModule(path.source) ? null : exportedRole(path.path)
}

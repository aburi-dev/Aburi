import {
  assertNonEmptySegments,
  type ImportedReceiver,
  importedReceiverOf,
  importGate,
  type NonEmptySegments,
  type PackagePath,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
} from "@aburi/plugin-registry/plugin-input"
import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  ImportEdge,
  PackageReference,
} from "@aburi/types"
import { EFFECTS_TYPEORM_DERIVED_BY_PREFIX, EFFECTS_TYPEORM_PLUGIN_NAME } from "./constants"
import { isTypeormModule } from "./imports"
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
  builderRoleOf,
  CREATE_QUERY_BUILDER,
  exportedRole,
  isQueryBuilderRole,
  memberRole,
  namedRole,
  namesPrismaClient,
  producedRole,
  type TypeormRole,
} from "./receivers"

const DERIVED_BY: Readonly<Record<DatabaseEffect, string>> = {
  "db.read": `${EFFECTS_TYPEORM_DERIVED_BY_PREFIX}:read`,
  "db.write": `${EFFECTS_TYPEORM_DERIVED_BY_PREFIX}:write`,
  "db.transaction": `${EFFECTS_TYPEORM_DERIVED_BY_PREFIX}:tx`,
  "db.migration": `${EFFECTS_TYPEORM_DERIVED_BY_PREFIX}:migration`,
}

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
  if (RAW_QUERY_METHODS.has(method) && !isQueryBuilderRole(role)) return RAW_QUERY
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
// holds. A call it is the result of places it where TypeORM makes it, and its name where nothing
// else does: a workspace method that gives back a builder says nothing either way.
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
  const receiver = segments.at(-2)
  const role = receiver === undefined ? null : namedRole(receiver)
  if (role === null) return null
  // `prisma.manager.update(…)` writes to a Prisma model named after a table.
  const inFront = segments.at(-3)
  if (inFront !== undefined && namesPrismaClient(inFront)) return null
  return { role, byName: true }
}

function producedPlacement(
  target: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null {
  const produced = target.split(".")
  const path = packagePathOf(imports, target, origin)
  if (path !== null && isTypeormModule(path.source)) {
    // `createQueryBuilder` and the functions 0.3 exports, called through their import.
    const [name, ...chain] = path.path.at(0) === "default" ? path.path.slice(1) : path.path
    const role = name === CREATE_QUERY_BUILDER ? builderRoleOf(chain) : exportedRole(path.path)
    return role === null ? null : { role, byName: false }
  }
  const role = producedRole(produced)
  return role === null ? null : { role, byName: true }
}

function heldPlacement({ value, members }: ImportedReceiver): Placement | null {
  const held = roleOfReference(value.type) ?? roleOfReference(value.call)
  const role = held === null ? null : memberRole(held, members.slice(0, -1))
  return role === null ? null : { role, byName: false }
}

function roleOfReference(reference: PackageReference | undefined): TypeormRole | null {
  return reference === undefined ? null : roleOfPackagePath(packagePathOfReference(reference))
}

function roleOfPackagePath(path: PackagePath | null): TypeormRole | null {
  return path === null || !isTypeormModule(path.source) ? null : exportedRole(path.path)
}

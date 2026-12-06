import {
  assertNonEmptySegments,
  importBindingOf,
  importBindingsOf,
  importedReceiverOf,
  importGate,
  type NonEmptySegments,
  type PackagePath,
  type PluginInputOrigin,
  packagePathOf,
  packagePathOfReference,
  typedReceiverConfidence,
} from "@aburi/plugin-registry/plugin-input"
import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  ImportEdge,
  ImportedValue,
  PackageReference,
} from "@aburi/types"
import { EFFECTS_MONGOOSE_DERIVED_BY_PREFIX, EFFECTS_MONGOOSE_PLUGIN_NAME } from "./constants"
import { type DatabaseEffect, METHODS } from "./methods"
import {
  entityOf,
  followedRole,
  isMongooseModule,
  type MongooseRole,
  namedRole,
  namesModelModule,
  pathRole,
} from "./roles"

const DERIVED_BY: Readonly<Record<DatabaseEffect, string>> = {
  "db.read": `${EFFECTS_MONGOOSE_DERIVED_BY_PREFIX}:read`,
  "db.write": `${EFFECTS_MONGOOSE_DERIVED_BY_PREFIX}:write`,
  "db.transaction": `${EFFECTS_MONGOOSE_DERIVED_BY_PREFIX}:tx`,
  "db.migration": `${EFFECTS_MONGOOSE_DERIVED_BY_PREFIX}:migration`,
}

/**
 * How a receiver was placed. One a type, an import or a value places is Mongoose's on that alone;
 * one a name places is only where the file reaches Mongoose.
 */
interface Placement {
  readonly role: MongooseRole
  readonly byName: boolean
}

/** A receiver written as a path of names: the call's own, or the call it is the result of. */
interface ReceiverPath {
  readonly segments: NonEmptySegments
  /** The leading name is what an import binds, where one binds it. */
  readonly headImported: boolean
  /** The last name is a call's: what it gives back is read off the receiver it is called on. */
  readonly produced: boolean
}

export function classifyMongooseCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | null {
  const origin: PluginInputOrigin = {
    plugin: EFFECTS_MONGOOSE_PLUGIN_NAME,
    filePath: ctx.file.path,
  }
  const { segments, last: method } = assertNonEmptySegments(call.target, origin)
  if (call.inNew) return null
  const placement = placementOf(call, segments, method, ctx.file.imports, origin)
  if (placement === null) return null
  const effect = METHODS[placement.role].get(method)
  if (effect === undefined || call.argumentCount < effect.minArguments) return null
  return {
    effectId: effect.effectId,
    confidence: placement.byName ? "medium" : typedReceiverConfidence(call, effect.maxArguments),
    derivedBy: DERIVED_BY[effect.effectId],
  }
}

// What the source declares the receiver to be decides alone: its type, what an import binds or an
// imported name holds, so `this.cache.delete(key)` beside `cache: Map<…>` is no document. A name
// places the receiver only where nothing does.
function placementOf(
  call: CallCandidate,
  segments: NonEmptySegments,
  method: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null {
  if (call.receiverType !== undefined && call.receiverType.length > 0) {
    return typedPlacement(call, call.receiverType, imports, origin)
  }
  if (call.receiverCall !== undefined) {
    const produced = assertNonEmptySegments(call.receiverCall.target, origin).segments
    const path = { segments: produced, headImported: true, produced: true }
    // A call that places nothing, a workspace function's or `require(…)`'s, leaves the receiver to
    // what its own name is bound to.
    const placement = producedPlacement(path, method, imports, origin)
    if (placement !== undefined) return placement
  }
  if (call.unboundHead === true) return null
  const headImported = call.localHead !== true
  if (headImported) {
    // A function the module exports is called through its import too: `syncIndexes()`.
    const path = packagePathOf(imports, call.target, origin)
    if (path !== null && isMongooseModule(path.source)) {
      return placed(pathRole(path.source, path.path.slice(0, -1)), false)
    }
  }
  const [head, ...members] = segments
  if (members.length === 0) return null
  if (headImported && call.importedReceiver === true) {
    const imported = importedReceiverOf(imports, segments, origin)
    if (imported !== null) {
      return placed(heldRole(imported.value, imported.members.slice(0, -1)), false)
    }
  }
  const receiver: NonEmptySegments = [head, ...members.slice(0, -1)]
  const path = { segments: receiver, headImported, produced: false }
  return namedPlacement(path, method, imports, origin)
}

function typedPlacement(
  call: CallCandidate,
  receiverType: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null {
  const typed = packagePathOf(imports, receiverType, origin)
  const role = roleOfPath(typed)
  if (role !== undefined) return placed(role, false)
  if (call.inheritedFrom !== undefined) {
    return placed(roleOfPath(packagePathOfReference(call.inheritedFrom)) ?? null, false)
  }
  const segments = assertNonEmptySegments(receiverType, origin).segments
  const imported = importedReceiverOf(imports, segments, origin)
  if (imported !== null) {
    // An instance of what an imported name holds: `user.save()` beside `const user = new User(input)`.
    const held = heldRole(imported.value, imported.members)
    return placed(held === "model" ? "document" : null, false)
  }
  // A type the workspace declares beside the library says which receiver it is by its name alone:
  // `type CatDocument = HydratedDocument<Cat>`.
  const named = namedRole(segments.at(-1) ?? receiverType)
  if (named === null || !reachesMongoose(imports, segments[0], typed !== null, origin)) return null
  return { role: named, byName: true }
}

/** `undefined` where nothing places the call's result. */
function producedPlacement(
  path: ReceiverPath,
  method: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null | undefined {
  const role = roleOfPath(packagePathOf(imports, path.segments.join("."), origin))
  if (role !== undefined) return placed(role, false)
  const imported = importedReceiverOf(imports, path.segments, origin)
  if (imported !== null) return placed(heldRole(imported.value, imported.members), false)
  return namedPlacement(path, method, imports, origin) ?? undefined
}

// The name nearest the method that says what it holds places the receiver, and the members read
// past it carry the role on: `this.userModel.find(…).sort(…)` is a query. A name read two ways,
// `createdSession` beside an import of a `Session` model, is what has the method.
function namedPlacement(
  path: ReceiverPath,
  method: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null {
  const { segments } = path
  const named = path.produced ? segments.length - 1 : segments.length
  for (let index = named - 1; index >= 0; index--) {
    const segment = segments[index] ?? ""
    const readings = [
      namedRole(segment),
      entityRole(segment, imports, origin),
      index === 0 && path.headImported ? boundModelRole(segment, imports, origin) : null,
    ].filter((role) => role !== null)
    if (readings.length === 0) continue
    if (!reachesMongoose(imports, segments[0], path.headImported, origin)) return null
    const past = segments.slice(index + 1)
    for (const reading of readings) {
      const role = followedRole(reading, past)
      if (role !== null && METHODS[role].has(method)) return { role, byName: true }
    }
    return null
  }
  return null
}

/**
 * Whether the file reaches Mongoose for a receiver whose path starts at `head`. A name an import
 * binds does only where a workspace module that imports Mongoose declares it: an import of another
 * package is that package's, whatever the rest of the file imports.
 */
function reachesMongoose(
  imports: readonly ImportEdge[],
  head: string,
  headImported: boolean,
  origin: PluginInputOrigin,
): boolean {
  const gate = importGate(imports, head, origin, isMongooseModule)
  if (gate === null) return false
  return gate === "bound" || !headImported || importBindingOf(imports, head, origin) === null
}

// An instance is named after its model: `createdCat` or `cat` beside an import of `Cat` from a
// schema module that imports Mongoose, as NestJS's documentation writes `new this.catModel(dto)`.
function entityRole(
  segment: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): MongooseRole | null {
  if (!startsLowerCase(segment)) return null
  const entity = entityOf(segment)
  return entity !== null && entityWordsOf(imports, origin).has(entity.word) ? "document" : null
}

// A model imported from the module that makes it, where the scan reads no value for the name:
// `Post.find()` beside `import Post from "../models/post"`.
function boundModelRole(
  segment: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): MongooseRole | null {
  if (startsLowerCase(segment)) return null
  const bound = importBindingOf(imports, segment, origin)
  if (bound === null || !namesModel(segment, bound.edge.source)) return null
  return importGate(imports, segment, origin, isMongooseModule) === "bound" ? "model" : null
}

// Every call of a file asks again of the same imports.
const entityWordsByImports = new WeakMap<readonly ImportEdge[], ReadonlySet<string>>()

/**
 * The entities of the capitalised names the file imports from a workspace module that imports
 * Mongoose, where the name or the module says it is a model's, a schema's or a document's:
 * `CatDocument` and `UserSchemaClass` from anywhere, `Cat` from `./schemas/cat.schema`.
 */
function entityWordsOf(
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): ReadonlySet<string> {
  let words = entityWordsByImports.get(imports)
  if (words === undefined) {
    const found = new Set<string>()
    for (const edge of imports) {
      if (edge.dynamic || edge.symbols === "*") continue
      for (const { local } of importBindingsOf(edge, origin)) {
        const entity = startsLowerCase(local) ? null : entityOf(local)
        if (entity === null || !(entity.marked || namesModelModule(edge.source))) continue
        if (importGate(imports, local, origin, isMongooseModule) === "bound") found.add(entity.word)
      }
    }
    words = found
    entityWordsByImports.set(imports, words)
  }
  return words
}

function namesModel(name: string, source: string): boolean {
  return namedRole(name) === "model" || namesModelModule(source)
}

function startsLowerCase(name: string): boolean {
  const first = name.charAt(0)
  return first !== first.toUpperCase()
}

function placed(role: MongooseRole | null, byName: boolean): Placement | null {
  return role === null ? null : { role, byName }
}

/** `undefined` where the path is no Mongoose module's, `null` where it is and places nothing. */
function roleOfPath(path: PackagePath | null): MongooseRole | null | undefined {
  if (path === null || !isMongooseModule(path.source)) return undefined
  return pathRole(path.source, path.path)
}

// The type a declaration names says what the name holds; the call an unannotated `const` holds
// the result of says it where there is none.
function heldRole(value: ImportedValue, members: readonly string[]): MongooseRole | null {
  const held = roleOfReference(value.type) ?? roleOfReference(value.call)
  return held === null ? null : followedRole(held, members)
}

function roleOfReference(reference: PackageReference | undefined): MongooseRole | null {
  if (reference === undefined) return null
  return roleOfPath(packagePathOfReference(reference)) ?? null
}

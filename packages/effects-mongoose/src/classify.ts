import {
  assertNonEmptySegments,
  type DatabaseEffect,
  databaseDerivedBy,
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
} from "@aburi/types"
import { EFFECTS_MONGOOSE_DERIVED_BY_PREFIX, EFFECTS_MONGOOSE_PLUGIN_NAME } from "./constants"
import { METHODS, QUERY_OPERATIONS } from "./methods"
import {
  entityOf,
  followedRole,
  isMongooseModule,
  type MongooseRole,
  memberRole,
  namedRole,
  namesModelModule,
  pathRole,
} from "./roles"

const DERIVED_BY: Readonly<Record<DatabaseEffect, string>> = databaseDerivedBy(
  EFFECTS_MONGOOSE_DERIVED_BY_PREFIX,
)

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
  if (changedLater(placement.role, method, call.chainedCalls ?? [])) return null
  return {
    effectId: effect.effectId,
    confidence: placement.byName ? "medium" : typedReceiverConfidence(call, effect.maxArguments),
    derivedBy: DERIVED_BY[effect.effectId],
  }
}

// A query changed to another operation along its chain runs that one instead, and the operation
// it was built with sends nothing: `User.find(filter).countDocuments()` only counts.
function changedLater(role: MongooseRole, method: string, chained: readonly string[]): boolean {
  let held = memberRole(role, method)
  for (const member of chained) {
    if (held !== "query") return false
    if (QUERY_OPERATIONS.has(member)) return true
    held = memberRole(held, member)
  }
  return false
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
    const placement = typedPlacement(call, call.receiverType, method, imports, origin)
    if (placement !== undefined) return placement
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

/**
 * `undefined` where the type names a value the scan could not read, which says no more of the
 * receiver than no type: `new Cat(input)` beside `const Cat = connection.model("Cat", schema)`.
 */
function typedPlacement(
  call: CallCandidate,
  receiverType: string,
  method: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): Placement | null | undefined {
  const role = roleOfPath(packagePathOf(imports, receiverType, origin))
  if (role !== undefined) return placed(role, false)
  if (call.inheritedFrom !== undefined) {
    return placed(roleOfPath(packagePathOfReference(call.inheritedFrom)) ?? null, false)
  }
  const segments = assertNonEmptySegments(receiverType, origin).segments
  // An instance of what the name holds: `user.save()` beside `const user = new User(input)`.
  const imported = importedReceiverOf(imports, segments, origin)
  if (imported !== null) return instanceOf(heldRole(imported.value, imported.members))
  if (call.receiverTypeValue !== undefined) return instanceOf(heldRole(call.receiverTypeValue, []))
  const unplaced = call.receiverTypeDeclaration === "value" ? undefined : null
  // A type a workspace module declares beside Mongoose is named for what it holds
  // (`cat: CatDocument`), and an instance of a model it makes is a document (`new Tag(input)`);
  // a type the file declares itself, `vm: ViewModel`, says nothing of what it is.
  const [head] = segments
  if (importGate(imports, head, origin, isMongooseModule) !== "bound") return unplaced
  const readings: readonly (MongooseRole | null)[] = [
    namedRole(segments.at(-1) ?? receiverType),
    segments.length === 1 && boundModel(head, imports, origin) ? "document" : null,
  ]
  return placedByName(readings, [], method) ?? unplaced
}

function instanceOf(held: MongooseRole | null): Placement | null {
  return placed(held === "model" ? "document" : null, false)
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
  // Another package's function, such as the one that memoized a workspace factory, says nothing of
  // what calling its result gives back.
  const imported = importedReceiverOf(imports, path.segments, origin)
  if (imported !== null && isMongooseValue(imported.value)) {
    return placed(heldRole(imported.value, imported.members), false)
  }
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
  const [head] = segments
  const named = path.produced ? segments.length - 1 : segments.length
  for (let index = named - 1; index >= 0; index--) {
    const segment = segments[index] ?? ""
    const byName = namedRole(segment)
    const byEntity = entityRole(segment, imports, origin)
    const byModule = index === 0 && path.headImported && boundModel(segment, imports, origin)
    if (byName === null && byEntity === null && !byModule) continue
    // A name an import binds is what its module declares it to be: Mongoose's only where that
    // module imports Mongoose. Any other name says what it is only in a file that imports Mongoose
    // itself, so `doc` beside a PDF library and an import of a schema is no document; an entity's
    // name has the import of its model for that.
    const bound = path.headImported && importBindingOf(imports, head, origin) !== null
    const gate = importGate(imports, head, origin, isMongooseModule)
    if (bound && gate !== "bound") return null
    const readings: readonly (MongooseRole | null)[] = [
      bound || gate === "direct" ? byName : null,
      byEntity,
      byModule ? "model" : null,
    ]
    return placedByName(readings, segments.slice(index + 1), method)
  }
  return null
}

/** The first reading that, followed along `past`, has `method`, placed by its name. */
function placedByName(
  readings: readonly (MongooseRole | null)[],
  past: readonly string[],
  method: string,
): Placement | null {
  for (const reading of readings) {
    const role = followedRole(reading, past)
    if (role !== null && METHODS[role].has(method)) return { role, byName: true }
  }
  return null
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

// A capitalised name imported from a module named for its models, or named as a model itself, is
// the model the module makes, where the scan reads no value for it: `Tag.find()` beside
// `import Tag from "../models/tag"`, whose module exports `mongoose.models.Tag || model("Tag", schema)`.
function boundModel(
  name: string,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): boolean {
  if (startsLowerCase(name)) return false
  const bound = importBindingOf(imports, name, origin)
  return bound !== null && (namedRole(name) === "model" || namesModelModule(bound.edge.source))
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

function isMongooseValue(value: ImportedValue): boolean {
  const reference = value.type === undefined ? value.call : value.type
  return isMongooseModule(packagePathOfReference(reference).source)
}

// The type a declaration names says what the name holds; the call an unannotated `const` holds
// the result of says it where there is none.
function heldRole(value: ImportedValue, members: readonly string[]): MongooseRole | null {
  const reference = value.type === undefined ? value.call : value.type
  const held = roleOfPath(packagePathOfReference(reference)) ?? null
  return held === null ? null : followedRole(held, members)
}

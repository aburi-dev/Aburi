import { argumentClauses, OPEN_CLAUSE } from "@aburi/plugin-registry/clauses"
import { type LibraryObject, libraryReceiverOf } from "@aburi/plugin-registry/library-calls"
import {
  assertNonEmptySegments,
  databaseDerivedBy,
  exportedNamesOf,
  identifierWords,
  importBindingsOf,
  type NonEmptySegments,
  nameImportGate,
  type PluginInputOrigin,
  packagePathOf,
  spelledArgument,
  spelledMember,
  UNSPELLED,
} from "@aburi/plugin-registry/plugin-input"
import { readStatementArgument, readStatementMember } from "@aburi/plugin-registry/statements"
import type {
  CallCandidate,
  ClassifyContext,
  EffectClassification,
  EffectDecline,
  ImportEdge,
} from "@aburi/types"
import {
  type Argument,
  associationCallOf,
  associationCallOfType,
  RAW_CALLS,
  type SequelizeCall,
  sequelizeCallOf,
} from "./calls"
import { EFFECTS_SEQUELIZE_DERIVED_BY_PREFIX, EFFECTS_SEQUELIZE_PLUGIN_NAME } from "./constants"
import { isSequelizeModule, SEQUELIZE, type SequelizeRole } from "./sequelize"

type Placed = Pick<LibraryObject<SequelizeRole>, "byName">

const DERIVED_BY = databaseDerivedBy(EFFECTS_SEQUELIZE_DERIVED_BY_PREFIX)

const UNREAD_SQL: EffectDecline = { declined: `${EFFECTS_SEQUELIZE_DERIVED_BY_PREFIX}:raw-sql` }

export function classifySequelizeCall(
  call: CallCandidate,
  ctx: ClassifyContext,
): EffectClassification | EffectDecline | null {
  if (call.inNew) return null
  const origin: PluginInputOrigin = {
    plugin: EFFECTS_SEQUELIZE_PLUGIN_NAME,
    filePath: ctx.file.path,
  }
  const { imports } = ctx.file
  const { segments, last: method } = assertNonEmptySegments(call.target, origin)
  const declared = declaredAssociation(call, imports, origin)
  if (declared !== null) return classified(declared, call, { byName: false })
  const receiver =
    libraryReceiverOf(call, imports, origin, SEQUELIZE) ??
    instanceNamed(call, segments, imports, origin)
  if (receiver === null || receiver.role === null) return null
  // `Object.create()` and `Math.max()` are of no model.
  if (receiver.byName && call.unboundHead === true) return null
  if (receiver.role === "connection" && RAW_CALLS.has(method)) {
    return rawAnswer(call, segments, receiver, imports, origin)
  }
  if (receiver.role === "instance" && receiver.byName && isOfItsModel(call, segments)) return null
  const does =
    sequelizeCallOf(receiver.role, method) ??
    (receiver.role === "instance" && isAssociation(call, receiver)
      ? associationCallOf(method)
      : null)
  return does === null ? null : classified(does, call, receiver)
}

/** A method the class declares as an association's: `declare getOrders: HasManyGetAssociationsMixin<Order>`. */
function declaredAssociation(
  { calleeType }: CallCandidate,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): SequelizeCall | null {
  if (calleeType === undefined) return null
  const type = packagePathOf(imports, calleeType, origin)
  if (type === null || !isSequelizeModule(type.source)) return null
  return associationCallOfType(type.path.at(-1) ?? "")
}

const WAITS: ReadonlySet<string> = new Set(["catch", "finally", "then"])

/**
 * Whether a call of an instance's that Sequelize has no method for is one an association gave it.
 * Where a name says what it is made on, `user.getFullName()` may be the class's own, which nothing
 * waits for.
 */
function isAssociation(call: CallCandidate, { byName }: Placed): boolean {
  return !byName || call.inAwait || (call.chainedCalls ?? []).some((member) => WAITS.has(member))
}

/**
 * An instance that goes by the name of its model, which the file imports: `user.save()` beside
 * `import { User } from "./models"`.
 */
function instanceNamed(
  call: CallCandidate,
  segments: NonEmptySegments,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): LibraryObject<SequelizeRole> | null {
  if (call.receiverType !== undefined || call.inheritedFrom !== undefined) return null
  const maker = call.receiverCall ?? call.receiverAwaitedCall
  if (maker !== undefined && packagePathOf(imports, maker.target, origin) !== null) return null
  const name = segments.at(-2)
  if (name === undefined || call.workspaceMember === true) return null
  const isNamed = importedModels(imports, origin).some((model) => isNamedAfter(name, model))
  return isNamed && /^\p{Ll}/u.test(name) ? { role: "instance", byName: true } : null
}

/** Whether a name ends in a model's words: `currentUser` in `User`'s. */
function isNamedAfter(name: string, model: readonly string[]): boolean {
  const words = identifierWords(name)
  return model.every((word, at) => word === words[words.length - model.length + at])
}

/** `user` for `UserModel`. */
const wordsOfModel = (name: string): readonly string[] =>
  identifierWords(name.replace(/(?<=.)Model$/, ""))

/**
 * Whether the class of the model an instance goes by declares the method called itself, by the call
 * that gave the instance, `User.findByPk(id)`, or by the instance's own name.
 */
function isOfItsModel(call: CallCandidate, segments: NonEmptySegments): boolean {
  const maker = call.receiverCall ?? call.receiverAwaitedCall
  const givenOn = maker?.target.split(".") ?? []
  const name = segments.at(-2) ?? ""
  return (call.methodOf ?? []).some(
    (model) => givenOn.includes(model) || isNamedAfter(name, wordsOfModel(model)),
  )
}

// Every call of a file asks again of the same imports.
const modelsByImports = new WeakMap<readonly ImportEdge[], readonly (readonly string[])[]>()

/** The names of the models the file imports, by their words, `user` for `UserModel`. */
function importedModels(
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): readonly (readonly string[])[] {
  let models = modelsByImports.get(imports)
  if (models === undefined) {
    models = imports
      .flatMap((edge) => importBindingsOf(edge, origin))
      .filter(({ local }) => SEQUELIZE.named(local) === "model" && /^\p{Lu}/u.test(local))
      .filter(({ local }) => nameImportGate(imports, local, origin, isSequelizeModule) === "bound")
      .map(({ local }) => wordsOfModel(local))
    modelsByImports.set(imports, models)
  }
  return models
}

/** The exports that make a statement of its text, by a tag or a call. */
const STATEMENT_BUILDERS: ReadonlySet<string> = new Set([
  "Sequelize.literal",
  "literal",
  "sql",
  "sql.literal",
])

function rawAnswer(
  call: CallCandidate,
  segments: NonEmptySegments,
  receiver: Placed,
  imports: readonly ImportEdge[],
  origin: PluginInputOrigin,
): EffectClassification | EffectDecline | null {
  const ownLiteral = [...segments.slice(0, -1), "literal"].join(".")
  const builds = (callee: string): boolean => {
    if (callee === ownLiteral) return true
    const path = packagePathOf(imports, callee, origin)
    if (path === null || !isSequelizeModule(path.source)) return false
    return STATEMENT_BUILDERS.has(exportedNamesOf(path.path).join("."))
  }
  const statement =
    readStatementMember(call, 0, ["query"]) ?? readStatementArgument(call, 0, builds)
  if (statement === null) return receiver.byName ? null : UNREAD_SQL
  const { effect, clauses } = statement
  if (effect === "none") return null
  return answer(effect, null, clauses, receiver)
}

function classified(
  { effectId, asks }: SequelizeCall,
  call: CallCandidate,
  placed: Placed,
): EffectClassification {
  const table = asks.indexOf("table")
  const subject = table < 0 ? null : tableNamed(call, table)
  return answer(
    effectId,
    subject,
    asks.flatMap((argument, index) => clausesOf(argument, call, index)),
    placed,
  )
}

function answer(
  effectId: SequelizeCall["effectId"],
  subject: string | null,
  clauses: readonly string[],
  { byName }: Placed,
): EffectClassification {
  return {
    effectId,
    confidence: byName ? "medium" : "high",
    derivedBy: subject === null ? DERIVED_BY[effectId] : `${DERIVED_BY[effectId]}:${subject}`,
    ...(clauses.length === 0 ? {} : { clauses }),
  }
}

/** By its name alone, or beside its schema's: `{ tableName: "users", schema: "app" }`. */
function tableNamed(call: CallCandidate, index: number): string {
  return spelledArgument(call, index) ?? spelledMember(call, index, "tableName") ?? UNSPELLED
}

/** The keys whose list holds a table or a condition an element. */
const CONDITIONS: ReadonlySet<string> = new Set(["include"])

function clausesOf(argument: Argument, call: CallCandidate, index: number): string[] {
  if (argument === null || argument === "table") return []
  const named = argument === "field" ? spelledArgument(call, index) : null
  if (named !== null) return [`${argument}.${named}`]
  const asked = argumentClauses(call, index, { conditions: CONDITIONS })
  if (argument !== "options") return asked.map((clause) => `${argument}.${clause}`)
  return asked.map((clause) => (clause === OPEN_CLAUSE ? `${argument}.${clause}` : clause))
}

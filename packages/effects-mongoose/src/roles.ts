import {
  EMITTER_METHODS,
  exportedNamesOf,
  identifierMentions,
  identifierWords,
  matchesModuleOrSubpath,
  membersOfRole,
} from "@aburi/plugin-registry/plugin-input"

export const MONGOOSE_MODULE = "mongoose" as const

/** Where a NestJS module injects a model or a connection from; it exports nothing that queries. */
export const NESTJS_MONGOOSE_MODULE = "@nestjs/mongoose" as const

/** Makes a model from a class, and types the models and documents it makes. */
export const TYPEGOOSE_MODULE = "@typegoose/typegoose" as const

export const MONGOOSE_MODULES_LIST: readonly string[] = [
  MONGOOSE_MODULE,
  NESTJS_MONGOOSE_MODULE,
  TYPEGOOSE_MODULE,
]

export const isMongooseModule: (source: string) => boolean = matchesModuleOrSubpath(
  ...MONGOOSE_MODULES_LIST,
)

const isMongoose = matchesModuleOrSubpath(MONGOOSE_MODULE)

const isTypegoose = matchesModuleOrSubpath(TYPEGOOSE_MODULE)

/**
 * What a receiver is to Mongoose: its module or a `Mongoose` instance, the `models` a connection
 * keeps by name, a `model` (the class `mongoose.model(…)` gives back), a `document` (an instance of
 * one), a `query` or an `aggregate` a model builds, a `connection`, or a `session`.
 */
export type MongooseRole =
  "mongoose" | "models" | "model" | "document" | "query" | "aggregate" | "connection" | "session"

/** The members of a receiver that hold or give back another, by name. */
export type RoleMembers = Readonly<Record<string, MongooseRole>>

/** The role of a path from a module's own export, `null` for `@nestjs/mongoose`'s and any other's. */
export function moduleRole(source: string): MongooseRole | null {
  return isMongoose(source) ? "mongoose" : null
}

const MONGOOSE_MEMBERS: RoleMembers = {
  default: "mongoose",
  mongoose: "mongoose",
  Mongoose: "mongoose",
  model: "model",
  Model: "model",
  models: "models",
  connection: "connection",
  createConnection: "connection",
  Connection: "connection",
  ClientSession: "session",
  Document: "document",
  HydratedDocument: "document",
  HydratedDocumentFromSchema: "document",
  Query: "query",
  Aggregate: "aggregate",
}

// The statics that give back the query they build, which runs when it is awaited or `exec`uted.
// `update` and `remove` are Mongoose 6's, which 7 removed, and `count` and the `…AndRemove` pair
// 6's and 7's, which 8 removed.
const QUERY_STATICS = [
  "$where",
  "find",
  "findOne",
  "findById",
  "countDocuments",
  "estimatedDocumentCount",
  "count",
  "exists",
  "distinct",
  "where",
  "updateOne",
  "updateMany",
  "replaceOne",
  "update",
  "findOneAndUpdate",
  "findByIdAndUpdate",
  "findOneAndReplace",
  "findOneAndDelete",
  "findByIdAndDelete",
  "findOneAndRemove",
  "findByIdAndRemove",
  "deleteOne",
  "deleteMany",
  "remove",
] as const

export type QueryStatic = (typeof QUERY_STATICS)[number]

const MODEL_MEMBERS: RoleMembers = {
  ...Object.fromEntries(QUERY_STATICS.map((name) => [name, "query"])),
  aggregate: "aggregate",
  hydrate: "document",
  discriminator: "model",
  model: "model",
  useConnection: "model",
  db: "connection",
  base: "mongoose",
}

// The methods a query is built with, each giving back the query: mquery's operators and options,
// and the operations a query is changed to.
const QUERY_BUILDERS = [
  ...QUERY_STATICS,
  "all",
  "allowDiskUse",
  "and",
  "batchSize",
  "box",
  "center",
  "centerSphere",
  "circle",
  "clone",
  "collation",
  "comment",
  "elemMatch",
  "eq",
  "equals",
  "explain",
  "geometry",
  "gt",
  "gte",
  "hint",
  "in",
  "intersects",
  "j",
  "lean",
  "limit",
  "lt",
  "lte",
  "maxDistance",
  "maxTime",
  "maxTimeMS",
  "merge",
  "minDistance",
  "mod",
  "ne",
  "near",
  "nearSphere",
  "nin",
  "nor",
  "or",
  "orFail",
  "polygon",
  "populate",
  "r",
  "read",
  "readConcern",
  "regex",
  "sanitizeProjection",
  "schemaLevelProjections",
  "select",
  "session",
  "set",
  "setOptions",
  "setReadPreference",
  "setTraceFunction",
  "size",
  "skip",
  "slaveOk",
  "slice",
  "sort",
  "tailable",
  "transform",
  "w",
  "wTimeout",
  "within",
  "writeConcern",
  "wtimeout",
] as const

const QUERY_MEMBERS: RoleMembers = {
  ...Object.fromEntries(QUERY_BUILDERS.map((name) => [name, "query"])),
  model: "model",
}

// The stages and options an aggregation is built with, each giving back the aggregation.
const AGGREGATE_BUILDERS = [
  "addFields",
  "allowDiskUse",
  "append",
  "collation",
  "count",
  "densify",
  "facet",
  "fill",
  "graphLookup",
  "group",
  "hint",
  "limit",
  "lookup",
  "match",
  "near",
  "option",
  "out",
  "project",
  "read",
  "readConcern",
  "redact",
  "replaceRoot",
  "sample",
  "search",
  "session",
  "skip",
  "sort",
  "sortByCount",
  "unionWith",
  "unwind",
] as const

const AGGREGATE_MEMBERS: RoleMembers = {
  ...Object.fromEntries(AGGREGATE_BUILDERS.map((name) => [name, "aggregate"])),
  model: "model",
}

const DOCUMENT_MEMBERS: RoleMembers = {
  $clone: "document",
  $model: "model",
  model: "model",
  $parent: "document",
  parent: "document",
  ownerDocument: "document",
  $session: "session",
}

// `asPromise` and `openUri` promise the connection they are called on, once it is open.
const CONNECTION_SETTINGS = ["asPromise", "deleteModel", "openUri", "plugin"] as const

const CONNECTION_MEMBERS: RoleMembers = {
  ...membersOfRole("connection", [...EMITTER_METHODS, ...CONNECTION_SETTINGS]),
  aggregate: "aggregate",
  model: "model",
  models: "models",
  useDb: "connection",
  base: "mongoose",
}

/**
 * What a member of each receiver holds, or its call gives back, for the members that hold or give
 * back another receiver. A `Mongoose` instance's are its module's, whose default export it is.
 */
export const MEMBERS: Readonly<Record<Exclude<MongooseRole, "models">, RoleMembers>> = {
  mongoose: MONGOOSE_MEMBERS,
  model: MODEL_MEMBERS,
  document: DOCUMENT_MEMBERS,
  query: QUERY_MEMBERS,
  aggregate: AGGREGATE_MEMBERS,
  connection: CONNECTION_MEMBERS,
  session: {},
}

/** What a member of a receiver holds, or its call gives back; `null` past one that is no receiver. */
export function memberRole(role: MongooseRole, member: string): MongooseRole | null {
  // A connection keeps its models by the names the code gives them.
  if (role === "models") return "model"
  const members = MEMBERS[role]
  return Object.hasOwn(members, member) ? (members[member] ?? null) : null
}

/** The role a chain of members read off a receiver leads to. */
export function followedRole(
  role: MongooseRole | null,
  members: readonly string[],
): MongooseRole | null {
  let held = role
  for (const member of members) held = held === null ? null : memberRole(held, member)
  return held
}

// What Typegoose's exports make or type; it passes on `mongoose` whole.
const TYPEGOOSE_EXPORTS: RoleMembers = {
  mongoose: "mongoose",
  getModelForClass: "model",
  getModelWithString: "model",
  getDiscriminatorModelForClass: "model",
  addModelToTypegoose: "model",
  ReturnModelType: "model",
  DocumentType: "document",
  SubDocumentType: "document",
  ArraySubDocumentType: "document",
}

/** The role a path from a module's export leads to, the export itself the first step. */
export function pathRole(source: string, path: readonly string[]): MongooseRole | null {
  if (!isTypegoose(source)) return followedRole(moduleRole(source), path)
  const [exported, ...members] = exportedNamesOf(path)
  if (exported === undefined || !Object.hasOwn(TYPEGOOSE_EXPORTS, exported)) return null
  return followedRole(TYPEGOOSE_EXPORTS[exported] ?? null, members)
}

/**
 * The role a name says a receiver plays, as Mongoose's and NestJS's documentation name each:
 * `catModel`, `this.model`; `session`; `connection`; `doc`, `userDocument`. A type the workspace
 * declares is named the same way: `UserModel`, `CatDocument`.
 */
export function namedRole(name: string): MongooseRole | null {
  switch (identifierWords(name).at(-1)) {
    case "model":
      return "model"
    case "session":
      return "session"
    case "connection":
      return "connection"
    case "doc":
    case "document":
      return "document"
    default:
      return null
  }
}

// The words Mongoose's and NestJS's documentation, and the projects that follow them, add to an
// entity's name for its schema, its model or its documents: `CatSchema`, `UserSchemaClass`.
const STRUCTURE_WORDS: ReadonlySet<string> = new Set([
  "schema",
  "class",
  "model",
  "document",
  "doc",
  "entity",
])

/**
 * The entity a name is a model's, a schema's or a document's, as the last word left once the words
 * for those are dropped (`Cat` and `CatDocument` are `cat`, `existingUser` is `user`), and whether
 * any was dropped.
 */
export function entityOf(name: string): { readonly word: string; readonly marked: boolean } | null {
  const words = identifierWords(name)
  let end = words.length
  while (end > 1 && STRUCTURE_WORDS.has(words[end - 1] ?? "")) end--
  const word = words[end - 1]
  return word === undefined ? null : { word, marked: end < words.length }
}

// A module named for the schemas or the models it declares: `./schemas/cat.schema`, `../models`.
const MODEL_MODULE_WORDS: ReadonlySet<string> = new Set([
  "schema",
  "schemas",
  "model",
  "models",
  "entity",
  "entities",
])

/** Whether a module specifier names a module of schemas or models. */
export function namesModelModule(source: string): boolean {
  return identifierMentions(source, MODEL_MODULE_WORDS)
}

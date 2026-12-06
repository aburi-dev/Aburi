import { EventEmitter } from "node:events"
import mongoose from "mongoose"
import { describe, expect, it } from "vitest"
import { MEMBERS, METHODS, type MongooseRole } from "../src/index"

type Receiver = Exclude<MongooseRole, "models">

/** The public methods an object has, on itself and up its prototype chain to `stop`. */
function methodsOf(value: object, stop: object | null = Object.prototype): string[] {
  const names = new Set<string>()
  for (let at: object | null = value; at !== null && at !== stop; ) {
    for (const name of Object.getOwnPropertyNames(at)) {
      if (name === "constructor" || name.startsWith("_") || name.startsWith("$__")) continue
      if (typeof Object.getOwnPropertyDescriptor(at, name)?.value === "function") names.add(name)
    }
    at = Object.getPrototypeOf(at)
  }
  return [...names]
}

const emitted = new Set(methodsOf(new EventEmitter()))

const Cat = mongoose.model("Cat", new mongoose.Schema({ name: String }))

const RECEIVERS: Readonly<Record<Receiver, object>> = {
  mongoose,
  model: Cat,
  document: new Cat({ name: "Tom" }),
  query: Cat.find(),
  aggregate: Cat.aggregate(),
  connection: mongoose.createConnection(),
  session: mongoose.mongo.ClientSession.prototype,
}

function receiverMethods(role: Receiver): string[] {
  const receiver = RECEIVERS[role]
  const methods = methodsOf(receiver, role === "model" ? Function.prototype : Object.prototype)
  return methods.filter((name) => !emitted.has(name))
}

// What each receiver has that sends nothing to the database and gives back no receiver the plugin
// reads on: a promise of a session (`startSession`), a query's own parts and its execution, a
// document's change tracking, a connection's setup.
const UNTRACKED: Readonly<Record<Receiver, readonly string[]>> = {
  mongoose: [
    ...["BaseCollection", "BaseConnection", "CastError", "Date", "Decimal128", "Error", "Mixed"],
    ...["MongooseError", "Number", "ObjectId", "Schema", "SchemaType", "SchemaTypeOptions"],
    ...["VirtualType", "cast", "connect", "deleteModel", "disconnect", "get"],
    ...["isObjectIdOrHexString", "isValidObjectId", "modelNames", "mquery", "now"],
    ...["omitUndefined", "overwriteMiddlewareArguments", "overwriteMiddlewareResult", "plugin"],
    ...["pluralize", "sanitizeFilter", "set", "setDriver", "skipMiddlewareFunction"],
    ...["startSession", "trusted"],
  ],
  model: [
    ...["Query", "applyDefaults", "applyTimestamps", "applyVirtuals", "buildBulkWriteOperations"],
    ...["castObject", "clientEncryption", "compile", "inspect", "namespace", "recompileSchema"],
    ...["startSession", "translateAliases", "validate"],
  ],
  document: [
    ...["$addListener", "$assertPopulated", "$clearModifiedPaths", "$createModifiedPathsSnapshot"],
    ...["$emit", "$get", "$getAllSubdocs", "$getChanges", "$getPopulatedDocs", "$ignore", "$inc"],
    ...["$init", "$isDefault", "$isDeleted", "$isEmpty", "$isModified", "$isValid", "$listeners"],
    ...["$markValid", "$on", "$once", "$populated", "$removeAllListeners", "$removeListener"],
    ...["$restoreModifiedPathsSnapshot", "$set", "$setMaxListeners", "$timestamps", "$toObject"],
    ...["$validate", "depopulate", "directModifiedPaths", "equals", "get", "getChanges"],
    ...["increment", "init", "inspect", "invalidate", "isDirectModified", "isDirectSelected"],
    ...["isInit", "isModified", "isSelected", "markModified", "modifiedPaths", "overwrite"],
    ...["populated", "set", "toBSON", "toJSON", "toObject", "toString", "unmarkModified"],
    ...["validate", "validateSync"],
  ],
  query: [
    ...["cast", "catch", "collection", "cursor", "error", "exec", "finally", "get", "getFilter"],
    ...["getOptions", "getPopulatedPaths", "getQuery", "getUpdate", "isPathSelectedInclusive"],
    ...["mongooseOptions", "post", "pre", "projection", "selected", "selectedExclusively"],
    ...["selectedInclusively", "setQuery", "setUpdate", "then", "toConstructor", "toString"],
    "validate",
  ],
  aggregate: [
    ...["catch", "cursor", "exec", "explain", "finally", "pipeline", "pipelineForUnionWith"],
    "then",
  ],
  connection: [
    ...["asPromise", "authMechanismDoesNotRequirePassword", "close", "collection", "createClient"],
    ...["deleteModel", "destroy", "doClose", "error", "get", "getClient", "modelNames", "onClose"],
    ...["onOpen", "openUri", "optionsProvideAuthenticationData", "plugin", "removeDb", "set"],
    ...["setClient", "shouldAuthenticate", "startSession", "withSession"],
  ],
  session: [
    ...["abortTransaction", "advanceClusterTime", "advanceOperationTime", "commitTransaction"],
    ...["emitAndLog", "emitAndLogCommand", "emitAndLogHeartbeat", "endSession", "equals"],
    ...["inTransaction", "incrementTransactionNumber", "pin", "toBSON", "unpin"],
  ],
}

// Mongoose 6's, which 7 and 8 removed; and the types its declarations export beside its values.
const REMOVED = ["count", "update", "remove", "findOneAndRemove", "findByIdAndRemove"]
const TYPES_ONLY = ["ClientSession", "HydratedDocument", "HydratedDocumentFromSchema"]

const ROLES = Object.keys(RECEIVERS) as Receiver[]

describe("the receivers Mongoose 9 hands out", () => {
  it.each(ROLES)(
    "lists every method a %s has as a call it classifies, follows or leaves",
    (role) => {
      const known = (name: string) =>
        METHODS[role].has(name) ||
        Object.hasOwn(MEMBERS[role], name) ||
        UNTRACKED[role].includes(name)
      expect(receiverMethods(role).filter((name) => !known(name))).toEqual([])
    },
  )

  it.each(ROLES)("names nothing on a %s that Mongoose 9 has not, but what 6 had", (role) => {
    const receiver = RECEIVERS[role]
    const named = [...METHODS[role].keys(), ...Object.keys(MEMBERS[role]), ...UNTRACKED[role]]
    const missing = named.filter(
      (name) => !(name in receiver) && !REMOVED.includes(name) && !TYPES_ONLY.includes(name),
    )
    expect(missing).toEqual([])
  })

  it("builds a query with each static the model's members say builds one", () => {
    const builders = Object.entries(MEMBERS.model)
      .filter(([name, role]) => role === "query" && !REMOVED.includes(name))
      .map(([name]) => name)
    // A filter and an update, which `updateMany` and `replaceOne` cannot build without.
    const built = builders.filter(
      (name) => Reflect.apply(Reflect.get(Cat, name), Cat, [{}, {}]) instanceof mongoose.Query,
    )
    expect(built).toEqual(builders)
  })
})

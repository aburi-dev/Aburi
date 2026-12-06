import { importEdge, makeCall, makeCtx } from "@aburi/test-support"
import type { CallCandidate, ImportEdge, ImportedValue, PackageReference } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifyMongooseCall } from "../src/index"

const TYPES = importEdge({
  source: "mongoose",
  symbols: ["Aggregate", "ClientSession", "Connection", "HydratedDocument", "Model", "Query"],
})
const DEFAULT = importEdge({ source: "mongoose", symbols: ["default as mongoose"] })
const NAMED = importEdge({ source: "mongoose", symbols: ["connection", "syncIndexes"] })
const NEST = importEdge({ source: "@nestjs/mongoose", symbols: ["InjectModel"] })
/** A NestJS schema: `Cat`, the class it is made from, and `CatDocument`, its documents' type. */
const SCHEMA = importEdge({
  source: "./schemas/cat.schema",
  symbols: ["Cat", "CatDocument"],
  upstream: new Map([
    ["Cat", ["@nestjs/mongoose", "mongoose"]],
    ["CatDocument", ["@nestjs/mongoose", "mongoose"]],
  ]),
})
/** A schema class named as a project of its own names one, and a service beside it. */
const SESSION_SCHEMA = importEdge({
  source: "../entities/session.schema",
  symbols: ["SessionSchemaClass"],
  upstream: new Map([["SessionSchemaClass", ["@nestjs/mongoose", "mongoose"]]]),
})
const SERVICE = importEdge({
  source: "./cats.service",
  symbols: ["CatsService"],
  upstream: new Map([["CatsService", ["@nestjs/mongoose", "mongoose"]]]),
})
/** A default import of a model, from a module whose default export the scan reads no value for. */
const MODEL_MODULE = importEdge({
  source: "../models/post",
  symbols: ["default as Post"],
  upstream: new Map([["default", ["mongoose"]]]),
})
const TYPEORM = importEdge({ source: "typeorm", symbols: ["Repository"] })

const mongoose = (imported: string, written: string): PackageReference => ({
  written,
  source: "mongoose",
  imported,
})

/** `import { name } from "./db"`, where `./db` declares `name` to hold `value`. */
function importedFromDb(name: string, value: ImportedValue): ImportEdge {
  return importEdge({
    source: "./db",
    symbols: [name],
    upstream: new Map([[name, ["mongoose"]]]),
    values: new Map([[name, value]]),
  })
}
const MODEL_VALUE: ImportedValue = { call: mongoose("default", "mongoose.model") }

const classify = (call: CallCandidate, imports: readonly ImportEdge[]) =>
  classifyMongooseCall(call, makeCtx({ imports: [...imports] }))

const typed = (target: string, receiverType: string, argumentCount = 0) =>
  makeCall({ target, receiverType, argumentCount })

const through = (target: string, receiverCall: string, argumentCount = 0) =>
  makeCall({ target, receiverCall: { target: receiverCall, line: 1 }, argumentCount })

const imported = (target: string, argumentCount = 0) =>
  makeCall({ target, importedReceiver: true, argumentCount })

describe("classifyMongooseCall — which calls reach the database, and how", () => {
  it.each<[string, CallCandidate, readonly ImportEdge[], string, string]>([
    ["a model's find", typed("this.catModel.find", "Model", 1), [TYPES], "db.read", "high"],
    ["a model's create", typed("this.catModel.create", "Model", 1), [TYPES], "db.write", "high"],
    [
      "a model's insertMany",
      typed("this.catModel.insertMany", "Model", 1),
      [TYPES],
      "db.write",
      "high",
    ],
    [
      "a model's findByIdAndDelete",
      typed("this.catModel.findByIdAndDelete", "Model", 1),
      [TYPES],
      "db.write",
      "high",
    ],
    ["a model's syncIndexes", typed("Cat.syncIndexes", "Model"), [TYPES], "db.migration", "high"],
    [
      "a model's findAndCount, with the options it cannot run without",
      typed("Cat.findAndCount", "Model", 3),
      [TYPES],
      "db.read",
      "high",
    ],
    [
      "a model typed through the default import",
      typed("this.catModel.findOne", "mongoose.Model", 1),
      [DEFAULT],
      "db.read",
      "high",
    ],
    ["a document's save", typed("cat.save", "HydratedDocument"), [TYPES], "db.write", "high"],
    [
      "a document's populate",
      typed("cat.populate", "HydratedDocument", 1),
      [TYPES],
      "db.read",
      "high",
    ],
    [
      "a connection's transaction",
      typed("this.connection.transaction", "Connection", 1),
      [TYPES],
      "db.transaction",
      "high",
    ],
    [
      "a connection's dropDatabase",
      typed("this.connection.dropDatabase", "Connection"),
      [TYPES],
      "db.migration",
      "high",
    ],
    [
      "a session's withTransaction",
      typed("session.withTransaction", "ClientSession", 1),
      [TYPES],
      "db.transaction",
      "high",
    ],
    [
      "a query changed to a delete",
      typed("query.deleteMany", "Query"),
      [TYPES],
      "db.write",
      "high",
    ],
    ["an aggregation's $out", typed("pipeline.out", "Aggregate", 1), [TYPES], "db.write", "high"],
    [
      "a workspace class that inherits find from Model",
      makeCall({
        target: "this.find",
        receiverType: "CatModel",
        inheritedFrom: mongoose("Model", "Model"),
      }),
      [importEdge({ source: "./cat.model", symbols: ["CatModel"] })],
      "db.read",
      "high",
    ],
    [
      "an instance of a model a module makes",
      typed("user.save", "User"),
      [importedFromDb("User", MODEL_VALUE)],
      "db.write",
      "high",
    ],
    [
      "a type the schema declares, named as a document's",
      typed("cat.save", "CatDocument"),
      [SCHEMA],
      "db.write",
      "medium",
    ],
    [
      "the connection the default import holds",
      makeCall({ target: "mongoose.connection.transaction", argumentCount: 1 }),
      [DEFAULT],
      "db.transaction",
      "high",
    ],
    [
      "a model the default import keeps by name",
      makeCall({ target: "mongoose.models.Cat.find" }),
      [DEFAULT],
      "db.read",
      "high",
    ],
    [
      "the connection a named import binds",
      makeCall({ target: "connection.dropDatabase" }),
      [NAMED],
      "db.migration",
      "high",
    ],
    [
      "a function the module exports",
      makeCall({ target: "syncIndexes" }),
      [NAMED],
      "db.migration",
      "high",
    ],
    [
      "a model the default import makes, read off its call",
      through("mongoose.model.find", "mongoose.model", 1),
      [DEFAULT],
      "db.read",
      "high",
    ],
    [
      "a connection the default import makes",
      through("conn.transaction", "mongoose.createConnection", 1),
      [DEFAULT],
      "db.transaction",
      "high",
    ],
    [
      "a model's query changed to an update along its chain",
      through("this.catModel.where.updateMany", "this.catModel.where", 2),
      [NEST],
      "db.write",
      "medium",
    ],
    [
      "a model CommonJS requires whole from the module that makes it",
      through("Token.findOne", "require", 1),
      [
        importEdge({
          source: "../models/token.model",
          symbols: "*",
          namespaceBinding: "Token",
          upstream: new Map([["*", ["mongoose"]]]),
        }),
      ],
      "db.read",
      "medium",
    ],
    [
      "a model a module makes",
      imported("User.findById", 1),
      [importedFromDb("User", MODEL_VALUE)],
      "db.read",
      "high",
    ],
    [
      "a model a module declares with Mongoose's type",
      imported("User.deleteMany", 1),
      [importedFromDb("User", { type: mongoose("Model", "Model") })],
      "db.write",
      "high",
    ],
    [
      "a connection a module makes",
      imported("conn.transaction", 1),
      [
        importedFromDb("conn", {
          call: mongoose("default", "mongoose.createConnection"),
        }),
      ],
      "db.transaction",
      "high",
    ],
    [
      "a model imported from the module that makes it, where no value is read",
      imported("Post.find"),
      [MODEL_MODULE],
      "db.read",
      "medium",
    ],
    [
      "a model named as NestJS names one",
      makeCall({ target: "this.catModel.find" }),
      [NEST],
      "db.read",
      "medium",
    ],
    [
      "a model named as Mongoose names one, in a file that reaches it through a schema",
      makeCall({ target: "this.model.create", argumentCount: 1 }),
      [SCHEMA],
      "db.write",
      "medium",
    ],
    [
      "a session named as Mongoose names one",
      makeCall({ target: "session.startTransaction", localHead: true }),
      [DEFAULT],
      "db.transaction",
      "medium",
    ],
    [
      "a document named after the model the file imports",
      makeCall({ target: "createdCat.save", localHead: true }),
      [SCHEMA],
      "db.write",
      "medium",
    ],
    [
      "a document named after a schema class the file imports",
      makeCall({ target: "createdSession.save", localHead: true }),
      [SESSION_SCHEMA],
      "db.write",
      "medium",
    ],
    [
      "a session, beside a model of sessions, by the method only a session has",
      makeCall({ target: "session.withTransaction", localHead: true, argumentCount: 1 }),
      [SESSION_SCHEMA],
      "db.transaction",
      "medium",
    ],
    [
      "a document named as Mongoose names one",
      makeCall({ target: "doc.deleteOne", localHead: true }),
      [DEFAULT],
      "db.write",
      "medium",
    ],
    [
      "a typed call through a computed member",
      makeCall({ target: "models.find", receiverType: "Model", dynamicReceiver: true }),
      [TYPES],
      "db.read",
      "medium",
    ],
    [
      "a typed call with more arguments than its method takes",
      typed("this.catModel.find", "Model", 5),
      [TYPES],
      "db.read",
      "medium",
    ],
    [
      "Mongoose 6's create, a document an argument",
      typed("this.catModel.create", "Model", 3),
      [TYPES],
      "db.write",
      "high",
    ],
  ])("classifies %s", (_case, call, imports, effectId, confidence) => {
    expect(classify(call, imports)).toEqual({
      effectId,
      confidence,
      derivedBy: `effects-plugin:mongoose:${
        {
          "db.read": "read",
          "db.write": "write",
          "db.transaction": "tx",
          "db.migration": "migration",
        }[effectId]
      }`,
    })
  })

  it.each<[string, CallCandidate, readonly ImportEdge[]]>([
    ["what builds a query", typed("this.catModel.where", "Model", 1), [TYPES]],
    ["a query's own execution", typed("query.exec", "Query"), [TYPES]],
    [
      "a condition on a query, not the exists of a model",
      typed("query.exists", "Query", 1),
      [TYPES],
    ],
    [
      "a chain past its operation",
      through("this.catModel.find.sort", "this.catModel.find", 1),
      [NEST],
    ],
    ["a model's construction", makeCall({ target: "this.catModel", inNew: true }), [TYPES]],
    [
      "the end of a session's transaction",
      typed("session.commitTransaction", "ClientSession"),
      [TYPES],
    ],
    ["a connection made", makeCall({ target: "mongoose.connect", argumentCount: 1 }), [DEFAULT]],
    ["a transaction with no callback", typed("this.connection.transaction", "Connection"), [TYPES]],
    ["a findAndCount without its options", typed("Cat.findAndCount", "Model", 1), [TYPES]],
    [
      "a Mongoose type that is no receiver",
      typed("schema.remove", "Schema", 1),
      [importEdge({ source: "mongoose", symbols: ["Schema"] })],
    ],
    [
      "a receiver another library types",
      typed("this.userModel.find", "Repository"),
      [TYPEORM, NEST],
    ],
    ["a receiver a type the file declares holds", typed("this.cache.delete", "Map", 1), [TYPES]],
    [
      "an instance of what a module makes that is no model",
      typed("conn.save", "Conn"),
      [importedFromDb("Conn", { call: mongoose("default", "mongoose.createConnection") })],
    ],
    [
      "a name a module holds another package's value in",
      imported("redis.del", 1),
      [
        importedFromDb("redis", {
          call: { written: "createClient", source: "redis", imported: "createClient" },
        }),
      ],
    ],
    [
      "a capitalised import of a module that does not import Mongoose",
      imported("Post.find"),
      [importEdge({ source: "./post", symbols: ["Post"], upstream: new Map([["Post", ["zod"]]]) })],
    ],
    [
      "a model's name in a file that reaches no Mongoose",
      makeCall({ target: "this.catModel.find" }),
      [],
    ],
    [
      "a session of another package's, bound by its import",
      makeCall({ target: "session.startTransaction" }),
      [importEdge({ source: "neo4j-driver", symbols: ["session"] }), DEFAULT],
    ],
    [
      "a global no scope declares",
      makeCall({ target: "document.remove", unboundHead: true }),
      [DEFAULT],
    ],
    [
      "a service named after a class of a module that imports Mongoose",
      makeCall({ target: "catsService.remove", localHead: true, argumentCount: 1 }),
      [SERVICE],
    ],
    [
      "an array named after the model's plural",
      makeCall({ target: "cats.find", localHead: true, argumentCount: 1 }),
      [SCHEMA],
    ],
    [
      "a connection another package's call gives back",
      through("conn.transaction", "mysql.createConnection", 1),
      [importEdge({ source: "mysql", symbols: ["default as mysql"] }), DEFAULT],
    ],
    [
      "a method a session has not",
      makeCall({ target: "req.session.save", localHead: true }),
      [DEFAULT],
    ],
  ])("leaves alone %s", (_case, call, imports) => {
    expect(classify(call, imports)).toBeNull()
  })
})

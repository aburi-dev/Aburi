import { importEdge, makeCall, makeCtx } from "@aburi/test-support"
import type { CallCandidate, ImportEdge, ImportedValue, PackageReference } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { classifyTypeormCall } from "../src/index"

const TYPES = importEdge({
  source: "typeorm",
  symbols: [
    "Repository",
    "TreeRepository",
    "EntityManager",
    "DataSource",
    "Connection",
    "QueryRunner",
    "SelectQueryBuilder",
    "QueryBuilder",
  ],
})
const NAMESPACE = importEdge({ source: "typeorm", symbols: "*", namespaceBinding: "typeorm" })
const GLOBALS_02 = importEdge({
  source: "typeorm",
  symbols: ["getConnection", "getManager", "getRepository"],
})
const GLOBALS = importEdge({ source: "typeorm", symbols: ["getRepository", "createQueryBuilder"] })
/** A file that reaches TypeORM only through an entity it imports. */
const ENTITY = importEdge({
  source: "./user.entity",
  symbols: ["User"],
  upstream: new Map([["User", ["typeorm"]]]),
})
const MIKRO = importEdge({ source: "@mikro-orm/core", symbols: ["EntityRepository"] })

const typeorm = (imported: string, written = imported): PackageReference => ({
  written,
  source: "typeorm",
  imported,
})

/** `import { db } from "./db"`, where `./db` declares `db` to hold `value`. */
function importedDb(value: ImportedValue): ImportEdge {
  return importEdge({ source: "./db", symbols: ["db"], values: new Map([["db", value]]) })
}

const classify = (call: CallCandidate, imports: readonly ImportEdge[] = [TYPES]) =>
  classifyTypeormCall(call, makeCtx({ imports: [...imports] }))

const typed = (target: string, receiverType: string, argumentCount = 0) =>
  makeCall({ target, receiverType, argumentCount })

const through = (target: string, receiverCall: string) =>
  makeCall({ target, receiverCall: { target: receiverCall, line: 1 } })

describe("classifyTypeormCall — which calls reach the database, and how", () => {
  it.each<[string, CallCandidate, readonly ImportEdge[], string]>([
    ["a repository's find", typed("this.users.find", "Repository"), [TYPES], "db.read"],
    [
      "a tree repository's descendants",
      typed("this.tree.findDescendants", "TreeRepository"),
      [TYPES],
      "db.read",
    ],
    ["a repository's save", typed("this.users.save", "Repository"), [TYPES], "db.write"],
    ["a repository's softDelete", typed("users.softDelete", "Repository"), [TYPES], "db.write"],
    [
      "a type read off a namespace import",
      typed("this.users.exists", "typeorm.Repository"),
      [NAMESPACE],
      "db.read",
    ],
    ["a manager's insert", typed("this.em.insert", "EntityManager"), [TYPES], "db.write"],
    [
      "a manager's transaction",
      typed("manager.transaction", "EntityManager"),
      [TYPES],
      "db.transaction",
    ],
    [
      "a data source's transaction",
      typed("this.dataSource.transaction", "DataSource"),
      [TYPES],
      "db.transaction",
    ],
    [
      "0.2's Connection",
      typed("this.connection.transaction", "Connection"),
      [TYPES],
      "db.transaction",
    ],
    [
      "a data source's migrations",
      typed("source.runMigrations", "DataSource"),
      [TYPES],
      "db.migration",
    ],
    [
      "a query runner's transaction",
      typed("queryRunner.startTransaction", "QueryRunner"),
      [TYPES],
      "db.transaction",
    ],
    [
      "a migration's change to the schema",
      typed("queryRunner.addColumn", "QueryRunner", 2),
      [TYPES],
      "db.migration",
    ],
    [
      "a migration's look at the schema",
      typed("runner.hasTable", "QueryRunner", 1),
      [TYPES],
      "db.read",
    ],
    [
      "a query runner's clearTable",
      typed("runner.clearTable", "QueryRunner", 1),
      [TYPES],
      "db.write",
    ],
    ["a select builder's rows", typed("qb.getMany", "SelectQueryBuilder"), [TYPES], "db.read"],
    ["a select builder's execute", typed("qb.execute", "SelectQueryBuilder"), [TYPES], "db.read"],
    ["any builder's count", typed("qb.getCount", "QueryBuilder"), [TYPES], "db.read"],
    [
      "a workspace class that inherits find from Repository",
      makeCall({
        target: "this.users.find",
        receiverType: "UsersRepository",
        inheritedFrom: typeorm("Repository"),
      }),
      [importEdge({ source: "./users.repository", symbols: ["UsersRepository"] })],
      "db.read",
    ],
    [
      "an Active Record entity's save",
      makeCall({ target: "user.save", receiverType: "User", inheritedFrom: typeorm("BaseEntity") }),
      [ENTITY],
      "db.write",
    ],
    [
      "a repository a data source gives back",
      through("this.dataSource.getRepository.findOneBy", "this.dataSource.getRepository"),
      [TYPES],
      "db.read",
    ],
    [
      "a repository extend adds methods to",
      through("UserRepository.find", "dataSource.getRepository.extend"),
      [TYPES],
      "db.read",
    ],
    [
      "a repository 0.3's getRepository gives back",
      through("getRepository.find", "getRepository"),
      [GLOBALS],
      "db.read",
    ],
    [
      "a query runner a data source makes",
      through("runner.startTransaction", "this.dataSource.createQueryRunner"),
      [ENTITY],
      "db.transaction",
    ],
    [
      "a builder's chain",
      through("this.users.createQueryBuilder.where.getMany", "this.users.createQueryBuilder.where"),
      [TYPES],
      "db.read",
    ],
    [
      "a builder a const holds",
      through("query.getManyAndCount", "this.users.createQueryBuilder"),
      [TYPES],
      "db.read",
    ],
    [
      "a builder's insert",
      through(
        "this.users.createQueryBuilder.insert.into.values.execute",
        "this.users.createQueryBuilder.insert.into.values",
      ),
      [TYPES],
      "db.write",
    ],
    [
      "a builder's update",
      through(
        "dataSource.createQueryBuilder.update.set.execute",
        "dataSource.createQueryBuilder.update.set",
      ),
      [TYPES],
      "db.write",
    ],
    [
      "a builder's select, run with execute",
      through(
        "this.users.createQueryBuilder.select.execute",
        "this.users.createQueryBuilder.select",
      ),
      [TYPES],
      "db.read",
    ],
    [
      "a relation added to",
      through(
        "manager.createQueryBuilder.relation.of.add",
        "manager.createQueryBuilder.relation.of",
      ),
      [TYPES],
      "db.write",
    ],
    [
      "a relation loaded",
      through(
        "manager.createQueryBuilder.relation.of.loadMany",
        "manager.createQueryBuilder.relation.of",
      ),
      [TYPES],
      "db.read",
    ],
    [
      "0.3's createQueryBuilder",
      through("createQueryBuilder.where.getOne", "createQueryBuilder.where"),
      [GLOBALS],
      "db.read",
    ],
    [
      "a data source another module holds",
      makeCall({ target: "db.transaction", importedReceiver: true }),
      [importedDb({ type: typeorm("DataSource") })],
      "db.transaction",
    ],
    [
      "the manager of a data source another module holds",
      makeCall({ target: "db.manager.find", importedReceiver: true }),
      [importedDb({ type: typeorm("DataSource") })],
      "db.read",
    ],
    [
      "a repository another module holds from 0.3's getRepository",
      makeCall({ target: "db.save", importedReceiver: true }),
      [importedDb({ call: typeorm("getRepository") })],
      "db.write",
    ],
    [
      "a repository by its name",
      makeCall({ target: "this.usersRepository.find" }),
      [ENTITY],
      "db.read",
    ],
    ["a repo by its name", makeCall({ target: "userRepo.delete" }), [ENTITY], "db.write"],
    [
      "a manager by its name",
      makeCall({ target: "manager.save", localHead: true }),
      [ENTITY],
      "db.write",
    ],
    [
      "an entity manager by its name",
      makeCall({ target: "this.entityManager.remove" }),
      [ENTITY],
      "db.write",
    ],
    ["em", makeCall({ target: "em.findOneBy", localHead: true }), [ENTITY], "db.read"],
    [
      "a transaction's manager by its name",
      makeCall({ target: "transactionalEntityManager.save", localHead: true }),
      [ENTITY],
      "db.write",
    ],
    [
      "a data source by its name",
      makeCall({ target: "this.dataSource.transaction" }),
      [ENTITY],
      "db.transaction",
    ],
    [
      "a data source's manager",
      makeCall({ target: "AppDataSource.manager.find" }),
      [ENTITY],
      "db.read",
    ],
    [
      "a query runner's manager",
      makeCall({ target: "queryRunner.manager.save" }),
      [ENTITY],
      "db.write",
    ],
    [
      "a query runner by its name",
      makeCall({ target: "queryRunner.startTransaction" }),
      [ENTITY],
      "db.transaction",
    ],
    ["qb", makeCall({ target: "qb.getRawMany", localHead: true }), [ENTITY], "db.read"],
    [
      "qb, which a workspace method gives back",
      makeCall({
        target: "qb.getManyAndCount",
        localHead: true,
        receiverCall: { target: "this.listQueryBuilder.build", line: 1 },
      }),
      [ENTITY],
      "db.read",
    ],
    [
      "a query builder by its name",
      makeCall({ target: "this.queryBuilder.getOne" }),
      [ENTITY],
      "db.read",
    ],
    [
      "a builder its name places, continued to a write",
      makeCall({
        target: "qb.update.set.where.execute",
        localHead: true,
        receiverCall: { target: "qb.update.set.where", line: 1 },
      }),
      [ENTITY],
      "db.write",
    ],
    [
      "a builder its name places, continued to a select's read",
      makeCall({
        target: "qb.orderBy.getMany",
        localHead: true,
        receiverCall: { target: "qb.orderBy", line: 1 },
      }),
      [ENTITY],
      "db.read",
    ],
    [
      "a relation a builder its name places loads",
      makeCall({ target: "qb.relation.of.loadMany", localHead: true }),
      [ENTITY],
      "db.read",
    ],
    [
      "the call a receiver is the result of, over what its name says",
      makeCall({
        target: "repo.startTransaction",
        localHead: true,
        receiverCall: { target: "this.dataSource.createQueryRunner", line: 1 },
      }),
      [ENTITY],
      "db.transaction",
    ],
    [
      "a name in a file that imports only @nestjs/typeorm",
      makeCall({ target: "this.usersRepository.find" }),
      [importEdge({ source: "@nestjs/typeorm", symbols: ["InjectRepository"] })],
      "db.read",
    ],
    ...(
      [
        [
          "getConnection().createQueryBuilder().delete()",
          "getConnection.createQueryBuilder.delete.from.where.execute",
          "db.write",
        ],
        [
          "getRepository(User).createQueryBuilder()",
          "getRepository.createQueryBuilder.where.getOne",
          "db.read",
        ],
        [
          "getManager().createQueryBuilder().update()",
          "getManager.createQueryBuilder.update.set.execute",
          "db.write",
        ],
        [
          "getConnection().createQueryRunner()",
          "getConnection.createQueryRunner.startTransaction",
          "db.transaction",
        ],
        ["getRepository(User).extend(…)", "getRepository.extend.findBy", "db.read"],
      ] as const
    ).map(([label, target, effectId]): [string, CallCandidate, ImportEdge[], string] => [
      `a chain that ${label}, through the functions 0.2 exports`,
      through(target, target.slice(0, target.lastIndexOf("."))),
      [GLOBALS_02],
      effectId,
    ]),
    [
      "a builder another module holds, made through an exported function",
      makeCall({ target: "db.getMany", importedReceiver: true }),
      [importedDb({ call: typeorm("getRepository", "getRepository.createQueryBuilder") })],
      "db.read",
    ],
  ])("classifies %s", (_, call, imports, effectId) => {
    expect(classify(call, imports)).toMatchObject({ effectId, confidence: "high" })
  })

  it.each<[string, CallCandidate, readonly ImportEdge[]]>([
    ["a repository's raw query", typed("this.users.query", "Repository", 1), [TYPES]],
    ["a manager's raw query", makeCall({ target: "manager.query", argumentCount: 1 }), [ENTITY]],
    ["a data source's sql tag", typed("this.dataSource.sql", "DataSource", 1), [TYPES]],
    ["a query runner's raw query", typed("queryRunner.query", "QueryRunner", 1), [TYPES]],
  ])("declines %s whose SQL the call does not spell", (_, call, imports) => {
    expect(classify(call, imports)).toEqual({ declined: "effects-plugin:typeorm:raw-query" })
  })

  it.each<[string, Partial<CallCandidate>, string, string[]]>([
    [
      "a delete",
      { literalArgs: ["DELETE FROM users WHERE id = $1", null] },
      "db.write",
      ["delete", "where"],
    ],
    [
      "a template",
      { literalArgs: [null], templateArgs: [["select * from users where id = ", ""]] },
      "db.read",
      ["select", "where"],
    ],
  ])("reads %s a raw query spells", (_, overrides, effectId, clauses) => {
    const call = { ...typed("this.users.query", "Repository", 1), ...overrides }
    expect(classify(call, [TYPES])).toMatchObject({ effectId, confidence: "high", clauses })
  })

  it("leaves a raw query that ends a transaction alone", () => {
    const call = { ...typed("queryRunner.query", "QueryRunner", 1), literalArgs: ["COMMIT"] }
    expect(classify(call, [TYPES])).toBeNull()
  })

  it.each<[string, CallCandidate, readonly ImportEdge[]]>([
    ["a builder its name places", makeCall({ target: "qb.execute", localHead: true }), [ENTITY]],
    [
      "a builder its name places, continued by calls that build no write",
      makeCall({ target: "qb.where.orderBy.execute", localHead: true }),
      [ENTITY],
    ],
    ["a builder of any query", typed("qb.execute", "QueryBuilder"), [TYPES]],
  ])("declines execute on %s, which runs whatever it built", (_, call, imports) => {
    expect(classify(call, imports)).toEqual({ declined: "effects-plugin:typeorm:query-builder" })
  })

  it.each<[string, CallCandidate, readonly ImportEdge[]]>([
    ["a method no query runs through", typed("this.users.create", "Repository"), [TYPES]],
    ["a builder's start", typed("this.users.createQueryBuilder", "Repository"), [TYPES]],
    [
      "a builder's condition",
      through("this.users.createQueryBuilder.where", "this.users.createQueryBuilder"),
      [TYPES],
    ],
    ["a builder's SQL", typed("qb.getSql", "SelectQueryBuilder"), [TYPES]],
    ["the end of a transaction", typed("queryRunner.commitTransaction", "QueryRunner"), [TYPES]],
    ["a repository's maker", typed("this.dataSource.getRepository", "DataSource"), [TYPES]],
    [
      "a relation builder's execute",
      through(
        "manager.createQueryBuilder.relation.of.execute",
        "manager.createQueryBuilder.relation.of",
      ),
      [TYPES],
    ],
    [
      "a construction",
      makeCall({ target: "this.users.find", receiverType: "Repository", inNew: true }),
      [TYPES],
    ],
    ["a call of a bare name", makeCall({ target: "find" }), [TYPES]],
    [
      "a receiver declared with another type, whatever it is named",
      typed("this.repoCache.delete", "Map"),
      [TYPES],
    ],
    [
      "a receiver declared with another library's repository",
      typed("this.usersRepository.find", "EntityRepository"),
      [MIKRO, TYPES],
    ],
    [
      "a workspace class that inherits from no TypeORM class",
      typed("this.usersRepository.find", "UsersRepository"),
      [importEdge({ source: "./users.repository", symbols: ["UsersRepository"] }), TYPES],
    ],
    [
      "a receiver another call gives back, which no name places",
      through("cache.delete", "makeCache"),
      [TYPES],
    ],
    [
      "a builder a workspace method gives back, read straight off the call",
      through("this.listQueryBuilder.build.getMany", "this.listQueryBuilder.build"),
      [TYPES],
    ],
    [
      "a method named like a maker in a file that reaches no TypeORM",
      through("this.dataSource.getRepository.find", "this.dataSource.getRepository"),
      [],
    ],
    [
      "a value another module holds from another library",
      makeCall({ target: "dataSource.transaction", importedReceiver: true }),
      [
        importEdge({
          source: "./db",
          symbols: ["dataSource"],
          values: new Map([
            ["dataSource", { type: { written: "Knex", source: "knex", imported: "Knex" } }],
          ]),
        }),
        TYPES,
      ],
    ],
    ["a list", makeCall({ target: "users.find", localHead: true }), [ENTITY]],
    ["a cache manager", makeCall({ target: "this.cacheManager.clear" }), [ENTITY]],
    [
      "a Prisma model named like a receiver",
      makeCall({ target: "prisma.manager.update" }),
      [ENTITY],
    ],
    ["a Prisma model behind a db client", makeCall({ target: "this.db.manager.delete" }), [ENTITY]],
    [
      "Prisma's and Drizzle's name for a transaction",
      makeCall({ target: "tx.save", localHead: true }),
      [ENTITY],
    ],
    [
      "a name in a file that reaches no TypeORM",
      makeCall({ target: "this.usersRepository.find" }),
      [],
    ],
    [
      "a name imported from a module that reaches no TypeORM",
      makeCall({ target: "usersRepository.find", importedReceiver: true }),
      [
        importEdge({
          source: "./memory",
          symbols: ["usersRepository"],
          upstream: new Map([["usersRepository", []]]),
        }),
        ENTITY,
      ],
    ],
  ])("leaves %s alone", (_, call, imports) => {
    expect(classify(call, imports)).toBeNull()
  })

  it.each<[string, CallCandidate]>([
    ["a repository", typed("this.users.find", "Repository", 2)],
    ["a manager, which takes the entity first", typed("manager.find", "EntityManager", 3)],
    ["a builder", typed("qb.getMany", "SelectQueryBuilder", 1)],
  ])("gives a call on %s with more arguments than it takes medium", (_, call) => {
    expect(classify(call)).toMatchObject({ confidence: "medium" })
  })

  it.each<[string, CallCandidate, string]>([
    ["a read", typed("this.users.find", "Repository"), "effects-plugin:typeorm:read"],
    ["a write", typed("this.users.save", "Repository"), "effects-plugin:typeorm:write"],
    ["a transaction", typed("source.transaction", "DataSource"), "effects-plugin:typeorm:tx"],
    [
      "a migration",
      typed("runner.dropTable", "QueryRunner", 1),
      "effects-plugin:typeorm:migration",
    ],
  ])("tags %s", (_, call, derivedBy) => {
    expect(classify(call)).toMatchObject({ derivedBy })
  })
})

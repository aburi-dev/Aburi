import { PluginInputError } from "@aburi/plugin-registry"
import { classifyInputsAround } from "@aburi/test-harness"
import { errorFrom, importEdge, makeCall, makeCtx } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { classifyPrismaCall } from "../src/index"
import { makePrismaImport } from "./fixtures/context"

const ctx = makeCtx({ imports: [makePrismaImport()] })

describe("classifyPrismaCall — delegate and transaction calls", () => {
  it.each([
    "findUnique",
    "findUniqueOrThrow",
    "findFirst",
    "findFirstOrThrow",
    "findMany",
    "count",
    "aggregate",
    "groupBy",
    "findRaw",
  ])("classifies prisma.user.%s as db.read", (method) => {
    expect(classifyPrismaCall(makeCall({ target: `prisma.user.${method}` }), ctx)).toEqual({
      effectId: "db.read",
      confidence: "high",
      derivedBy: "effects-plugin:prisma:read",
      clauses: [],
    })
  })

  it.each([
    "create",
    "createMany",
    "createManyAndReturn",
    "update",
    "updateMany",
    "updateManyAndReturn",
    "upsert",
    "delete",
    "deleteMany",
  ])("classifies prisma.invoice.%s as db.write", (method) => {
    expect(classifyPrismaCall(makeCall({ target: `prisma.invoice.${method}` }), ctx)).toEqual({
      effectId: "db.write",
      confidence: "high",
      derivedBy: "effects-plugin:prisma:write",
      clauses: [],
    })
  })

  it.each(["prisma.$transaction", "this.prisma.$transaction", "services.prisma.$transaction"])(
    "classifies %s as db.transaction",
    (target) => {
      expect(classifyPrismaCall(makeCall({ target }), ctx)).toEqual({
        effectId: "db.transaction",
        confidence: "high",
        derivedBy: "effects-plugin:prisma:tx",
      })
    },
  )
})

describe("classifyPrismaCall — receiver identification", () => {
  it.each([
    "prisma.user.findMany",
    "this.prisma.user.create",
    "db.user.update",
    "this.prismaClient.user.upsert",
    "container.services.prisma.user.findMany",
    "tx.user.create",
  ])("keeps %s, a receiver Prisma is written with, at high", (target) => {
    expect(classifyPrismaCall(makeCall({ target }), ctx)).toMatchObject({ confidence: "high" })
  })

  it("still classifies an unrecognized receiver, at medium — recall is not the price", () => {
    expect(classifyPrismaCall(makeCall({ target: "this.repo.user.create" }), ctx)).toEqual({
      effectId: "db.write",
      confidence: "medium",
      derivedBy: "effects-plugin:prisma:write",
      clauses: [],
    })
  })

  it("caps a dynamic receiver at medium", () => {
    const result = classifyPrismaCall(
      makeCall({ target: "getPrisma.user.create", dynamicReceiver: true }),
      ctx,
    )
    expect(result).toMatchObject({ effectId: "db.write", confidence: "medium" })
  })

  it("applies the same tiering to $transaction", () => {
    expect(classifyPrismaCall(makeCall({ target: "prisma.$transaction" }), ctx)).toMatchObject({
      confidence: "high",
    })
    expect(classifyPrismaCall(makeCall({ target: "queue.$transaction" }), ctx)).toMatchObject({
      confidence: "medium",
    })
  })

  it("returns null for a delegate verb called with a literal — no delegate takes one", () => {
    expect(
      classifyPrismaCall(
        makeCall({ target: "this.cache.items.delete", argumentCount: 1, literalArgs: ["session"] }),
        ctx,
      ),
    ).toBeNull()
  })

  it("downgrades a delegate verb called with two arguments rather than dropping it", () => {
    const result = classifyPrismaCall(
      makeCall({ target: "prisma.user.update", argumentCount: 2, literalArgs: [null, null] }),
      ctx,
    )
    expect(result).toMatchObject({ effectId: "db.write", confidence: "medium" })
  })

  it("keeps $transaction(fn, options) at high — its signature takes two arguments", () => {
    const result = classifyPrismaCall(
      makeCall({ target: "prisma.$transaction", argumentCount: 2, literalArgs: [null, null] }),
      ctx,
    )
    expect(result).toMatchObject({ effectId: "db.transaction", confidence: "high" })
  })
})

describe("classifyPrismaCall — a model segment that names nothing", () => {
  it.each(["prisma.<computed>.create", "this.prisma.<computed>.update"])(
    "keeps the write on %s, whose receiver names a client, at the tier the flag sets",
    (target) => {
      expect(classifyPrismaCall(makeCall({ target, dynamicReceiver: true }), ctx)).toMatchObject({
        effectId: "db.write",
        confidence: "medium",
      })
    },
  )

  it.each(["queues.<computed>.upsert", "sets.<computed>.delete", "router.<computed>.create"])(
    "does not let the sentinel buy the delegate shape for %s",
    (target) => {
      expect(classifyPrismaCall(makeCall({ target, dynamicReceiver: true }), ctx)).toBeNull()
    },
  )

  it("returns null when the verb itself is the segment that names nothing", () => {
    expect(
      classifyPrismaCall(
        makeCall({ target: "prisma.user.<computed>", dynamicReceiver: true }),
        ctx,
      ),
    ).toBeNull()
  })
})

describe("classifyPrismaCall — a model segment that is a client word", () => {
  it.each([
    "this.db.delete",
    "this.db.update",
    "this.database.findMany",
    "services.orm.create",
    "this.tx.upsert",
    "this.trx.deleteMany",
    "this.prisma.create",
    "this.drizzle.delete",
    "this.conn.delete",
    "ctx.connection.update",
  ])(
    "returns null for %s, with no client in front of it, so another ORM can claim it",
    (target) => {
      expect(classifyPrismaCall(makeCall({ target, argumentCount: 1 }), ctx)).toBeNull()
    },
  )

  it.each([
    ["prisma.dbLog.create", "db.write", "whose model only mentions a client word"],
    ["tx.ormMapping.findMany", "db.read", "whose model only mentions a client word"],
    ["prisma.database.findMany", "db.read", "whose model is a client word behind a client"],
    ["this.prisma.tx.create", "db.write", "whose model is a client word behind a client"],
    ["prisma.db.create", "db.write", "whose model is a client word behind a client"],
    [
      "this.prismaService.connection.findMany",
      "db.read",
      "whose model is a client word behind a client",
    ],
  ])("still classifies %s at high, %s", (target, effectId) => {
    expect(classifyPrismaCall(makeCall({ target }), ctx)).toMatchObject({
      effectId,
      confidence: "high",
    })
  })
})

describe("classifyPrismaCall — TypeORM's receivers, which have a delegate's shape", () => {
  const reachingTypeorm = makeCtx({
    imports: [makePrismaImport(), importEdge({ source: "typeorm", symbols: ["Repository"] })],
  })

  it.each([
    "this.usersRepository.update",
    "this.userRepo.delete",
    "this.dataSource.manager.update",
    "this.client.manager.findMany",
    "this.entityManager.upsert",
    "this.mongoManager.delete",
    "this.queryBuilder.delete",
    "this.em.count",
  ])(
    "returns null for %s in a file that reaches TypeORM, whose model segment names a TypeORM receiver",
    (target) => {
      expect(classifyPrismaCall(makeCall({ target, argumentCount: 1 }), reachingTypeorm)).toBeNull()
    },
  )

  it.each([
    ["a TypeORM type", makeCall({ target: "this.users.update", receiverType: "Repository" })],
    [
      "a workspace class that inherits the member from a TypeORM class",
      makeCall({
        target: "this.users.update",
        receiverType: "UsersRepository",
        inheritedFrom: { written: "Repository", source: "typeorm", imported: "Repository" },
      }),
    ],
    [
      "a class the scan cannot find, under a name TypeORM gives a receiver",
      makeCall({ target: "this.usersRepository.delete", receiverType: "UsersRepository" }),
    ],
  ])("returns null for a receiver declared with %s", (_label, call) => {
    expect(classifyPrismaCall(call, reachingTypeorm)).toBeNull()
  })

  it.each(["this.usersRepository.findMany", "this.repo.create", "client.repository.create"])(
    "still classifies %s in a file that reaches no TypeORM",
    (target) => {
      expect(classifyPrismaCall(makeCall({ target }), ctx)).toMatchObject({
        derivedBy: expect.stringMatching(/^effects-plugin:prisma:/),
      })
    },
  )

  it("still classifies a receiver declared as a Prisma delegate, whatever TypeORM names it", () => {
    const call = makeCall({
      target: "this.usersRepository.findMany",
      receiverType: "Prisma.UserDelegate",
    })
    const imports = [
      importEdge({ source: "@prisma/client", symbols: ["Prisma"] }),
      importEdge({ source: "typeorm", symbols: ["Repository"] }),
    ]
    expect(classifyPrismaCall(call, makeCtx({ imports }))).toMatchObject({
      effectId: "db.read",
      confidence: "high",
    })
  })

  it.each(["prisma.manager.update", "this.prisma.manager.delete", "tx.managerNote.create"])(
    "still classifies %s, behind a Prisma client or with a model TypeORM names nothing by",
    (target) => {
      expect(classifyPrismaCall(makeCall({ target }), reachingTypeorm)).toMatchObject({
        derivedBy: expect.stringMatching(/^effects-plugin:prisma:/),
      })
    },
  )
})

describe("classifyPrismaCall — calls that are not Prisma's", () => {
  it.each([
    ["no import at all", []],
    ["another ORM", [{ source: "drizzle-orm", symbols: ["*"], line: 1, dynamic: false }]],
  ])("returns null in a file that imports %s instead of @prisma/client", (_label, imports) => {
    expect(
      classifyPrismaCall(makeCall({ target: "prisma.user.findMany" }), makeCtx({ imports })),
    ).toBeNull()
  })

  it.each([
    ["findMany", "a bare identifier"],
    ["router.create", "a two-segment call reusing a delegate verb"],
    ["list.findMany", "a two-segment call reusing a delegate verb"],
    ["queue.upsert", "a two-segment call reusing a delegate verb"],
    ["prisma.user.executeRaw", "a method outside the delegate surface"],
    ["prisma.user.someHelper", "a method outside the delegate surface"],
    ["prisma.$transactional", "a near-miss of $transaction"],
    ["$transaction", "$transaction with no client"],
  ])("returns null for %s — %s", (target) => {
    expect(classifyPrismaCall(makeCall({ target }), ctx)).toBeNull()
  })

  it.each([
    "prisma.$queryRaw",
    "prisma.$queryRawUnsafe",
    "prisma.$queryRawTyped",
    "this.prisma.$executeRaw",
    "tx.$executeRawUnsafe",
    "prisma.$runCommandRaw",
    "prisma.user.aggregateRaw",
    "this.prisma.order.aggregateRaw",
  ])("declines %s — whether it reads or writes is in the query it is handed", (target) => {
    expect(classifyPrismaCall(makeCall({ target, argumentCount: 1 }), ctx)).toEqual({
      declined: "effects-plugin:prisma:raw-query",
    })
  })

  it("declines no raw query without a client, or in a file that imports no Prisma", () => {
    expect(classifyPrismaCall(makeCall({ target: "$queryRaw" }), ctx)).toBeNull()
    expect(classifyPrismaCall(makeCall({ target: "events.aggregateRaw" }), ctx)).toBeNull()
    expect(classifyPrismaCall(makeCall({ target: "this.db.aggregateRaw" }), ctx)).toBeNull()
    expect(
      classifyPrismaCall(makeCall({ target: "prisma.$queryRaw" }), makeCtx({ imports: [] })),
    ).toBeNull()
  })
})

describe("classifyPrismaCall — upstream contract violations", () => {
  const path = "src/services/x.ts"

  it.each([
    ["", "CallCandidate.target is empty"],
    ["prisma..create", 'CallCandidate.target "prisma..create" has empty segment(s)'],
    [".create", 'CallCandidate.target ".create" has empty segment(s)'],
    ["prisma.user.", 'CallCandidate.target "prisma.user." has empty segment(s)'],
  ])(
    "throws on the malformed target %j, naming itself and the file, before the import gate",
    async (target, message) => {
      for (const imports of [[makePrismaImport()], []]) {
        const error = await errorFrom(PluginInputError, () =>
          classifyPrismaCall(makeCall({ target }), makeCtx({ imports, path })),
        )
        expect(error).toMatchObject({
          message: expect.stringContaining(`effects-prisma (${path}): ${message}`),
          code: "unnormalized-callee",
          plugin: "effects-prisma",
          filePath: path,
        })
      }
    },
  )

  it("throws on an import edge with an empty source rather than skipping it", async () => {
    const brokenEdge = makeCtx({
      imports: [{ source: "", symbols: ["PrismaClient"], line: 4, dynamic: false }],
      path,
    })
    const error = await errorFrom(PluginInputError, () =>
      classifyPrismaCall(makeCall({ target: "prisma.user.create" }), brokenEdge),
    )
    expect(error).toMatchObject({
      message: expect.stringContaining(
        `effects-prisma (${path}, line 4): ImportEdge.source is empty`,
      ),
      code: "unnormalized-import-source",
      plugin: "effects-prisma",
      filePath: path,
    })
  })

  it("leaves the CallCandidate and the ClassifyContext as it found them", () => {
    const { before, after } = classifyInputsAround(
      classifyPrismaCall,
      makeCall({ target: "prisma.user.findMany", literalArgs: ["value"] }),
      ctx,
    )
    expect(after).toEqual(before)
  })
})

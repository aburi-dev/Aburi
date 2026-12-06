import { importEdge, symbolId } from "@aburi/test-support"
import {
  ABSTRACT_DECLARATION_DERIVED_BY,
  type Injection,
  type Symbol as IRSymbol,
  type ProviderRegistration,
} from "@aburi/types"
import { describe, expect, it } from "vitest"
import { makeCallSiteKey, makeSymbolCallKey } from "../src/call-site"
import { resolveCallGraph } from "../src/callgraph"
import { edgesOf, type ImportClause } from "./fixtures/callgraph"
import { makeSymbol, type SymbolOverrides } from "./fixtures/ir"

const SERVICE_FILE = "src/users.service.ts"
const SERVICE = `ts:${SERVICE_FILE}#UsersService`
const CONSTRUCTOR = `${SERVICE}.constructor`
const CALLER = `${SERVICE}.create`
const TARGET = "this.repo.save"
const LINE = 9

const INTERFACE = "ts:src/repo.ts#UserRepository"
const PRISMA = "ts:src/prisma.ts#PrismaUserRepository"
const MEMORY = "ts:src/memory.ts#MemoryUserRepository"
const FAKE = "ts:src/users.test.ts#FakeUserRepository"
const BASE_SERVICE = "ts:src/base.service.ts#BaseService"
const USERS_REPOSITORY = "ts:src/users.repository.ts#UsersRepository"
const CACHED = "ts:src/users.repository.ts#CachedUsersRepository"
const REPLICA = "ts:src/users.repository.ts#ReplicaUsersRepository"
const ADMIN_SERVICE = `ts:${SERVICE_FILE}#AdminUsersService`
const OWNER_SERVICE = `ts:${SERVICE_FILE}#OwnerUsersService`
const FAKE_SERVICE = "ts:src/users.test.ts#FakeUsersService"
const APP_MODULE = "ts:src/app.module.ts#AppModule"
const LEGACY_MODULE = "ts:src/legacy.module.ts#LegacyModule"
const TEST_MODULE = "ts:src/users.test.ts#TestModule"

const EXPORTED = { derivedBy: ["export-keyword"] }
const DROPPED = { dropped: true, dropReason: "cat-b:trivial" } as const

const exported = (id: string, overrides: SymbolOverrides = {}) =>
  makeSymbol(id, { kind: "class", ...EXPORTED, ...overrides })
const save = (owner: string, overrides: SymbolOverrides = {}) =>
  makeSymbol(`${owner}.save`, { kind: "method", ...overrides })

const WORKSPACE: readonly IRSymbol[] = [
  makeSymbol("ts:src/tokens.ts#USER_REPO", { kind: "const", ...EXPORTED, ...DROPPED }),
  makeSymbol("ts:src/tokens.ts#USER_REPO_ALIAS", { kind: "const", ...EXPORTED, ...DROPPED }),
  exported(INTERFACE, { kind: "interface", dropped: true, dropReason: "interface (data model)" }),
  exported(PRISMA),
  save(PRISMA),
  exported(MEMORY),
  save(MEMORY),
  exported(FAKE),
  save(FAKE),
  exported(USERS_REPOSITORY),
  save(USERS_REPOSITORY),
  exported(APP_MODULE, DROPPED),
  exported(LEGACY_MODULE, DROPPED),
  exported(TEST_MODULE, DROPPED),
]

const IMPLEMENTS = ["UserRepository"]

const IMPORTS: Readonly<Record<string, readonly ImportClause[]>> = {
  [SERVICE_FILE]: [
    { source: "./tokens", symbols: ["USER_REPO", "USER_REPO_ALIAS"] },
    { source: "./repo", symbols: ["UserRepository"] },
    { source: "./base.service", symbols: ["BaseService"] },
    { source: "./users.repository", symbols: ["UsersRepository"] },
  ],
  "src/prisma.ts": [{ source: "./repo", symbols: ["UserRepository"] }],
  "src/memory.ts": [{ source: "./repo", symbols: ["UserRepository"] }],
  "src/base.service.ts": [{ source: "./tokens", symbols: ["USER_REPO"] }],
  "src/app.module.ts": [
    { source: "./tokens", symbols: ["USER_REPO as REPOSITORY"] },
    { source: "./prisma", symbols: ["PrismaUserRepository"] },
    { source: "./memory", symbols: ["MemoryUserRepository"] },
    { source: "./users.repository", symbols: ["UsersRepository", "CachedUsersRepository"] },
  ],
  "src/legacy.module.ts": [
    { source: "./tokens", symbols: ["USER_REPO", "USER_REPO_ALIAS"] },
    { source: "./memory", symbols: ["MemoryUserRepository"] },
    { source: "./prisma", symbols: ["PrismaUserRepository"] },
    { source: "./users.repository", symbols: ["ReplicaUsersRepository"] },
  ],
  "src/users.repository.ts": [{ source: "./prisma", symbols: ["PrismaUserRepository"] }],
  "src/users.test.ts": [
    { source: "./tokens", symbols: ["USER_REPO", "USER_REPO_ALIAS"] },
    { source: "./repo", symbols: ["UserRepository"] },
    { source: "./users.service", symbols: ["UsersService"] },
  ],
}

const byName = (name: string) => ({ name })
const useClass = (token: string, name: string): ProviderRegistration => ({
  token: byName(token),
  provides: { class: name },
})
const useExisting = (token: string, existing: string): ProviderRegistration => ({
  token: byName(token),
  provides: { token: byName(existing) },
})
const PRISMA_REGISTERED = { [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")] }
const constructorOf = (owner: string) =>
  makeSymbol(`${owner}.constructor`, { kind: "constructor", ...DROPPED })

interface Case {
  /** The constructor's injections; by default `repo` filled by `USER_REPO`. */
  injections?: Readonly<Record<string, readonly Injection[]>>
  /** By module id: what it registers. */
  providers?: Readonly<Record<string, readonly ProviderRegistration[]>>
  symbols?: readonly IRSymbol[]
  /** The declared type of the receiver; `UserRepository`, which two classes implement, by default. */
  type?: string
  heritages?: Readonly<Record<string, string>>
  callerInTests?: true
  thisBinding?: "instance" | "class" | null
}

function resolveInjected({
  injections = { [CONSTRUCTOR]: [{ member: "repo", token: byName("USER_REPO") }] },
  providers = {},
  symbols = [],
  type = "UserRepository",
  heritages = {},
  callerInTests,
  thisBinding = "instance",
}: Case) {
  const site = makeCallSiteKey(SERVICE_FILE, LINE, TARGET)
  return resolveCallGraph({
    symbols: [
      exported(SERVICE),
      makeSymbol(CONSTRUCTOR, { kind: "constructor", ...DROPPED }),
      makeSymbol(CALLER, {
        kind: "method",
        calls: [{ target: TARGET, line: LINE, resolved: null }],
      }),
      ...WORKSPACE,
      ...symbols,
    ],
    importsByFile: new Map(
      Object.entries(IMPORTS).map(([file, clauses]) => [file, clauses.map(importEdge)]),
    ),
    declaredReceiverTypes: new Map([[makeSymbolCallKey(CALLER, LINE, TARGET), type]]),
    declaredInterfaces: new Map(
      [PRISMA, MEMORY, FAKE].map((owner) => [symbolId(owner), IMPLEMENTS]),
    ),
    classHeritages: new Map(
      Object.entries(heritages).map(([id, superclass]) => [
        symbolId(id),
        { superclass, instanceMembers: [] },
      ]),
    ),
    isTestFile: (file) => file.endsWith(".test.ts") || callerInTests === true,
    thisBindings: {
      instance: new Set(thisBinding === "instance" ? [site] : []),
      class: new Set(thisBinding === "class" ? [site] : []),
    },
    injections: new Map(
      Object.entries(injections).map(([id, injected]) => [symbolId(id), injected]),
    ),
    providers: new Map(
      Object.entries(providers).map(([id, registered]) => [symbolId(id), registered]),
    ),
  })
}

describe("a call through a member a framework's container fills", () => {
  it.each<[string, Case, string]>([
    [
      "the class a module registers under the token, imported under another name there",
      { providers: { [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")] } },
      `${PRISMA}.save`,
    ],
    [
      "the class a module registers under a string token",
      {
        injections: { [CONSTRUCTOR]: [{ member: "repo", token: { literal: "USER_REPO" } }] },
        providers: {
          [APP_MODULE]: [
            { token: { literal: "USER_REPO" }, provides: { class: "PrismaUserRepository" } },
          ],
        },
      },
      `${PRISMA}.save`,
    ],
    [
      "the class a module registers under the token another module registers the injected one to",
      {
        injections: { [CONSTRUCTOR]: [{ member: "repo", token: byName("USER_REPO_ALIAS") }] },
        providers: {
          [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")],
          [LEGACY_MODULE]: [
            { token: byName("USER_REPO_ALIAS"), provides: { token: byName("USER_REPO") } },
          ],
        },
      },
      `${PRISMA}.save`,
    ],
    [
      "the class two modules register under the token",
      {
        providers: {
          [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")],
          [LEGACY_MODULE]: [useClass("USER_REPO", "PrismaUserRepository")],
        },
      },
      `${PRISMA}.save`,
    ],
    [
      "the class a module registers, past a test file's fake",
      {
        providers: {
          [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")],
          [TEST_MODULE]: [useClass("USER_REPO", "FakeUserRepository")],
        },
      },
      `${PRISMA}.save`,
    ],
    [
      "the subclass a module registers under a class token, over the member of the declared class",
      {
        injections: { [CONSTRUCTOR]: [{ member: "repo", token: byName("UsersRepository") }] },
        providers: { [APP_MODULE]: [useClass("UsersRepository", "CachedUsersRepository")] },
        symbols: [exported(CACHED), save(CACHED)],
        heritages: { [CACHED]: "UsersRepository" },
        type: "UsersRepository",
      },
      `${CACHED}.save`,
    ],
    [
      "the class a module registers, which inherits it",
      {
        providers: { [APP_MODULE]: [useClass("REPOSITORY", "CachedUsersRepository")] },
        symbols: [exported(CACHED)],
        heritages: { [CACHED]: "PrismaUserRepository" },
      },
      `${PRISMA}.save`,
    ],
    [
      "the two classes two modules register, which inherit it from one class",
      {
        providers: {
          [APP_MODULE]: [useClass("REPOSITORY", "CachedUsersRepository")],
          [LEGACY_MODULE]: [useClass("USER_REPO", "ReplicaUsersRepository")],
        },
        symbols: [exported(CACHED), exported(REPLICA)],
        heritages: { [CACHED]: "PrismaUserRepository", [REPLICA]: "PrismaUserRepository" },
      },
      `${PRISMA}.save`,
    ],
    [
      "the class a module registers, beside a token registered to the token back through another",
      {
        providers: {
          ...PRISMA_REGISTERED,
          [LEGACY_MODULE]: [
            useExisting("USER_REPO", "USER_REPO_ALIAS"),
            useExisting("USER_REPO_ALIAS", "USER_REPO"),
          ],
        },
      },
      `${PRISMA}.save`,
    ],
    [
      "the class a module registers, the caller's class extended by one with no constructor of its own",
      {
        providers: PRISMA_REGISTERED,
        symbols: [exported(ADMIN_SERVICE)],
        heritages: { [ADMIN_SERVICE]: "UsersService" },
      },
      `${PRISMA}.save`,
    ],
    [
      "the class a module registers, past a test file's subclass with a constructor of its own",
      {
        providers: PRISMA_REGISTERED,
        symbols: [exported(FAKE_SERVICE), constructorOf(FAKE_SERVICE)],
        heritages: { [FAKE_SERVICE]: "UsersService" },
      },
      `${PRISMA}.save`,
    ],
  ])("resolves to the member of %s, at medium confidence", (_case, setup, member) => {
    const result = resolveInjected(setup)
    expect(edgesOf(result)).toEqual([[CALLER, member, "medium"]])
    expect(result.diagnostics).toEqual([])
  })

  it.each<[string, Case]>([
    [
      "two modules registering the token to classes that declare the member each",
      {
        providers: {
          [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")],
          [LEGACY_MODULE]: [useClass("USER_REPO", "MemoryUserRepository")],
        },
      },
    ],
    [
      "a module registering the token to a value or a factory as well as a class",
      {
        providers: {
          [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")],
          [LEGACY_MODULE]: [{ token: byName("USER_REPO"), provides: null }],
        },
      },
    ],
    [
      "a registered name that binds no class",
      { providers: { [APP_MODULE]: [useClass("REPOSITORY", "UserRepository")] } },
    ],
    ["no module registering the token", { providers: {} }],
    [
      "a token the constructor's file binds to nothing",
      {
        injections: { [CONSTRUCTOR]: [{ member: "repo", token: byName("UNBOUND") }] },
        providers: { [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")] },
      },
    ],
    [
      "a member the constructor of the class the caller's class extends fills",
      {
        injections: {
          [`${BASE_SERVICE}.constructor`]: [{ member: "repo", token: byName("USER_REPO") }],
        },
        providers: { [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")] },
        symbols: [
          exported(BASE_SERVICE),
          makeSymbol(`${BASE_SERVICE}.constructor`, { kind: "constructor", ...DROPPED }),
        ],
        heritages: { [SERVICE]: "BaseService" },
      },
    ],
    [
      "another member of the class than the one the constructor fills",
      {
        injections: { [CONSTRUCTOR]: [{ member: "cache", token: byName("USER_REPO") }] },
        providers: { [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")] },
      },
    ],
    [
      "a call where `this` is no instance of the class",
      {
        providers: { [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")] },
        thisBinding: null,
      },
    ],
    [
      "a call where `this` is the class",
      {
        providers: { [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")] },
        thisBinding: "class",
      },
    ],
    [
      "a registered class whose member is abstract",
      {
        providers: { [APP_MODULE]: [useClass("REPOSITORY", "AbstractRepository")] },
        symbols: [
          exported("ts:src/app.module.ts#AbstractRepository"),
          save("ts:src/app.module.ts#AbstractRepository", {
            derivedBy: [ABSTRACT_DECLARATION_DERIVED_BY],
          }),
        ],
      },
    ],
    [
      "a registered class whose member a drop rule removed",
      {
        providers: { [APP_MODULE]: [useClass("REPOSITORY", "TrivialRepository")] },
        symbols: [
          exported("ts:src/app.module.ts#TrivialRepository"),
          save("ts:src/app.module.ts#TrivialRepository", DROPPED),
        ],
      },
    ],
    [
      "tokens registered to each other and to nothing else",
      {
        providers: {
          [LEGACY_MODULE]: [
            { token: byName("USER_REPO"), provides: { token: byName("USER_REPO_ALIAS") } },
            { token: byName("USER_REPO_ALIAS"), provides: { token: byName("USER_REPO") } },
          ],
        },
      },
    ],
    [
      "a class and a test file's fake, from a caller in a test file",
      {
        providers: {
          [APP_MODULE]: [useClass("REPOSITORY", "PrismaUserRepository")],
          [TEST_MODULE]: [useClass("USER_REPO", "FakeUserRepository")],
        },
        callerInTests: true,
      },
    ],
    [
      "a class and a token no module registers, the token registered to it as well",
      {
        providers: {
          ...PRISMA_REGISTERED,
          [LEGACY_MODULE]: [useExisting("USER_REPO", "USER_REPO_ALIAS")],
        },
      },
    ],
    [
      "a class and a token only a test file registers, the token registered to it as well",
      {
        providers: {
          ...PRISMA_REGISTERED,
          [LEGACY_MODULE]: [useExisting("USER_REPO", "USER_REPO_ALIAS")],
          [TEST_MODULE]: [useClass("USER_REPO_ALIAS", "FakeUserRepository")],
        },
      },
    ],
    [
      "a subclass of the caller's class that declares a constructor of its own",
      {
        providers: PRISMA_REGISTERED,
        symbols: [exported(ADMIN_SERVICE), constructorOf(ADMIN_SERVICE)],
        heritages: { [ADMIN_SERVICE]: "UsersService" },
      },
    ],
    [
      "a class that extends the caller's class through another and declares a constructor of its own",
      {
        providers: PRISMA_REGISTERED,
        symbols: [exported(ADMIN_SERVICE), exported(OWNER_SERVICE), constructorOf(OWNER_SERVICE)],
        heritages: { [ADMIN_SERVICE]: "UsersService", [OWNER_SERVICE]: "AdminUsersService" },
      },
    ],
    [
      "a test file's subclass with a constructor of its own, from a caller in a test file",
      {
        providers: PRISMA_REGISTERED,
        symbols: [exported(FAKE_SERVICE), constructorOf(FAKE_SERVICE)],
        heritages: { [FAKE_SERVICE]: "UsersService" },
        callerInTests: true,
      },
    ],
  ])("leaves the call to its declared type for %s", (_case, setup) => {
    const result = resolveInjected(setup)
    expect(result.edges).toEqual([])
    expect(result.diagnostics.map((diagnostic) => diagnostic.bucket)).toEqual(["dynamic"])
  })

  it("leaves the call to its declared type where the rule gives no answer", () => {
    const result = resolveInjected({
      providers: { [APP_MODULE]: [{ token: byName("REPOSITORY"), provides: null }] },
      type: "UsersRepository",
    })
    expect(edgesOf(result)).toEqual([[CALLER, `${USERS_REPOSITORY}.save`, "medium"]])
  })
})

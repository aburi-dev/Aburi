import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { extractFile } from "@aburi/test-harness"
import { describe, expect, it } from "vitest"
import { classifyNestjsSymbol } from "../src/index"

// A scan traces each name a package's import binds to the package, as the extraction alone does not.
async function classified(source: string, name: string) {
  const { ctx, candidates } = await extractFile(langTypescriptPlugin, "src/users.ts", source)
  const candidate = candidates.find((written) => written.name === name)
  if (candidate === undefined) throw new Error(`no candidate named ${name}`)
  const imports = ctx.imports.map((edge) =>
    edge.symbols === "*" || edge.source.startsWith(".")
      ? edge
      : { ...edge, origins: new Map(edge.symbols.map((symbol) => [symbol, edge.source])) },
  )
  return classifyNestjsSymbol(candidate, { ...ctx, imports })
}

const injectionsOf = async (source: string) =>
  (await classified(source, "UsersService.constructor"))?.injections

const providersOf = async (source: string) => (await classified(source, "AppModule"))?.providers

describe("what NestJS injects into a constructor", () => {
  it("names each parameter property's token: its @Inject's, else its type, in parameter order", async () => {
    const injections = await injectionsOf(
      [
        `import { Inject, Injectable, Optional, forwardRef } from "@nestjs/common"`,
        ``,
        `@Injectable()`,
        `export class UsersService {`,
        `  constructor(`,
        `    @Inject(USER_REPO) private readonly repo: Repo,`,
        `    @Inject('LEGACY') protected legacy: Repo,`,
        `    @Inject(\`TEMPLATE\`) public template: Repo,`,
        `    @Inject(tokens.SHARED) readonly shared: Repo,`,
        `    @Inject(forwardRef(() => Mailer)) private mailer: Mailer,`,
        `    @Optional() private readonly users: UsersRepository,`,
        `    @Inject() private readonly audit: AuditLog,`,
        `    private readonly cache: caches.Cache,`,
        `  ) {}`,
        `}`,
      ].join("\n"),
    )
    expect(injections).toEqual([
      { member: "repo", token: { name: "USER_REPO" } },
      { member: "legacy", token: { literal: "LEGACY" } },
      { member: "template", token: { literal: "TEMPLATE" } },
      { member: "shared", token: { name: "tokens.SHARED" } },
      { member: "mailer", token: { name: "Mailer" } },
      { member: "users", token: { name: "UsersRepository" } },
      { member: "audit", token: { name: "AuditLog" } },
      { member: "cache", token: { name: "caches.Cache" } },
    ])
  })

  it.each([
    ["written without a modifier", "@Inject(USER_REPO) repo: Repo"],
    ["typed with a type argument", "private readonly repo: Repo<User>"],
    ["typed with a union", "private readonly repo: Repo | null"],
    ["decorated by another library", "@InjectRepository(User) private readonly repo: Repo"],
    [
      "handed a token no name or string says",
      "@Inject(tokenFor(User)) private readonly repo: Repo",
    ],
    [
      "handed a template that substitutes a value",
      `@Inject(\`\${PREFIX}_REPO\`) private readonly repo: Repo`,
    ],
    ["typed with a string literal", `private readonly mode: "fast"`],
  ])("names no token for a parameter %s", async (_case, parameter) => {
    const injections = await injectionsOf(
      [
        `import { Inject, Injectable } from "@nestjs/common"`,
        `import { InjectRepository } from "@nestjs/typeorm"`,
        ``,
        `@Injectable()`,
        `export class UsersService {`,
        `  constructor(${parameter}) {}`,
        `}`,
      ].join("\n"),
    )
    expect(injections).toBeUndefined()
  })

  it("names no token through an @Inject another framework defines", async () => {
    const injections = await injectionsOf(
      [
        `import { Injectable } from "@nestjs/common"`,
        `import { Inject } from "@angular/core"`,
        ``,
        `@Injectable()`,
        `export class UsersService {`,
        `  constructor(@Inject(USER_REPO) private readonly repo: Repo) {}`,
        `}`,
      ].join("\n"),
    )
    expect(injections).toBeUndefined()
  })

  it("leaves a constructor alone in a file that imports nothing from NestJS", async () => {
    const injections = await injectionsOf(
      [
        `export class UsersService {`,
        `  constructor(private readonly repo: UsersRepository) {}`,
        `}`,
      ].join("\n"),
    )
    expect(injections).toBeUndefined()
  })

  it("adds no rationale to the constructor it names tokens for", async () => {
    const classification = await classified(
      [
        `import { Injectable } from "@nestjs/common"`,
        ``,
        `@Injectable()`,
        `export class UsersService {`,
        `  constructor(private readonly repo: UsersRepository) {}`,
        `}`,
      ].join("\n"),
      "UsersService.constructor",
    )
    expect(classification).toEqual({
      derivedBy: "",
      injections: [{ member: "repo", token: { name: "UsersRepository" } }],
    })
  })
})

describe("what a NestJS module registers", () => {
  it("reads each entry of its providers array, in the order written", async () => {
    const providers = await providersOf(
      [
        `import { Module } from "@nestjs/common"`,
        ``,
        `@Module({`,
        `  imports: [DatabaseModule],`,
        `  providers: [`,
        `    UsersService,`,
        `    { provide: USER_REPO, useClass: PrismaUserRepository },`,
        `    { provide: 'LEGACY', useExisting: USER_REPO },`,
        `    { provide: CONFIG, useValue: {} },`,
        `    { provide: CLOCK, useFactory: () => new Date() },`,
        `    { provide: CACHE, useFactory() { return new Map() } },`,
        `    { provide: MAILER, useClass: production ? SmtpMailer : FakeMailer },`,
        `    { provide: QUEUE, ...queueOptions },`,
        `  ],`,
        `  exports: [USER_REPO],`,
        `})`,
        `export class AppModule {}`,
      ].join("\n"),
    )
    expect(providers).toEqual([
      { token: { name: "UsersService" }, provides: { class: "UsersService" } },
      { token: { name: "USER_REPO" }, provides: { class: "PrismaUserRepository" } },
      { token: { literal: "LEGACY" }, provides: { token: { name: "USER_REPO" } } },
      { token: { name: "CONFIG" }, provides: null },
      { token: { name: "CLOCK" }, provides: null },
      { token: { name: "CACHE" }, provides: null },
      { token: { name: "MAILER" }, provides: { class: "SmtpMailer" } },
      { token: { name: "MAILER" }, provides: { class: "FakeMailer" } },
      { token: { name: "QUEUE" }, provides: null },
    ])
  })

  it("reads an entry past `as`, `satisfies` and `!`, and each branch of a conditional", async () => {
    const providers = await providersOf(
      [
        `import { Module, type Provider } from "@nestjs/common"`,
        ``,
        `@Module({`,
        `  providers: [`,
        `    { provide: USER_REPO, useClass: PrismaUserRepository } as Provider,`,
        `    { provide: CACHE, useExisting: REDIS } satisfies Provider<Cache>,`,
        `    AuditLog!,`,
        `    ...(production ? [SmtpMailer] : []),`,
        `    production ? Clock : { provide: Clock, useClass: FrozenClock },`,
        `    { provide: production ? PRIMARY : REPLICA, useExisting: USER_REPO },`,
        `  ] as Provider[],`,
        `})`,
        `export class AppModule {}`,
      ].join("\n"),
    )
    expect(providers).toEqual([
      { token: { name: "USER_REPO" }, provides: { class: "PrismaUserRepository" } },
      { token: { name: "CACHE" }, provides: { token: { name: "REDIS" } } },
      { token: { name: "AuditLog" }, provides: { class: "AuditLog" } },
      { token: { name: "SmtpMailer" }, provides: { class: "SmtpMailer" } },
      { token: { name: "Clock" }, provides: { class: "Clock" } },
      { token: { name: "Clock" }, provides: { class: "FrozenClock" } },
      { token: { name: "PRIMARY" }, provides: { token: { name: "USER_REPO" } } },
      { token: { name: "REPLICA" }, provides: { token: { name: "USER_REPO" } } },
    ])
  })

  it.each([
    ["a conditional", "production ? [SmtpMailer] : [FakeMailer]"],
    ["an array asserted with `as`", "[SmtpMailer, FakeMailer] as Provider[]"],
  ])("reads a providers array written as %s", async (_case, written) => {
    const providers = await providersOf(
      [
        `import { Module } from "@nestjs/common"`,
        ``,
        `@Module({ providers: ${written} })`,
        `export class AppModule {}`,
      ].join("\n"),
    )
    expect(providers).toEqual([
      { token: { name: "SmtpMailer" }, provides: { class: "SmtpMailer" } },
      { token: { name: "FakeMailer" }, provides: { class: "FakeMailer" } },
    ])
  })

  it("reads the arrays a const of its file holds where it names or spreads one", async () => {
    const providers = await providersOf(
      [
        `import { Module } from "@nestjs/common"`,
        `import { shared } from "./shared"`,
        ``,
        `const services = [UsersService] as const`,
        `export const repositories: Provider[] = [`,
        `  // The one the API runs against.`,
        `  { provide: USER_REPO, useClass: PrismaUserRepository },`,
        `  ...services,`,
        `]`,
        `let reassigned = [MailService]`,
        `const providers = [...repositories, ...shared, ...reassigned, ...repositories]`,
        ``,
        `@Module({ providers })`,
        `export class AppModule {}`,
      ].join("\n"),
    )
    expect(providers).toEqual([
      { token: { name: "USER_REPO" }, provides: { class: "PrismaUserRepository" } },
      { token: { name: "UsersService" }, provides: { class: "UsersService" } },
    ])
  })

  it("reads the provider a const of its file holds where it names one", async () => {
    const providers = await providersOf(
      [
        `import { Module } from "@nestjs/common"`,
        ``,
        `const memoryProvider = {`,
        `  provide: USER_REPO,`,
        `  useClass: MemoryUserRepository,`,
        `}`,
        `const Repository = PrismaUserRepository`,
        `const fromFactory = makeProvider()`,
        `const grouped = [MailService]`,
        ``,
        `@Module({ providers: [memoryProvider, Repository, fromFactory, grouped, UsersService] })`,
        `export class AppModule {}`,
      ].join("\n"),
    )
    expect(providers).toEqual([
      { token: { name: "USER_REPO" }, provides: { class: "MemoryUserRepository" } },
      { token: { name: "PrismaUserRepository" }, provides: { class: "PrismaUserRepository" } },
      { token: { name: "UsersService" }, provides: { class: "UsersService" } },
    ])
  })

  it.each([
    ["names its providers by a variable its file does not declare", "@Module({ providers })"],
    [
      "spreads, calls and writes objects without a provide or a value",
      "@Module({ providers: [...shared, makeProvider(), { useClass: A }, { provide: B }] })",
    ],
    [
      "writes a provide no name or string says",
      "@Module({ providers: [{ provide: tokenFor(User), useClass: A }] })",
    ],
    ["writes no argument", "@Module()"],
  ])("registers nothing where the module %s", async (_case, decorator) => {
    const providers = await providersOf(
      [`import { Module } from "@nestjs/common"`, ``, decorator, `export class AppModule {}`].join(
        "\n",
      ),
    )
    expect(providers).toBeUndefined()
  })

  it("registers nothing for a class no @Module classifies", async () => {
    const providers = await providersOf(
      [
        `import { Injectable } from "@nestjs/common"`,
        ``,
        `@Injectable({ providers: [UsersService] } as never)`,
        `export class AppModule {}`,
      ].join("\n"),
    )
    expect(providers).toBeUndefined()
  })
})

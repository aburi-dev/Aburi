import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import { beforeEach, describe, expect, it } from "vitest"
import { nestjsFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("nestjs-injection")

const scanWorkspace = () =>
  scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    frameworks: [nestjsFrameworkPlugin],
  })

const repository = (name: string) =>
  [
    `import { Injectable } from "@nestjs/common"`,
    `import type { UserRepository } from "./user-repository"`,
    ``,
    `@Injectable()`,
    `export class ${name} implements UserRepository {`,
    `  private readonly rows: string[] = []`,
    `  save(user: string) {`,
    `    return this.rows.push(user)`,
    `  }`,
    `}`,
  ].join("\n")

const module = (
  name: string,
  provider: string,
  imports: readonly string[],
  declarations: readonly string[] = [],
) =>
  [
    `import { Module, type Provider } from "@nestjs/common"`,
    ...imports,
    ``,
    ...declarations,
    `@Module({ providers: [UsersService, ${provider}] })`,
    `export class ${name} {}`,
  ].join("\n")

const FROM_TOKENS = `import { USER_REPO } from "./tokens"`
const FROM_SERVICE = `import { UsersService } from "./users.service"`

describe("scan — a call through a member NestJS's container fills", () => {
  beforeEach(async () => {
    await workspace.writeSource("src/tokens.ts", `export const USER_REPO = Symbol("USER_REPO")\n`)
    await workspace.writeSource(
      "src/user-repository.ts",
      `export interface UserRepository {\n  save(user: string): number\n}\n`,
    )
    await workspace.writeSource("src/prisma-user-repository.ts", repository("PrismaUserRepository"))
    await workspace.writeSource("src/memory-user-repository.ts", repository("MemoryUserRepository"))
    await workspace.writeSource(
      "src/users.service.ts",
      [
        `import { Inject, Injectable } from "@nestjs/common"`,
        FROM_TOKENS,
        `import type { UserRepository } from "./user-repository"`,
        ``,
        `@Injectable()`,
        `export class UsersService {`,
        `  constructor(@Inject(USER_REPO) private readonly repo: UserRepository) {}`,
        ``,
        `  create(user: string) {`,
        `    return this.repo.save(user)`,
        `  }`,
        `}`,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/app.module.ts",
      module("AppModule", "{ provide: USER_REPO, useClass: PrismaUserRepository }", [
        `import { PrismaUserRepository } from "./prisma-user-repository"`,
        FROM_TOKENS,
        FROM_SERVICE,
      ]),
    )
  })

  const resolvedFromCreate = async () => {
    const result = await scanWorkspace()
    return symbolNamed(result, "UsersService.create").calls.map((call) => call.resolved)
  }

  it("resolves to the member of the class a module registers under the token", async () => {
    expect(await resolvedFromCreate()).toEqual([
      "ts:src/prisma-user-repository.ts#PrismaUserRepository.save",
    ])
  })

  it("resolves past a fake a test file's module registers, which a test's call through the token may reach", async () => {
    await workspace.writeSource(
      "src/fake-user-repository.test.ts",
      repository("FakeUserRepository"),
    )
    await workspace.writeSource(
      "src/users.service.test.ts",
      [
        module("TestModule", "{ provide: USER_REPO, useClass: FakeUserRepository }", [
          `import { Inject } from "@nestjs/common"`,
          `import { FakeUserRepository } from "./fake-user-repository.test"`,
          `import type { UserRepository } from "./user-repository"`,
          FROM_TOKENS,
          FROM_SERVICE,
        ]),
        ``,
        `export class UsersServiceProbe {`,
        `  constructor(@Inject(USER_REPO) private readonly repo: UserRepository) {}`,
        ``,
        `  probe() {`,
        `    return this.repo.save("probe")`,
        `  }`,
        `}`,
      ].join("\n"),
    )
    const result = await scanWorkspace()
    const resolvedFrom = (name: string) =>
      symbolNamed(result, name).calls.map((call) => call.resolved)
    expect(resolvedFrom("UsersService.create")).toEqual([
      "ts:src/prisma-user-repository.ts#PrismaUserRepository.save",
    ])
    expect(resolvedFrom("UsersServiceProbe.probe")).toEqual([null])
  })

  it("resolves through a token read off a namespace and imported through a barrel", async () => {
    await workspace.writeSource("src/index.ts", `export * from "./tokens"\n`)
    await workspace.writeSource(
      "src/users.service.ts",
      [
        `import { Inject, Injectable } from "@nestjs/common"`,
        `import * as tokens from "./tokens"`,
        `import type { UserRepository } from "./user-repository"`,
        ``,
        `@Injectable()`,
        `export class UsersService {`,
        `  constructor(@Inject(tokens.USER_REPO) private readonly repo: UserRepository) {}`,
        ``,
        `  create(user: string) {`,
        `    return this.repo.save(user)`,
        `  }`,
        `}`,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/app.module.ts",
      module("AppModule", "{ provide: USER_REPO, useClass: PrismaUserRepository }", [
        `import { PrismaUserRepository } from "./prisma-user-repository"`,
        `import { USER_REPO } from "./index"`,
        FROM_SERVICE,
      ]),
    )
    expect(await resolvedFromCreate()).toEqual([
      "ts:src/prisma-user-repository.ts#PrismaUserRepository.save",
    ])
  })

  it.each<[string, string, readonly string[]]>([
    ["an object", "{ provide: USER_REPO, useClass: MemoryUserRepository }", []],
    [
      "an object a const holds",
      "memoryProvider",
      [
        `const memoryProvider = {`,
        `  provide: USER_REPO,`,
        `  useClass: MemoryUserRepository,`,
        `}`,
      ],
    ],
    [
      "an object asserted with `as`",
      "{ provide: USER_REPO, useClass: MemoryUserRepository } as Provider",
      [],
    ],
    [
      "an object asserted with `satisfies`",
      "{ provide: USER_REPO, useClass: MemoryUserRepository } satisfies Provider",
      [],
    ],
    [
      "a branch of a conditional",
      "...(process.env.MEMORY ? [{ provide: USER_REPO, useClass: MemoryUserRepository }] : [])",
      [],
    ],
  ])(
    "leaves the call unresolved where another module registers the token to another class, written as %s",
    async (_case, provider, declarations) => {
      await workspace.writeSource(
        "src/memory.module.ts",
        module(
          "MemoryModule",
          provider,
          [
            `import { MemoryUserRepository } from "./memory-user-repository"`,
            FROM_TOKENS,
            FROM_SERVICE,
          ],
          declarations,
        ),
      )
      expect(await resolvedFromCreate()).toEqual([null])
    },
  )

  it("leaves the call unresolved where another module registers the token to one the scan reads no registration of", async () => {
    await workspace.writeSource(
      "src/tokens.ts",
      `export const USER_REPO = Symbol("USER_REPO")\nexport const LEGACY_REPO = Symbol("LEGACY_REPO")\n`,
    )
    await workspace.writeSource(
      "src/legacy.module.ts",
      module("LegacyModule", "{ provide: USER_REPO, useExisting: LEGACY_REPO }, ...shared", [
        `import { shared } from "./shared"`,
        `import { LEGACY_REPO, USER_REPO } from "./tokens"`,
        FROM_SERVICE,
      ]),
    )
    expect(await resolvedFromCreate()).toEqual([null])
  })

  it("leaves a superclass's call unresolved where a subclass's own constructor asks for another token", async () => {
    await workspace.writeSource(
      "src/tokens.ts",
      `export const USER_REPO = Symbol("USER_REPO")\nexport const MEMORY_REPO = Symbol("MEMORY_REPO")\n`,
    )
    await workspace.writeSource(
      "src/admin-users.service.ts",
      [
        `import { Inject, Injectable } from "@nestjs/common"`,
        `import { MEMORY_REPO } from "./tokens"`,
        `import type { UserRepository } from "./user-repository"`,
        FROM_SERVICE,
        ``,
        `@Injectable()`,
        `export class AdminUsersService extends UsersService {`,
        `  constructor(@Inject(MEMORY_REPO) repo: UserRepository) {`,
        `    super(repo)`,
        `  }`,
        `}`,
      ].join("\n"),
    )
    await workspace.writeSource(
      "src/memory.module.ts",
      module("MemoryModule", "{ provide: MEMORY_REPO, useClass: MemoryUserRepository }", [
        `import { MemoryUserRepository } from "./memory-user-repository"`,
        `import { MEMORY_REPO } from "./tokens"`,
        FROM_SERVICE,
      ]),
    )
    expect(await resolvedFromCreate()).toEqual([null])
  })
})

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

const module = (name: string, provider: string, imports: readonly string[]) =>
  [
    `import { Module } from "@nestjs/common"`,
    ...imports,
    ``,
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

  it("resolves past a fake a test file's module registers under the token", async () => {
    await workspace.writeSource(
      "src/fake-user-repository.test.ts",
      repository("FakeUserRepository"),
    )
    await workspace.writeSource(
      "src/users.service.test.ts",
      module("TestModule", "{ provide: USER_REPO, useClass: FakeUserRepository }", [
        `import { FakeUserRepository } from "./fake-user-repository.test"`,
        FROM_TOKENS,
        FROM_SERVICE,
      ]),
    )
    expect(await resolvedFromCreate()).toEqual([
      "ts:src/prisma-user-repository.ts#PrismaUserRepository.save",
    ])
  })

  it("leaves the call unresolved where two modules register the token to different classes", async () => {
    await workspace.writeSource(
      "src/memory.module.ts",
      module("MemoryModule", "{ provide: USER_REPO, useClass: MemoryUserRepository }", [
        `import { MemoryUserRepository } from "./memory-user-repository"`,
        FROM_TOKENS,
        FROM_SERVICE,
      ]),
    )
    expect(await resolvedFromCreate()).toEqual([null])
  })
})

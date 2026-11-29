import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import type { IRSymbol } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { nestjsFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("nestjs-transports")

const BARRELS: Readonly<Record<string, string>> = {
  "tsconfig.json": JSON.stringify({ compilerOptions: { paths: { "@app/*": ["libs/*/src"] } } }),
  "libs/common/src/index.ts": `export { Cron } from "@nestjs/schedule"\nexport { Query, Resolver } from "@nestjs/graphql"\n`,
  "libs/star/src/index.ts": `export * from "@nestjs/schedule"\nexport * from "@nestjs/graphql"\n`,
}

const scanWorkspace = () =>
  scanWith(
    workspace.root,
    { languages: [langTypescriptPlugin], frameworks: [nestjsFrameworkPlugin] },
    {},
    { workspacePackages: [{ name: "@acme/nest-kit", root: "packages/nest-kit" }] },
  )

const AS_WRITTEN = { resolver: "Resolver", query: "Query", cron: "Cron" }

const rated = (symbol: IRSymbol) => [symbol.extKind, symbol.confidence, symbol.dropped]

describe("scan — the decorators NestJS shares its names with other libraries for", () => {
  it.each([
    [
      "imported from their packages",
      `import { Query, Resolver } from "@nestjs/graphql"\nimport { Cron } from "@nestjs/schedule"`,
      AS_WRITTEN,
      true,
    ],
    [
      "renamed on import",
      `import { Query as GqlQuery, Resolver as GqlResolver } from "@nestjs/graphql"\nimport { Cron as Every } from "@nestjs/schedule"`,
      { resolver: "GqlResolver", query: "GqlQuery", cron: "Every" },
      true,
    ],
    [
      "imported by a path inside their packages",
      `import { Query, Resolver } from "@nestjs/graphql/dist/decorators"\nimport { Cron } from "@nestjs/schedule/dist/decorators"`,
      AS_WRITTEN,
      true,
    ],
    [
      "read through namespace imports",
      `import * as gql from "@nestjs/graphql"\nimport * as schedule from "@nestjs/schedule"`,
      { resolver: "gql.Resolver", query: "gql.Query", cron: "schedule.Cron" },
      true,
    ],
    [
      "imported through a barrel that re-exports them by name",
      `import { Cron, Query, Resolver } from "@app/common"`,
      AS_WRITTEN,
      true,
    ],
    [
      "imported through a barrel that reaches them only through export *",
      `import { Cron, Query, Resolver } from "@app/star"`,
      AS_WRITTEN,
      false,
    ],
    [
      "imported from a workspace package's name",
      `import { Cron, Query, Resolver } from "@acme/nest-kit"`,
      AS_WRITTEN,
      false,
    ],
  ])(
    "classifies @Resolver, @Query and @Cron %s only where the scan traces them there",
    async (_label, imports, names, traced) => {
      for (const [path, source] of Object.entries(BARRELS))
        await workspace.writeSource(path, source)
      await workspace.writeSource(
        "src/users.resolver.ts",
        [
          imports,
          ``,
          `@${names.resolver}("User")`,
          `export class UsersResolver {`,
          `  @${names.query}("users")`,
          `  users() { return [] }`,
          ``,
          `  @${names.cron}("45 * * * * *")`,
          `  sweep() {}`,
          `}`,
          ``,
        ].join("\n"),
      )

      const result = await scanWorkspace()

      expect(
        ["UsersResolver", "UsersResolver.users", "UsersResolver.sweep"].map((name) =>
          rated(symbolNamed(result, name)),
        ),
      ).toEqual(
        traced
          ? [
              ["framework:nestjs:resolver", "high", false],
              ["framework:nestjs:route", "high", false],
              [null, "high", false],
            ]
          : [
              [null, "high", false],
              [null, "high", false],
              [null, "high", true],
            ],
      )
    },
  )

  it.each([
    ["handleCron", "Cron"],
    ["onOrder", "OnEvent"],
  ])(
    "keeps TasksService.%s, whose body is empty, as a handler NestJS calls",
    async (method, flagged) => {
      await workspace.writeSource(
        "src/tasks.service.ts",
        [
          `import { Injectable } from "@nestjs/common"`,
          `import { OnEvent } from "@nestjs/event-emitter"`,
          `import { Cron } from "@nestjs/schedule"`,
          ``,
          `@Injectable()`,
          `export class TasksService {`,
          `  @Cron("45 * * * * *")`,
          `  handleCron() {}`,
          ``,
          `  @OnEvent("order.created")`,
          `  onOrder() {}`,
          `}`,
          ``,
        ].join("\n"),
      )

      const symbol = symbolNamed(await scanWorkspace(), `TasksService.${method}`)

      expect([symbol.extKind, symbol.dropped]).toEqual([null, false])
      expect(symbol.derivedBy).toContain(`framework:nestjs:trigger:${flagged}`)
      expect(symbol.decorators.map((d) => [d.name, d.boundary])).toEqual([[flagged, true]])
    },
  )
})

describe("scan — a guard on a controller", () => {
  it("flags it as a boundary as it is on a handler", async () => {
    await workspace.writeSource(
      "src/cats.controller.ts",
      [
        `import { Controller, Delete, Get, Param, UseGuards } from "@nestjs/common"`,
        `import { AdminGuard, AuthGuard } from "./guards"`,
        ``,
        `@Controller("cats")`,
        `@UseGuards(AuthGuard)`,
        `export class CatsController {`,
        `  @Get()`,
        `  findAll() { return [] }`,
        ``,
        `  @Delete(":id")`,
        `  @UseGuards(AdminGuard)`,
        `  remove(@Param("id") id: string) { return id }`,
        `}`,
        ``,
      ].join("\n"),
    )

    const result = await scanWorkspace()
    const flags = (name: string) =>
      symbolNamed(result, name).decorators.map((d) => [d.name, d.boundary])

    expect(flags("CatsController")).toEqual([
      ["Controller", true],
      ["UseGuards", true],
    ])
    expect(flags("CatsController.remove")).toEqual([
      ["Delete", true],
      ["UseGuards", true],
    ])
  })
})

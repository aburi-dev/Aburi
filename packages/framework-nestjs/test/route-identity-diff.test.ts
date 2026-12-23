import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { diffOfEditWith } from "@aburi/test-harness"
import { changeLines, soleChange, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { nestjsFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("nestjs-route-identity")

const SOURCE = "src/users.controller.ts"

const lineup = { languages: [langTypescriptPlugin], frameworks: [nestjsFrameworkPlugin] }

const controllers = (...classes: readonly [name: string, ...members: string[]][]) =>
  [
    `import { Controller, Delete, UseGuards } from "@nestjs/common"`,
    `import { AdminGuard, erase, eraseOwn } from "./users"`,
    ...classes.flatMap(([name, ...members]) => [
      `@Controller("users")`,
      `export class ${name} {`,
      `  ready = true`,
      ...members,
      `}`,
    ]),
    "",
  ].join("\n")

const guarded = `  @UseGuards(AdminGuard) @Delete(":id") remove(id: string) { if (id) erase(id) }`
const open = `  @Delete(":userId") destroy(key: number) { return eraseOwn(key) }`

describe("diff — a controller method renamed under its route", () => {
  it("is one Symbol that lost its guard", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      SOURCE,
      controllers(["UsersController", guarded]),
      controllers(["UsersController", open]),
    )

    const change = soleChange(diff.symbols, "moved+changed")
    expect(change).toMatchObject({
      before: { name: "UsersController.remove" },
      after: { name: "UsersController.destroy" },
      throughRoutes: 1,
    })
    expect(diff.summary).toMatchObject({ added: 0, removed: 0 })
  })

  it("is one removed and one added when another controller serves the path", async () => {
    const { diff } = await diffOfEditWith(
      workspace,
      lineup,
      SOURCE,
      controllers(["AdminController", guarded], ["PublicController"]),
      controllers(["AdminController"], ["PublicController", open]),
    )

    expect(changeLines(diff.symbols)).toEqual(
      expect.arrayContaining([
        `added ts:${SOURCE}#PublicController.destroy`,
        `removed ts:${SOURCE}#AdminController.remove`,
      ]),
    )
  })
})

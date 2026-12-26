import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { httpRoute as route, symbolNamed, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { nestjsFrameworkPlugin } from "../src/index"

const workspace = useScratchWorkspace("nestjs-routes")

async function routesOf(controller: string, member: string): Promise<unknown> {
  await workspace.writeSource(
    "src/invoices.controller.ts",
    [
      `import { All, Controller, Delete, Get, Patch, Post, Put, Sse } from "@nestjs/common"`,
      ``,
      controller,
      `export class InvoicesController {`,
      member,
      `  handle() { return 1 }`,
      `}`,
    ].join("\n"),
  )
  const scan = await scanWith(workspace.root, {
    languages: [langTypescriptPlugin],
    frameworks: [nestjsFrameworkPlugin],
  })
  return symbolNamed(scan, "InvoicesController.handle").routes
}

const get = (path: string) => route("GET", path)

describe("scan — the routes a NestJS controller method serves", () => {
  it.each<[string, string, string, unknown]>([
    ["a path on each decorator", `@Controller("billing")`, `@Get(":id")`, [get("*/billing/{id}")]],
    ["no path on either", `@Controller()`, `@Get()`, [get("*/")]],
    [
      "slashes on both",
      `@Controller("/billing/")`,
      `@Get("/invoices/")`,
      [get("*/billing/invoices")],
    ],
    [
      "an array on each",
      `@Controller(["a", "b"])`,
      `@Get(["x", "y"])`,
      [get("*/a/x"), get("*/a/y"), get("*/b/x"), get("*/b/y")],
    ],
    [
      "the controller's path option",
      `@Controller({ path: "billing", host: "x" })`,
      `@Get()`,
      [get("*/billing")],
    ],
    [
      "@All, serving every method",
      `@Controller("health")`,
      `@All()`,
      [{ protocol: "http", method: "*", path: "*/health" }],
    ],
    ["@Sse, a GET", `@Controller("events")`, `@Sse("stream")`, [get("*/events/stream")]],
    ["@Post", `@Controller("items")`, `@Post()`, [route("POST", "*/items")]],
    ["@Put", `@Controller("items")`, `@Put(":id")`, [route("PUT", "*/items/{id}")]],
    ["@Patch", `@Controller("items")`, `@Patch(":id")`, [route("PATCH", "*/items/{id}")]],
    ["@Delete", `@Controller("items")`, `@Delete(":id")`, [route("DELETE", "*/items/{id}")]],
    [
      "the topmost of two route decorators, which NestJS applies last",
      `@Controller("items")`,
      `  @Get(":id")\n  @Delete("all/:id")`,
      [get("*/items/{id}")],
    ],
    [
      "a wildcard, taking one segment at least",
      `@Controller("files")`,
      `@Get("*path")`,
      [get("*/files/{path}/{...}")],
    ],
    [
      "a braced wildcard, taking any number",
      `@Controller("files")`,
      `@Get("{*path}")`,
      [get("*/files/{path...}")],
    ],
    [
      "an optional parameter",
      `@Controller("files")`,
      `@Get(":id?")`,
      [get("*/files"), get("*/files/{id}")],
    ],
    [
      "an optional group on the controller",
      `@Controller("{:lang/}files")`,
      `@Get()`,
      [get("*/files"), get("*/{lang}/files")],
    ],
  ])("declares %s", async (_, controller, member, routes) => {
    expect(await routesOf(controller, member)).toEqual(routes)
  })

  it.each<[string, string, string]>([
    [
      "a path a router reads as a regular expression",
      `@Controller("files")`,
      `@Get(":id(\\\\d+)")`,
    ],
    ["a path held in a variable", `@Controller(PREFIX)`, `@Get()`],
    ["a class with no @Controller", ``, `@Post("x")`],
    [
      "a topmost route decorator whose path is held in a variable",
      `@Controller("items")`,
      `  @Get(PATH)\n  @Delete(":id")`,
    ],
  ])("declares none for %s", async (_, controller, member) => {
    expect(await routesOf(controller, member)).toBeUndefined()
  })
})

describe("scan — the routes a NestJS controller inherits", () => {
  const NEST = `import { Controller, Get } from "@nestjs/common"`
  const CRUD = [
    NEST,
    `export abstract class Crud<T> {`,
    `  @Get("list")`,
    `  list(): T[] { return [] }`,
    `}`,
  ].join("\n")

  async function pathsOf(name: string, files: Record<string, string>): Promise<unknown> {
    await workspace.writeSource("src/crud.ts", CRUD)
    for (const [file, source] of Object.entries(files)) await workspace.writeSource(file, source)
    const scan = await scanWith(workspace.root, {
      languages: [langTypescriptPlugin],
      frameworks: [nestjsFrameworkPlugin],
    })
    return symbolNamed(scan, name).routes?.map((each) => `${each.method} ${each.path}`)
  }

  const extending = (body: string, base = "Crud", source = "./crud") =>
    [
      NEST,
      `import { ${base} } from "${source}"`,
      `@Controller("birds")`,
      `export class BirdsController extends ${base}<string> ${body}`,
    ].join("\n")

  it.each<[string, Record<string, string>, string[] | undefined]>([
    ["no controller extends the class", {}, undefined],
    ["a controller extends it", { "src/birds.ts": extending("{}") }, ["GET */birds/list"]],
    [
      "two controllers extend it",
      {
        "src/birds.ts": extending("{}"),
        "src/cats.ts": extending("{}").replaceAll("birds", "cats").replaceAll("Birds", "Cats"),
      },
      ["GET */birds/list", "GET */cats/list"],
    ],
    [
      "a controller extends it through a class of a file that imports no NestJS",
      {
        "src/flying.ts": [
          `import { Crud } from "./crud"`,
          `export class Flying<T> extends Crud<T> { fly() { return 1 } }`,
        ].join("\n"),
        "src/birds.ts": extending("{}", "Flying", "./flying"),
      },
      ["GET */birds/list"],
    ],
    [
      "a controller overrides it with no route decorator",
      { "src/birds.ts": extending(`{ list() { return ["sparrow"] } }`) },
      undefined,
    ],
    ["only a test's controller extends it", { "src/birds.spec.ts": extending("{}") }, undefined],
    [
      "a controller whose path the file does not spell extends it",
      { "src/birds.ts": extending("{}").replace(`"birds"`, "PATH") },
      undefined,
    ],
  ])("where %s, serves a base class's route there", async (_, files, routes) => {
    expect(await pathsOf("Crud.list", files)).toEqual(routes)
  })

  it("serves a controller's own route at its own paths and at each controller's that extends it", async () => {
    const files = {
      "src/base.ts": [
        NEST,
        `@Controller("base")`,
        `export class BaseController { @Get(":id") one() { return 1 } }`,
      ].join("\n"),
      "src/birds.ts": extending("{}", "BaseController", "./base"),
    }
    expect(await pathsOf("BaseController.one", files)).toEqual([
      "GET */base/{id}",
      "GET */birds/{id}",
    ])
  })
})

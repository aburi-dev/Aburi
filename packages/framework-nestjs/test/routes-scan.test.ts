import { langTypescriptPlugin } from "@aburi/lang-typescript"
import { scanWith } from "@aburi/test-harness"
import { symbolNamed, useScratchWorkspace } from "@aburi/test-support"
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

const route = (method: string, path: string) => ({ protocol: "http", method, path })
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
      "a wildcard as a rest parameter",
      `@Controller("files")`,
      `@Get("*path")`,
      [get("*/files/{path...}")],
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

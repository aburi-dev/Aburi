import { describe, expect, it } from "vitest"
import { classifyClassDecorator, isMethodBoundaryDecorator } from "../src/index"

describe("isMethodBoundaryDecorator", () => {
  it.each([
    ["Get", null, true],
    ["All", null, true],
    ["UseGuards", null, true],
    ["UseFilters", null, true],
    ["Sse", null, true],
    ["MessagePattern", null, true],
    ["SubscribeMessage", null, true],
    ["GrpcMethod", null, true],
    ["Query", "@nestjs/graphql", true],
    ["Cron", "@nestjs/schedule", true],
    ["OnEvent", "@nestjs/event-emitter", true],
    ["Query", null, false],
    ["Query", "@nestjs/common", false],
    ["Timeout", "@nestjs/event-emitter", false],
    ["Controller", null, false],
    ["Injectable", null, false],
    ["Deprecated", null, false],
  ])("reads @%s traced to %s as a method boundary: %s", (name, nestjsPackage, expected) => {
    expect(isMethodBoundaryDecorator(name, nestjsPackage)).toBe(expected)
  })

  it("reads a name as traced to no package when given none", () => {
    expect([isMethodBoundaryDecorator("Get"), isMethodBoundaryDecorator("Cron")]).toEqual([
      true,
      false,
    ])
  })
})

describe("classifyClassDecorator", () => {
  it.each([
    ["Injectable", null, { extKind: "framework:nestjs:provider", role: "provider" }],
    ["Resolver", "@nestjs/graphql", { extKind: "framework:nestjs:resolver", role: "resolver" }],
    ["Resolver", null, undefined],
    ["Resolver", "@nestjs/common", undefined],
    ["Get", null, undefined],
  ])(
    "maps @%s traced to %s to its extKind and the role derivedBy names",
    (name, nestjsPackage, expected) => {
      expect(classifyClassDecorator(name, nestjsPackage)).toEqual(expected)
    },
  )
})

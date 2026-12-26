import { errorFrom } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { isUnderPrefix, RegistryError, VocabRegistry } from "../src/index"
import { effectsManifest, frameworkManifest, langManifest } from "./fixtures/manifests"

const lang = langManifest({
  name: "lang-ts",
  provides: { extKinds: [{ id: "fp:lens", baseKind: "function", description: "a lens" }] },
})
const prisma = effectsManifest({
  name: "effects-prisma",
  provides: { effects: [{ id: "x-prisma:create", description: "prisma write" }] },
})
const acmeEffects = effectsManifest({
  name: "effects-acme",
  provides: { effectPrefixes: ["x-acme"] },
})
const nest = frameworkManifest({
  name: "framework-nest",
  provides: { frameworks: ["nestjs"], derivedByPrefixes: ["framework:nestjs"] },
})
const acmeFramework = frameworkManifest({
  name: "framework-acme",
  provides: { extKindPrefixes: ["framework:acme"] },
})

function registry(): VocabRegistry {
  const reg = new VocabRegistry()
  for (const manifest of [lang, prisma, acmeEffects, nest, acmeFramework]) reg.register(manifest)
  return reg
}

describe("VocabRegistry lookups", () => {
  it("answers a declared id with its entry and a prefix-owned one with nulls in its place", () => {
    const reg = registry()
    expect(reg.findEffect("x-prisma:create")).toEqual({
      id: "x-prisma:create",
      description: "prisma write",
      owner: prisma,
    })
    expect(reg.findEffect("x-acme:anything")).toEqual({
      id: "x-acme:anything",
      description: null,
      owner: acmeEffects,
    })
    expect(reg.findExtKind("fp:lens")).toEqual({
      id: "fp:lens",
      baseKind: "function",
      description: "a lens",
      owner: lang,
    })
    expect(reg.findExtKind("framework:acme:saga")).toEqual({
      id: "framework:acme:saga",
      baseKind: null,
      description: null,
      owner: acmeFramework,
    })
  })

  it("answers a framework by name and a derivedBy value by the prefix that owns it", () => {
    const reg = registry()
    expect(reg.findFramework("nestjs")).toEqual({ name: "nestjs", owner: nest })
    expect(reg.findDerivedByOwner("framework:nestjs:controller")).toBe(nest)
  })

  it.each([
    ["findEffect", (reg: VocabRegistry) => reg.findEffect("x-nobody:anything")],
    ["findExtKind", (reg: VocabRegistry) => reg.findExtKind("framework:nope:foo")],
    ["findFramework", (reg: VocabRegistry) => reg.findFramework("express")],
    ["findDerivedByOwner", (reg: VocabRegistry) => reg.findDerivedByOwner("framework:other:x")],
  ])("%s answers null for what nobody declared", (_, lookup) => {
    expect(lookup(registry())).toBeNull()
  })

  it("lists every registered entry, in registration order", () => {
    const reg = registry()
    expect(reg.listPlugins()).toEqual([lang, prisma, acmeEffects, nest, acmeFramework])
    expect(reg.listEffects().map((e) => e.id)).toEqual(["x-prisma:create"])
    expect(reg.listExtKinds().map((e) => e.id)).toEqual(["fp:lens"])
    expect(reg.listFrameworks().map((f) => f.name)).toEqual(["nestjs"])
  })
})

describe("VocabRegistry exit calls", () => {
  const navigation = frameworkManifest({
    name: "framework-nav",
    provides: { exitCalls: [{ module: "next/navigation", exports: ["redirect", "notFound"] }] },
  })
  const alsoNavigation = frameworkManifest({
    name: "framework-nav-too",
    provides: { exitCalls: [{ module: "next/navigation", exports: ["forbidden"] }] },
  })
  const both = () => {
    const reg = new VocabRegistry()
    reg.register(navigation)
    reg.register(alsoNavigation)
    return reg
  }

  it.each([
    ["an export one plugin declares", "next/navigation", "redirect", true],
    ["another export the same plugin declares", "next/navigation", "notFound", true],
    ["an export the other declares of the same module", "next/navigation", "forbidden", true],
    ["an export of the module nobody declares", "next/navigation", "useRouter", false],
    ["a declared name exported by another module", "./navigation", "redirect", false],
  ])("answers %s", (_label, module, exported, exits) => {
    expect(both().isExitCall(module, exported)).toBe(exits)
  })

  it("answers false for every call where no manifest declares one", () => {
    expect(registry().isExitCall("next/navigation", "redirect")).toBe(false)
  })

  it.each([
    ["lang", langManifest],
    ["effects", effectsManifest],
    ["framework", frameworkManifest],
  ] as const)("takes a declaration from a %s manifest", (_type, manifest) => {
    const reg = new VocabRegistry()
    reg.register(manifest({ provides: { exitCalls: [{ module: "./fail", exports: ["fail"] }] } }))
    expect(reg.isExitCall("./fail", "fail")).toBe(true)
  })

  // A provides with any other prototype is refused as a non-plain object, so Object.prototype is
  // the one place a manifest can inherit an exitCalls from.
  it("declares nothing through an exitCalls a manifest inherits", () => {
    const exitCalls = [{ module: "next/navigation", exports: ["redirect"] }]
    Object.defineProperty(Object.prototype, "exitCalls", { value: exitCalls, configurable: true })
    try {
      const reg = new VocabRegistry()
      reg.register(frameworkManifest({ name: "framework-demo" }))
      expect(reg.isExitCall("next/navigation", "redirect")).toBe(false)
    } finally {
      Reflect.deleteProperty(Object.prototype, "exitCalls")
    }
  })
})

describe("VocabRegistry framework detection", () => {
  it("lists every plugin's entries in registration order, each with what it implies", () => {
    const elysia = frameworkManifest({
      name: "framework-elysia",
      provides: {
        frameworks: ["elysia"],
        frameworkDetection: [
          { dependency: "elysia", framework: "elysia", implies: ["bun"] },
          { dependency: "@elysiajs/eden", framework: "elysia" },
        ],
      },
    })
    const adonis = frameworkManifest({
      name: "framework-adonis",
      provides: {
        frameworks: ["adonis"],
        frameworkDetection: [{ dependency: "@adonisjs/core", framework: "adonis" }],
      },
    })
    const reg = new VocabRegistry()
    for (const m of [elysia, nest, adonis]) reg.register(m)
    expect(reg.listFrameworkDetection()).toEqual([
      { dependency: "elysia", framework: "elysia", implies: ["bun"], owner: elysia },
      { dependency: "@elysiajs/eden", framework: "elysia", implies: [], owner: elysia },
      { dependency: "@adonisjs/core", framework: "adonis", implies: [], owner: adonis },
    ])
  })

  // As with exitCalls, Object.prototype is the one place a manifest can inherit it from.
  it("detects nothing through a frameworkDetection a manifest inherits", () => {
    const frameworkDetection = [{ dependency: "elysia", framework: "elysia" }]
    Object.defineProperty(Object.prototype, "frameworkDetection", {
      value: frameworkDetection,
      configurable: true,
    })
    try {
      const reg = new VocabRegistry()
      reg.register(
        frameworkManifest({ name: "framework-demo", provides: { frameworks: ["elysia"] } }),
      )
      expect(reg.listFrameworkDetection()).toEqual([])
    } finally {
      Reflect.deleteProperty(Object.prototype, "frameworkDetection")
    }
  })
})

describe("isUnderPrefix", () => {
  it.each([
    ["x-acme", "x-acme", true],
    ["x-acme:charge", "x-acme", true],
    ["framework:acme:jobs:cron", "framework:acme", true],
    ["x-acmex:charge", "x-acme", false],
    ["framework:acme", "framework:acme:jobs", false],
  ])("reads %j as under %j: %s, only at a segment boundary", (value, prefix, under) => {
    expect(isUnderPrefix(value, prefix)).toBe(under)
  })
})

describe("VocabRegistry ownership", () => {
  it.each([
    ["isEffectOwnedBy", "x-prisma:create", "effects-prisma", true],
    ["isEffectOwnedBy", "x-acme:custom", "effects-acme", true],
    ["isEffectOwnedBy", "x-acme:custom", "effects-prisma", false],
    ["isEffectOwnedBy", "x-unknown:thing", "effects-acme", false],
    ["isExtKindOwnedBy", "fp:lens", "lang-ts", true],
    ["isExtKindOwnedBy", "framework:acme:job", "framework-acme", true],
    ["isExtKindOwnedBy", "framework:acme:job", "framework-nest", false],
    ["isExtKindOwnedBy", "framework:unknown:thing", "framework-acme", false],
  ] as const)("%s(%s, %s) is %s", (method, id, plugin, owned) => {
    expect(registry()[method](id, plugin)).toBe(owned)
  })

  it.each([
    ["assertEffectDeclared", "x-prisma:create", "effects-prisma"],
    ["assertEffectDeclared", "x-acme:custom", "effects-acme"],
    ["assertExtKindDeclared", "fp:lens", "lang-ts"],
    ["assertExtKindDeclared", "framework:acme:job", "framework-acme"],
  ] as const)("%s passes %s for its owner %s", (method, id, plugin) => {
    expect(() => registry()[method](id, plugin)).not.toThrow()
  })

  it.each([
    [
      "assertEffectDeclared",
      "x-nope:anything",
      "effects-acme",
      ["effects-acme"],
      'Effect id "x-nope:anything" is not declared by any registered plugin.',
    ],
    [
      "assertEffectDeclared",
      "x-prisma:create",
      "effects-impostor",
      ["effects-impostor", "effects-prisma"],
      'Effect id "x-prisma:create" is owned by plugin "effects-prisma", not "effects-impostor".',
    ],
    [
      "assertExtKindDeclared",
      "framework:nope:foo",
      "framework-x",
      ["framework-x"],
      'extKind id "framework:nope:foo" is not declared by any registered plugin.',
    ],
    [
      "assertExtKindDeclared",
      "framework:acme:job",
      "framework-impostor",
      ["framework-impostor", "framework-acme"],
      'extKind id "framework:acme:job" is owned by plugin "framework-acme", not ' +
        '"framework-impostor".',
    ],
  ] as const)("%s refuses %s for %s", async (method, id, plugin, plugins, message) => {
    const reg = registry()
    const err = await errorFrom(RegistryError, () => reg[method](id, plugin))
    expect(err).toMatchObject({ code: "vocab-undeclared", value: id, plugins })
    expect(err.message).toBe(message)
  })

  it.each([
    ["an entry under its own prefix", ["framework:nestjs:controller"]],
    ["one of its own beside shared vocabulary", ["route-path:/orders", "framework:nestjs:route"]],
    ["no entry at all", []],
  ])("assertDerivedByDeclared passes a classification that gives %s", (_, entries) => {
    expect(() => registry().assertDerivedByDeclared(entries, "framework-nest")).not.toThrow()
  })

  it.each([
    [
      "only another plugin's entry",
      ["framework:nestjs:controller"],
      ["framework-acme", "framework-nest"],
      'No derivedBy entry of "framework:nestjs:controller" is under a prefix plugin "framework-acme" declares.',
    ],
    [
      "only entries no plugin owns",
      ["route-path:/orders", "acme"],
      ["framework-acme"],
      'No derivedBy entry of "route-path:/orders", "acme" is under a prefix plugin "framework-acme" declares.',
    ],
  ])(
    "assertDerivedByDeclared refuses a classification that gives %s",
    async (_, entries, plugins, message) => {
      const err = await errorFrom(RegistryError, () =>
        registry().assertDerivedByDeclared(entries, "framework-acme"),
      )
      expect(err).toMatchObject({ code: "vocab-undeclared", value: entries.join(";"), plugins })
      expect(err.message).toBe(message)
    },
  )
})

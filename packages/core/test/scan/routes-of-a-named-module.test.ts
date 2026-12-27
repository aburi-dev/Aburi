import { useScratchWorkspace } from "@aburi/test-support"
import type { RouteDeclaration } from "@aburi/types"
import { describe, expect, it } from "vitest"
import { scanStubs, stubFrameworkPlugin } from "../fixtures/plugins"
import { moduleLanguage, writeModules } from "../fixtures/stub-modules"

const workspace = useScratchWorkspace("named-module")

const DECLARED: Readonly<Record<string, readonly RouteDeclaration[]>> = {
  app: [
    { kind: "scope", protocol: "http", root: true },
    { kind: "mount", protocol: "http", path: "/shop", name: "patterns", module: "shop.urls" },
  ],
  patterns: [
    { kind: "scope", protocol: "http" },
    { kind: "endpoint", protocol: "http", method: "GET", path: "/items" },
  ],
}

describe("scan — a mount of a module named where no import names it", () => {
  it("is the module the language maps the specifier to", async () => {
    await writeModules(workspace, {
      "src/main.stub": { exports: ["app"] },
      "lib/shop/urls.stub": { exports: ["patterns"] },
    })
    const urls = stubFrameworkPlugin("framework-urls", {
      classifySymbol: ({ name }) => {
        const routes = DECLARED[name]
        return routes === undefined
          ? null
          : { extKind: "framework:urls:router", derivedBy: "framework-urls:hit", routes }
      },
    })

    const { ir } = await scanStubs(workspace.root, {
      languages: [moduleLanguage({ aliases: { "shop.urls": ["lib/shop/urls.stub"] } })],
      frameworks: [urls],
    })

    expect(
      ir.symbols.flatMap(({ name, routes }) => (routes === undefined ? [] : [[name, routes]])),
    ).toEqual([["patterns", [{ protocol: "http", method: "GET", path: "/shop/items" }]]])
  })
})

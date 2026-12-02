import { component, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { scanTypeScript } from "./fixtures/scan"

const workspace = useScratchWorkspace("public-api-sources")

describe("scan — a Component's publicApi entry naming built output", () => {
  it("names the source the output is built from, by the package's tsconfig or where sources are commonly kept", async () => {
    const sources: Record<string, string> = {
      "packages/bundled/src/index.ts": "export function sortBy() { return 1 }\n",
      "packages/bundled/src/cli.ts": "export function run() { return 2 }\n",
      "packages/compiled/tsconfig.json": JSON.stringify({
        compilerOptions: { outDir: "out", rootDir: "lib" },
      }),
      "packages/compiled/lib/index.ts": "export function compile() { return 3 }\n",
      "packages/compiled/src/index.ts": "export function stray() { return 4 }\n",
      "packages/plain/index.ts": "export function plain() { return 5 }\n",
    }
    for (const [path, source] of Object.entries(sources)) await workspace.writeSource(path, source)
    const { ir } = await scanTypeScript(
      workspace.root,
      {},
      {
        components: [
          component({
            id: "bundled",
            name: "@acme/bundled",
            roots: ["packages/bundled"],
            publicApi: [
              "packages/bundled/dist/index.mjs",
              "packages/bundled/dist/index.d.mts",
              "packages/bundled/dist/cli.cjs",
              "packages/bundled/dist/missing.mjs",
              "packages/bundled/src/**",
            ],
          }),
          component({
            id: "compiled",
            name: "@acme/compiled",
            roots: ["packages/compiled"],
            publicApi: ["packages/compiled/out/index.js"],
          }),
          component({
            id: "plain",
            name: "@acme/plain",
            roots: ["packages/plain"],
            publicApi: ["packages/plain/index.ts"],
          }),
        ],
      },
    )
    expect(Object.fromEntries(ir.components.map((c) => [c.id, c.publicApi]))).toEqual({
      bundled: [
        "packages/bundled/dist/missing.mjs",
        "packages/bundled/src/**",
        "packages/bundled/src/cli.ts",
        "packages/bundled/src/index.ts",
      ],
      compiled: ["packages/compiled/lib/index.ts"],
      plain: ["packages/plain/index.ts"],
    })
  })
})

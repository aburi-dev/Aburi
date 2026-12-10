import { symbolById, useScratchWorkspace } from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import { scanWithoutWarnings } from "./fixtures/scan"

const workspace = useScratchWorkspace("declared-fields")

describe("scan — the data members a class declares", () => {
  it("records each field and parameter property with its declaration in canonical text, and no member that holds a function", async () => {
    await workspace.writeSource(
      "src/shelter.ts",
      [
        "export class Shelter {",
        "  static   readonly limit:number = 10",
        "  private storedCats: string[] = []",
        "  #count = 0;",
        "  'spelled' = 1;",
        "  [Symbol.toStringTag] = 'Shelter'",
        "  onAdopt = (name: string) => name",
        "  constructor(private readonly owner: string, label: string, public  size = 2) {}",
        "  adopt(name: string): void { this.storedCats.push(name) }",
        "}",
        "",
      ].join("\n"),
    )
    const ir = await scanWithoutWarnings(workspace.root)
    expect(symbolById({ ir }, "ts:src/shelter.ts#Shelter").fields).toEqual([
      { name: "#count", text: "#count = 0" },
      { name: "limit", text: "static readonly limit: number = 10", static: true },
      { name: "owner", text: "private readonly owner: string" },
      { name: "size", text: "public size = 2" },
      { name: "spelled", text: "spelled = 1" },
      { name: "storedCats", text: "private storedCats: string[] = []" },
    ])
  })

  it.each([
    ["declares no data member", "export class Shelter {\n  adopt() { go() }\n}\n", false],
    [
      "is dropped, its members its shape",
      "export class Shelter {\n  cats: string[] = []\n}\n",
      true,
    ],
  ])("records none for a class that %s", async (_label, source, dropped) => {
    await workspace.writeSource("src/shelter.ts", source)
    const ir = await scanWithoutWarnings(workspace.root)
    const shelter = symbolById({ ir }, "ts:src/shelter.ts#Shelter")
    expect(shelter.dropped).toBe(dropped)
    expect(shelter).not.toHaveProperty("fields")
  })
})

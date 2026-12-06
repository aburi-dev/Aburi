import {
  component,
  dependency,
  makeIR,
  makeSymbol,
  sectionOf,
  symbolAt,
  zeroFp,
} from "@aburi/test-support"
import { describe, expect, it } from "vitest"
import {
  componentPageInputs,
  droppedFoldout,
  ProjectionInvariantError,
  projectComponent,
} from "../src"
import { componentPage, droppedSymbol } from "./fixtures"

describe("projectComponent — header", () => {
  it("names the component and counts kept and dropped Symbols", () => {
    const md = componentPage(
      [
        makeSymbol({ id: "ts:src/a.ts#f", name: "f" }),
        droppedSymbol("ts:src/dto.ts#Dto", "DTO shape"),
      ],
      {
        of: component({
          id: "billing",
          name: "Billing",
          roots: ["apps/billing", "packages/billing-domain"],
          frameworks: ["nestjs"],
        }),
      },
    )
    expect(md.split("\n").slice(0, 8)).toEqual([
      "# Component: billing",
      "",
      "**Name**: `Billing`",
      "**Roots**: `apps/billing`, `packages/billing-domain`",
      "**Languages**: ts",
      "**Frameworks**: nestjs",
      "**Symbols**: 1 kept · 1 dropped",
      "",
    ])
  })

  it("leaves out the Frameworks row when there are none", () => {
    expect(componentPage([])).not.toContain("**Frameworks**")
  })

  it("lists the public API when the component declares one", () => {
    const md = componentPage([], {
      of: component({ id: "billing", name: "Billing", publicApi: ["src/index.ts"] }),
    })
    expect(sectionOf(md, "## Public API")).toEqual(["## Public API", "", "- `src/index.ts`", ""])
    expect(componentPage([])).not.toContain("## Public API")
  })
})

describe("projectComponent — Symbols", () => {
  it("groups Symbols by file in path order, each file's by line and then id", () => {
    const at = (file: string, name: string, startLine: number) =>
      symbolAt(file, name, startLine, { fingerprint: zeroFp() })
    const md = componentPage([
      at("src/b.ts", "late", 9),
      at("src/b.ts", "second", 2),
      at("src/b.ts", "first", 2),
      at("src/a.ts", "only", 5),
      at("src/B.ts", "upper", 1),
    ])
    expect(
      md.split("\n").filter((line) => line.startsWith("### ") || line.startsWith("#### ")),
    ).toEqual([
      "### `src/B.ts`",
      "#### `upper` *(function)*",
      "### `src/a.ts`",
      "#### `only` *(function)*",
      "### `src/b.ts`",
      "#### `first` *(function)*",
      "#### `second` *(function)*",
      "#### `late` *(function)*",
    ])
  })

  it("folds dropped Symbols under a <details> block, by id, with their reasons", () => {
    const dropped = [
      droppedSymbol("ts:src/dto.ts#Zed", "pure DTO"),
      droppedSymbol("ts:src/dto.ts#Dto", "DTO shape"),
    ]
    expect(sectionOf(componentPage(dropped), "## Dropped")).toEqual([
      "## Dropped",
      "",
      "<details>",
      "<summary>2 dropped symbols</summary>",
      "",
      "- `ts:src/dto.ts#Dto` — `DTO shape`",
      "- `ts:src/dto.ts#Zed` — `pure DTO`",
      "",
      "</details>",
      "",
    ])
  })

  it("writes no fold-out for an empty list", () => {
    expect(droppedFoldout([])).toBe("")
  })

  it.each([null, ""])("refuses a dropped Symbol whose reason is %j", (dropReason) => {
    expect(() => componentPage([droppedSymbol("ts:src/dto.ts#Dto", dropReason)])).toThrow(
      ProjectionInvariantError,
    )
  })
})

describe("projectComponent — Dependencies", () => {
  const callEdge = dependency({
    from: "ts:src/billing/caller.ts#caller",
    to: "ts:src/util.ts#helper",
    via: "call",
  })
  const caller = makeSymbol({ id: "ts:src/billing/caller.ts#caller", name: "caller" })

  it("lists this component's edges in (from, to, via) order and lifts its Symbols' edges into their own list", () => {
    const md = componentPage([caller], {
      dependencies: [
        dependency({ from: "billing", to: "payments", via: "import" }),
        callEdge,
        dependency({ from: "audit", to: "billing", via: "import", effect: "db.write" }),
        dependency({ from: "billing", to: "audit", via: "import" }),
        dependency({ from: "billing", to: "audit", via: "event" }),
        dependency({ from: "orders", to: "payments", via: "import" }),
      ],
    })
    expect(sectionOf(md, "## Dependencies")).toEqual([
      "## Dependencies",
      "",
      "- `audit` → `billing` (via `import`) [db.write]",
      "- `billing` → `audit` (via `event`)",
      "- `billing` → `audit` (via `import`)",
      "- `billing` → `payments` (via `import`)",
      "",
      "### Symbol edges",
      "- `ts:src/billing/caller.ts#caller` → `ts:src/util.ts#helper` (via `call`)",
      "",
    ])
  })

  it("leaves out the Symbol edges list when none of this component's Symbols has one", () => {
    const md = componentPage([makeSymbol({ id: "ts:src/billing/foo.ts#foo", name: "foo" })], {
      dependencies: [dependency({ from: "billing", to: "payments" }), callEdge],
    })
    expect(md).toContain("- `billing` → `payments` (via `import`)")
    expect(md).not.toContain("### Symbol edges")
  })

  it("writes the section for Symbol edges alone", () => {
    expect(
      sectionOf(componentPage([caller], { dependencies: [callEdge] }), "## Dependencies"),
    ).toEqual([
      "## Dependencies",
      "",
      "### Symbol edges",
      "- `ts:src/billing/caller.ts#caller` → `ts:src/util.ts#helper` (via `call`)",
      "",
    ])
  })
})

describe("componentPageInputs", () => {
  const billing = component({ id: "billing", name: "Billing" })
  const audit = component({ id: "audit", name: "Audit" })
  const caller = makeSymbol({
    id: "ts:apps/billing/a.ts#caller",
    name: "caller",
    component: "billing",
  })
  const dto = makeSymbol({
    id: "ts:apps/billing/dto.ts#Dto",
    name: "Dto",
    component: "billing",
    dropped: true,
    dropReason: "DTO shape",
  })
  const helper = makeSymbol({ id: "ts:apps/audit/h.ts#helper", name: "helper", component: "audit" })
  const outside = makeSymbol({ id: "ts:scripts/x.ts#x", name: "x", component: null })
  const between = dependency({ from: "billing", to: "audit" })
  const selfImport = dependency({ from: "billing", to: "billing" })
  const call = dependency({ from: caller.id, to: helper.id, via: "call" })
  const within = dependency({ from: helper.id, to: helper.id, via: "call" })
  const fromDropped = dependency({ from: dto.id, to: helper.id, via: "implement" })
  const elsewhere = dependency({ from: "orders", to: "payments" })
  const fromOutside = dependency({ from: outside.id, to: caller.id, via: "call" })
  const ir = makeIR({
    components: [billing, audit],
    symbols: [caller, dto, helper, outside],
    dependencies: [between, selfImport, call, within, fromDropped, elsewhere, fromOutside],
  })

  it("gives each Component its Symbols and each dependency its page lists, once", () => {
    expect(componentPageInputs(ir)).toEqual([
      {
        component: billing,
        symbols: [caller, dto],
        dependencies: [between, selfImport, call, fromOutside],
      },
      { component: audit, symbols: [helper], dependencies: [between, call, within, fromDropped] },
    ])
  })

  it("lists on each page the edges with the Component or one of its kept Symbols at an end", () => {
    const [billingPage, auditPage] = componentPageInputs(ir).map((input) =>
      sectionOf(projectComponent(input), "## Dependencies"),
    )
    expect(billingPage).toEqual([
      "## Dependencies",
      "",
      "- `billing` → `audit` (via `import`)",
      "- `billing` → `billing` (via `import`)",
      "",
      "### Symbol edges",
      "- `ts:apps/billing/a.ts#caller` → `ts:apps/audit/h.ts#helper` (via `call`)",
      "- `ts:scripts/x.ts#x` → `ts:apps/billing/a.ts#caller` (via `call`)",
      "",
    ])
    expect(auditPage).toEqual([
      "## Dependencies",
      "",
      "- `billing` → `audit` (via `import`)",
      "",
      "### Symbol edges",
      "- `ts:apps/audit/h.ts#helper` → `ts:apps/audit/h.ts#helper` (via `call`)",
      "- `ts:apps/billing/a.ts#caller` → `ts:apps/audit/h.ts#helper` (via `call`)",
      "- `ts:apps/billing/dto.ts#Dto` → `ts:apps/audit/h.ts#helper` (via `implement`)",
      "",
    ])
  })

  it("renders the pages projectComponent renders from the whole IR", () => {
    const pages = componentPageInputs(ir).map((input) => projectComponent(input))
    expect(pages).toEqual(
      ir.components.map((of) =>
        projectComponent({
          component: of,
          symbols: ir.symbols.filter((symbol) => symbol.component === of.id),
          dependencies: ir.dependencies,
        }),
      ),
    )
  })
})

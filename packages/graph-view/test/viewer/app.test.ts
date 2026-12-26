// @vitest-environment happy-dom
import {
  call,
  component,
  dependency,
  effect,
  makeDiff,
  makeIR,
  makeSymbol,
  moved,
} from "@aburi/test-support"
import type { DiffResult } from "@aburi/types"
import { describe, expect, it, vi } from "vitest"
import {
  CHUNK_SYMBOL_LIMIT,
  GRAPH_INDEX_HTML,
  GRAPH_WORKSPACE_DATA,
  graphChunkPath,
  graphDocumentOf,
} from "../../src/index"
import { createViewer } from "../../src/viewer/app"
import { LIST_LIMIT } from "../../src/viewer/parts"
import { routeHash } from "../../src/viewer/route"
import { TRACE_LIMIT } from "../../src/viewer/trace"
import {
  CONTROLLER,
  filesOf,
  INSERT,
  LEGACY,
  SEED,
  SERVICE,
  symbolsIn,
  workspaceDiff,
  workspaceIR,
} from "../fixture"

/** Puts the page `files` make in the document, its scripts left out, at `hash`. */
function showPage(files: ReadonlyMap<string, string>, hash: string): void {
  const page = new DOMParser().parseFromString(files.get(GRAPH_INDEX_HTML) ?? "", "text/html")
  document.body.replaceChildren(
    ...[...page.body.children]
      .filter(({ tagName }) => tagName !== "SCRIPT")
      .map((node) => document.importNode(node, true)),
  )
  history.replaceState(null, "", hash)
}

/**
 * Opens the view `files` make at `hash`, its data files running a task after each is asked for.
 * Answers the paths of the data files it asks for, in order.
 */
function open(
  files: ReadonlyMap<string, string>,
  hash: string = routeHash({ view: "components" }),
): string[] {
  showPage(files, hash)
  const loads: string[] = []
  const { receive } = createViewer(document, (path, settled) => {
    loads.push(path)
    setTimeout(() => {
      const contents = files.get(path)
      if (contents !== undefined) receive(graphDocumentOf(contents))
      settled()
    })
  })
  receive(graphDocumentOf(files.get(GRAPH_WORKSPACE_DATA) ?? ""))
  return loads
}

function go(hash: string): void {
  history.replaceState(null, "", hash)
  window.dispatchEvent(new HashChangeEvent("hashchange"))
}

function view(): HTMLElement {
  const main = document.getElementById("view")
  if (main === null) throw new Error("the page has no view")
  return main
}

/** The text of each element `selector` finds in `root`, its spaces collapsed. */
function texts(selector: string, root: ParentNode = view()): string[] {
  return [...root.querySelectorAll(selector)].map((element) =>
    (element.textContent ?? "").replace(/\s+/g, " ").trim(),
  )
}

function button(within: Element | null | undefined, text: string): HTMLButtonElement {
  const found = [...(within?.querySelectorAll("button") ?? [])].find(
    (candidate) => candidate.textContent === text,
  )
  if (found === undefined) throw new Error(`no ${text} button`)
  return found
}

function linkTo(id: string): HTMLAnchorElement | undefined {
  return [...view().querySelectorAll("a")].find(
    (anchor) => anchor.getAttribute("href") === routeHash({ view: "symbol", id }),
  )
}

/** Each list of a Component's dependencies, by its heading: the Components it names, or its note. */
function dependencyLists(): Record<string, string[]> {
  return Object.fromEntries(
    [...view().querySelectorAll(".columns > div")].map((column) => [
      column.querySelector("h2")?.textContent,
      texts("li > a, p.note", column),
    ]),
  )
}

const WRITE = { id: "db.write", target: "orders", plugin: "@aburi/effects-prisma" } as const

const scan = filesOf({ ir: workspaceIR(), diff: null })
const compared = (() => {
  const ir = workspaceIR()
  return filesOf({ ir, diff: workspaceDiff(ir) })
})()

describe("the graph view", () => {
  it("draws a node for each Component, an edge for each pair a dependency joins, and lists them", () => {
    open(scan)

    expect(texts("svg .node .name")).toEqual(["api", "db"])
    expect(texts("svg .node .effects")).toEqual(["db.write"])
    expect(view().querySelectorAll("svg .edge")).toHaveLength(1)
    expect(texts("svg .edge title")).toEqual(["api → db: call, import; db.write"])
    expect(texts("tbody tr td:first-child")).toEqual(["api", "db", "Symbols no Component holds"])
    expect(texts("#nav a", document)).toEqual(["Components"])
    expect(document.title).toBe("Components · aburi scan · Aburi graph")
  })

  it("leaves out of the drawing an edge a longer path implies, and says how many it left out", () => {
    const ir = makeIR({
      components: ["web", "auth", "db"].map((id) => component({ id, name: id })),
      dependencies: [
        dependency({ from: "web", to: "auth", via: "import" }),
        dependency({ from: "auth", to: "db", via: "import" }),
        dependency({ from: "web", to: "db", via: "import" }),
      ],
    })
    open(filesOf({ ir, diff: null }))

    expect(texts("svg .edge title")).toEqual(["web → auth: import", "auth → db: import"])
    expect(texts("p.meta")).toContain(
      "Each Component sits above the Components it depends on. 1 dependency another path already implies is not drawn; the table lists every one.",
    )
  })

  it("says how many files the scan gave up on", () => {
    const ir = workspaceIR()
    open(
      filesOf({
        ir: {
          ...ir,
          stats: { ...ir.stats, skippedFiles: [{ path: "src/huge.ts", reason: "over-size" }] },
        },
        diff: null,
      }),
    )

    expect(texts("p.meta")[0]).toMatch(/ · 1 file the scan gave up on, workspace\.md names it$/)
  })

  it("lists what a Component depends on apart from what uses it", () => {
    open(scan, routeHash({ view: "component", id: "db" }))

    expect(dependencyLists()).toEqual({ "Depends on": ["None."], "Used by": ["api"] })
    go(routeHash({ view: "component", id: "api" }))
    expect(dependencyLists()).toEqual({ "Depends on": ["db"], "Used by": ["None."] })
  })

  it("lists a Component's Symbols by file, once its chunk is loaded", async () => {
    open(scan, routeHash({ view: "component", id: "db" }))

    await vi.waitFor(() =>
      expect(texts(".file-group summary")).toEqual(["packages/db/src/repo.ts (2)"]),
    )
    expect(texts(".symbols li")).toEqual([
      "Repo.insert method L28–34 db.write",
      "Repo.helper method L40 dropped",
    ])
    expect(texts("h2")).toEqual(["Depends on", "Used by", "Effects its Symbols perform", "Symbols"])
  })

  it("shows the view a new address names, and marks where it is in the navigation", async () => {
    open(scan)
    go(routeHash({ view: "component", id: "api" }))

    expect(texts("h1")).toEqual(["api"])
    expect(document.title).toBe("api · aburi scan · Aburi graph")
    expect(document.querySelector("#nav a")?.getAttribute("aria-current")).toBe("page")
    await vi.waitFor(() =>
      expect(texts(".symbols li a")).toEqual(["OrdersController.create", "OrderService.place"]),
    )
  })

  it("lists the boundaries a Component is entered by, with every effect each reaches", async () => {
    open(scan, routeHash({ view: "component", id: "api" }))

    await vi.waitFor(() => expect(texts("h2")).toContain("Boundaries (1)"))
    expect(texts("table tbody td")).toEqual([
      "@Post('/orders')",
      "OrdersController.create",
      "db.write",
      "apps/api/src/routes.ts:L5",
    ])
  })

  it("lists the Symbols no Component holds", async () => {
    open(scan, routeHash({ view: "unassigned" }))

    await vi.waitFor(() => expect(texts(".symbols li a")).toEqual(["seed"]))
  })

  it("shows who calls a Symbol and whom it calls, and opens a caller onto its own callers, loading its chunk then", async () => {
    const loads = open(scan, routeHash({ view: "symbol", id: INSERT }))

    await vi.waitFor(() => expect(texts("h2")).toContain("Callers (2)"))
    expect(loads).toEqual([graphChunkPath(1)])
    const callers = view().querySelector(".columns ul.tree")
    expect(texts(".columns ul.tree > li")).toEqual([
      "▸OrderService.place apps/api/src/service.ts L20, L21",
      "▸seed scripts/seed.ts L3",
    ])
    button(callers, "▸").click()

    await vi.waitFor(() =>
      expect(callers?.querySelector("li ul a")?.getAttribute("href")).toBe(
        routeHash({ view: "symbol", id: CONTROLLER }),
      ),
    )
    expect(loads).toEqual([graphChunkPath(1), graphChunkPath(0)])
  })

  it(`lists the first ${LIST_LIMIT} callers of a Symbol, and the rest when asked`, async () => {
    const core = makeSymbol({ id: "ts:src/core.ts#core", name: "core" })
    const callers = Array.from({ length: LIST_LIMIT + 5 }, (_, at) =>
      makeSymbol({
        id: `ts:src/callers.ts#c${at}`,
        name: `c${at}`,
        calls: [call({ target: "core", line: at + 1, resolved: core.id })],
      }),
    )
    open(
      filesOf({ ir: makeIR({ symbols: [core, ...callers] }), diff: null }),
      routeHash({ view: "symbol", id: core.id }),
    )

    await vi.waitFor(() => expect(texts("h2")).toContain(`Callers (${LIST_LIMIT + 5})`))
    const list = view().querySelector(".columns ul.tree")
    expect(list?.querySelectorAll(":scope > li > a")).toHaveLength(LIST_LIMIT)
    button(list, "Show 5 more").click()
    expect(list?.querySelectorAll(":scope > li > a")).toHaveLength(LIST_LIMIT + 5)
    expect(list?.querySelector("button.more")).toBeNull()
  })

  it("lists a call that resolved to no Symbol by what it calls", async () => {
    open(scan, routeHash({ view: "symbol", id: SERVICE }))

    await vi.waitFor(() => expect(texts("h2")).toContain("Calls (2)"))
    expect(texts(".columns > div:last-child ul.tree > li")).toEqual([
      "▸Repo.insert packages/db/src/repo.ts L20, L21",
      "▸log unresolved L12",
    ])
  })

  it("traces an effect a Symbol reaches through its callees down to the Symbol that performs it", async () => {
    open(scan, routeHash({ view: "symbol", id: CONTROLLER }))

    await vi.waitFor(() => expect(view().querySelector("table")).not.toBeNull())
    button(view(), "Trace").click()

    await vi.waitFor(() =>
      expect(texts("tr.trace li").at(-1)).toBe(
        "Repo.insert packages/db/src/repo.ts performs it at L30",
      ),
    )
    expect(texts("tr.trace ul.tree > li > a")).toEqual(["OrdersController.create"])
    expect(texts("tr.trace li li > a")).toEqual(["OrderService.place", "Repo.insert"])
  })

  it(`says where a trace stops, after ${TRACE_LIMIT} Symbols`, async () => {
    const idAt = (at: number) => `ts:src/chain.ts#s${at}`
    const chain = Array.from({ length: TRACE_LIMIT + 2 }, (_, at) =>
      makeSymbol({
        id: idAt(at),
        name: `s${at}`,
        effects: [
          at === TRACE_LIMIT + 1
            ? effect({ ...WRITE, line: 1 })
            : effect({ ...WRITE, propagated: true, derivedFrom: [idAt(at + 1)] }),
        ],
      }),
    )
    open(
      filesOf({ ir: makeIR({ symbols: chain }), diff: null }),
      routeHash({ view: "symbol", id: idAt(0) }),
    )

    await vi.waitFor(() => expect(view().querySelector("table")).not.toBeNull())
    button(view(), "Trace").click()

    await vi.waitFor(() =>
      expect(texts("tr.trace li").at(-1)).toBe(
        `s${TRACE_LIMIT} src/chain.ts (not followed: the trace stops at ${TRACE_LIMIT} Symbols)`,
      ),
    )
  })

  it("finds a Symbol from the search box and opens it with Enter", async () => {
    open(scan)
    const input = document.getElementById("search") as HTMLInputElement

    input.value = "inser"
    input.dispatchEvent(new Event("input"))
    await vi.waitFor(() => expect(document.getElementById("results")?.hidden).toBe(false))
    expect(
      [...(document.getElementById("results")?.querySelectorAll("a") ?? [])].map(
        ({ title }) => title,
      ),
    ).toEqual([INSERT])
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }))

    expect(location.hash).toBe(routeHash({ view: "symbol", id: INSERT }))
  })

  it("says when a chunk could not be loaded", async () => {
    const missing = new Map(scan)
    missing.delete(graphChunkPath(1))
    open(missing, routeHash({ view: "component", id: "db" }))

    await vi.waitFor(() =>
      expect(texts(".error")).toEqual([`${graphChunkPath(1)} could not be loaded.`]),
    )
  })

  it("lists a Component's Symbols from the chunks that loaded, and says which did not", async () => {
    const ir = makeIR({
      components: [component({ id: "big", name: "big" })],
      symbols: [
        ...symbolsIn("src/a.ts", 1, "big"),
        ...symbolsIn("src/b.ts", CHUNK_SYMBOL_LIMIT, "big"),
      ],
    })
    const files = filesOf({ ir, diff: null })
    files.delete(graphChunkPath(1))
    open(files, routeHash({ view: "component", id: "big" }))

    await vi.waitFor(() =>
      expect(texts(".error")).toEqual([`${graphChunkPath(1)} could not be loaded.`]),
    )
    expect(texts(".file-group summary")).toEqual(["src/a.ts (1)"])
  })

  it("says in place of the view that the workspace's data file could not be loaded", async () => {
    showPage(scan, routeHash({ view: "components" }))

    createViewer(document, (_, settled) => setTimeout(settled)).open()

    await vi.waitFor(() =>
      expect(texts(".error")).toEqual([`${GRAPH_WORKSPACE_DATA} could not be loaded.`]),
    )
  })

  it("puts names in the page as text", () => {
    const ir = workspaceIR()
    const named = {
      ...ir,
      components: [component({ id: "api", name: "<img src=x>" }), ...ir.components.slice(1)],
    }
    open(filesOf({ ir: named, diff: null }))

    expect(view().querySelector("img")).toBeNull()
    expect(texts("tbody tr td:first-child")[0]).toBe("<img src=x>")
  })

  it("says a view of one scan has no changes to show", () => {
    open(scan, routeHash({ view: "changes" }))

    expect(texts("p.note")).toEqual([
      "This view is of one scan. `aburi diff --graph` writes one that shows what changed.",
    ])
  })

  describe("over a diff", () => {
    it("counts the changes in the navigation and marks the Components that hold them", () => {
      open(compared)

      expect(texts("#nav a", document)).toEqual(["Components", "Changes (3)"])
      expect(view().querySelectorAll("svg .node.changed")).toHaveLength(2)
    })

    it("shows what changed of a Symbol, and the Slice it is in", async () => {
      open(compared, routeHash({ view: "symbol", id: SERVICE }))

      await vi.waitFor(() => expect(texts(".change .status")).toEqual(["changed"]))
      expect(texts("p").find((text) => text.startsWith("In Slice"))).toMatch(
        /with 1 other Symbol:$/,
      )
      expect(linkTo(INSERT)).toBeDefined()
    })

    it("shows a Symbol the head no longer holds", async () => {
      open(compared, routeHash({ view: "symbol", id: LEGACY }))

      await vi.waitFor(() => expect(texts("h1")).toEqual(["oldHandler"]))
      expect(texts("p.meta")).toEqual([
        "function · in main at apps/api/src/legacy.ts:L3; HEAD holds no such Symbol.",
      ])
      expect(texts(".change .status")).toEqual(["removed"])
    })

    it("says where the base declared a Symbol that moved", async () => {
      const ir = workspaceIR()
      const after = ir.symbols.find(({ id }) => id === SERVICE)
      if (after === undefined) throw new Error(`no ${SERVICE} in the fixture`)
      const before = makeSymbol({
        id: "ts:apps/api/src/old.ts#OrderService.place",
        name: "place",
        source: {
          file: "apps/api/src/old.ts",
          startLine: 4,
          endLine: 9,
          startColumn: null,
          endColumn: null,
        },
      })
      open(
        filesOf({ ir, diff: makeDiff({ symbols: [moved(before, after)] }) }),
        routeHash({ view: "symbol", id: SERVICE }),
      )

      await vi.waitFor(() => expect(texts(".change .status")).toEqual(["moved"]))
      expect(texts(".change p.meta")).toEqual(["Moved from apps/api/src/old.ts:L4"])
    })

    it("lists the counts, the Slices with each member's status, and the removed Symbols", async () => {
      open(compared, routeHash({ view: "changes" }))

      expect(texts(".counts > span")).toEqual(["added 1", "removed 1", "changed 1"])
      await vi.waitFor(() =>
        expect(texts(".slice li")).toEqual([
          "changed OrderService.place apps/api/src/service.ts",
          "added Repo.insert packages/db/src/repo.ts",
        ]),
      )
      expect(texts("h2")).toEqual(["Changed Symbols by Component", "Slices (1)", "Removed (1)"])
      expect(linkTo(LEGACY)).toBeDefined()
      expect(linkTo(SEED)).toBeUndefined()
    })
  })

  describe("over a diff with files a scan did not read", () => {
    const LOST = "ts:apps/api/src/lost.ts#lost"
    const unread = (() => {
      const ir = workspaceIR()
      const lost = makeSymbol({
        id: LOST,
        name: "lost",
        source: {
          file: "apps/api/src/lost.ts",
          startLine: 2,
          endLine: 6,
          startColumn: null,
          endColumn: null,
        },
      })
      const diff: DiffResult = makeDiff({
        symbols: [{ status: "unknown", symbol: lost, absentFrom: "head", reason: "parse-failed" }],
        summary: { ...makeDiff().summary, unknown: 1 },
        notCompared: [
          { path: "apps/api/src/huge.ts", baseReason: "over-size", headReason: "over-size" },
          { path: "apps/api/src/gen.ts", baseReason: "over-size", headReason: "over-size" },
        ],
        partlyRead: [
          { path: "apps/api/src/half.ts", base: null, head: { errorCount: 1, firstErrorLine: 3 } },
        ],
      })
      return filesOf({ ir, diff })
    })()

    it("lists apart the Symbols whose file the head's scan did not read, and counts the files not read, or not whole", () => {
      open(unread, routeHash({ view: "changes" }))

      expect(texts("h2")).toEqual(["Slices (0)", "Not read in HEAD (1)"])
      expect(texts("p.note")).toEqual([
        "2 files neither scan read are left out of the comparison; diff.md names them.",
        "1 file with parse errors was read only in part; diff.md names it.",
        "None.",
        "The scan of HEAD did not read these Symbols' files, so the diff cannot say whether they are still there.",
      ])
      expect(linkTo(LOST)).toBeDefined()
    })

    it("says of such a Symbol that the head's scan did not read its file", async () => {
      open(unread, routeHash({ view: "symbol", id: LOST }))

      await vi.waitFor(() => expect(texts("h1")).toEqual(["lost"]))
      expect(texts("p.meta")).toEqual([
        "function · in main at apps/api/src/lost.ts:L2; the scan of HEAD did not read its file.",
      ])
      expect(texts(".change .status")).toEqual(["unknown"])
    })
  })
})

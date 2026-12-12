// @vitest-environment happy-dom
import { component } from "@aburi/test-support"
import { describe, expect, it, vi } from "vitest"
import {
  GRAPH_INDEX_HTML,
  GRAPH_WORKSPACE_DATA,
  graphChunkPath,
  graphDocumentOf,
} from "../../src/index"
import { createViewer } from "../../src/viewer/app"
import { routeHash } from "../../src/viewer/route"
import {
  CONTROLLER,
  filesOf,
  INSERT,
  LEGACY,
  SEED,
  SERVICE,
  workspaceDiff,
  workspaceIR,
} from "../fixture"

/** Opens the view `files` make at `hash`, its data files running a task after each is asked for. */
function open(
  files: ReadonlyMap<string, string>,
  hash: string = routeHash({ view: "components" }),
): void {
  const page = new DOMParser().parseFromString(files.get(GRAPH_INDEX_HTML) ?? "", "text/html")
  document.body.replaceChildren(
    ...[...page.body.children]
      .filter(({ tagName }) => tagName !== "SCRIPT")
      .map((node) => document.importNode(node, true)),
  )
  history.replaceState(null, "", hash)
  const receive = createViewer(document, (path, settled) => {
    setTimeout(() => {
      const contents = files.get(path)
      if (contents !== undefined) receive(graphDocumentOf(contents))
      settled()
    })
  })
  receive(graphDocumentOf(files.get(GRAPH_WORKSPACE_DATA) ?? ""))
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

  it("lists a Component's Symbols by file, once its chunk is loaded", async () => {
    open(scan, routeHash({ view: "component", index: 1 }))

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
    go(routeHash({ view: "component", index: 0 }))

    expect(texts("h1")).toEqual(["api"])
    expect(document.title).toBe("api · aburi scan · Aburi graph")
    expect(document.querySelector("#nav a")?.getAttribute("aria-current")).toBe("page")
    await vi.waitFor(() =>
      expect(texts(".symbols li a")).toEqual(["OrdersController.create", "OrderService.place"]),
    )
  })

  it("lists the boundaries a Component is entered by, with every effect each reaches", async () => {
    open(scan, routeHash({ view: "component", index: 0 }))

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

  it("shows who calls a Symbol and whom it calls, and opens a caller onto its own callers", async () => {
    open(scan, routeHash({ view: "symbol", id: INSERT }))

    await vi.waitFor(() => expect(texts("h2")).toContain("Callers (2)"))
    const callers = view().querySelector(".columns ul.tree")
    expect(texts(".columns ul.tree > li")).toEqual([
      "▸OrderService.place apps/api/src/service.ts L20, L21",
      "▸seed scripts/seed.ts L3",
    ])
    const serviceToggle = callers?.querySelector("li button.toggle")
    await vi.waitFor(() => expect(serviceToggle).toHaveProperty("disabled", false))
    ;(serviceToggle as HTMLButtonElement).click()

    expect(callers?.querySelector("li ul a")?.getAttribute("href")).toBe(
      routeHash({ view: "symbol", id: CONTROLLER }),
    )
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
    open(missing, routeHash({ view: "component", index: 1 }))

    await vi.waitFor(() =>
      expect(texts(".error")).toEqual([`${graphChunkPath(1)} could not be loaded.`]),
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
        "function · in main at apps/api/src/legacy.ts:L3; the head holds no such Symbol.",
      ])
      expect(texts(".change .status")).toEqual(["removed"])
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
})

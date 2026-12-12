import type { GraphDocument, GraphWorkspace } from "../model"
import { changesView } from "./changes-view"
import { componentView } from "./component-view"
import { componentsView } from "./components-view"
import { h, link } from "./dom"
import { count } from "./parts"
import { parseRoute, type Route, routeHash } from "./route"
import { qualifiedNameOf } from "./search"
import { attachSearch } from "./search-box"
import { GraphStore, type LoadScript } from "./store"
import { symbolView } from "./symbol-view"

/**
 * The viewer of `page`: takes each document a data file hands over, starts once the workspace's
 * arrives, and from then on shows the view the address's fragment names.
 */
export function createViewer(page: Document, load: LoadScript): (document: GraphDocument) => void {
  let store: GraphStore | null = null
  return (document) => {
    if (document.kind !== "workspace") {
      store?.receive(document)
      return
    }
    if (store !== null) return
    store = new GraphStore(document, load)
    start(page, store)
  }
}

function start(page: Document, store: GraphStore): void {
  const { workspace } = store
  const view = page.getElementById("view")
  const nav = page.getElementById("nav")
  const footer = page.getElementById("footer")
  const input = page.getElementById("search")
  const results = page.getElementById("results")
  if (view === null) return

  const navLinks: [Route["view"], HTMLAnchorElement][] = [
    ["components", link(routeHash({ view: "components" }), "Components")],
  ]
  if (workspace.changes !== null) {
    const total = Object.values(workspace.changes.counts).reduce((sum, n) => sum + n, 0)
    navLinks.push([
      "changes",
      link(routeHash({ view: "changes" }), `Changes (${total.toLocaleString("en")})`),
    ])
  }
  nav?.replaceChildren(...navLinks.map(([, anchor]) => anchor))
  footer?.replaceChildren(footerOf(workspace))
  if (input instanceof HTMLInputElement && results instanceof HTMLOListElement) {
    attachSearch(store, input, results, (hash) => {
      page.location.hash = hash
    })
  }

  const render = () => {
    const route = parseRoute(page.location.hash)
    const [title, content] = viewOf(store, route)
    view.replaceChildren(content)
    page.title = `${title} · ${workspace.title} · Aburi graph`
    for (const [name, anchor] of navLinks) {
      const current =
        name === route.view ||
        (name === "components" && (route.view === "component" || route.view === "unassigned"))
      if (current) anchor.setAttribute("aria-current", "page")
      else anchor.removeAttribute("aria-current")
    }
    if (route.view !== "changes" || route.slice === undefined) page.defaultView?.scrollTo(0, 0)
  }
  page.defaultView?.addEventListener("hashchange", render)
  render()
}

function viewOf(store: GraphStore, route: Route): [title: string, content: HTMLElement] {
  const { workspace } = store
  switch (route.view) {
    case "components":
      return ["Components", componentsView(workspace)]
    case "component":
      return [
        workspace.components[route.index]?.name ?? "Not found",
        componentView(store, route.index),
      ]
    case "unassigned":
      return ["No Component", componentView(store, null)]
    case "symbol":
      return [qualifiedNameOf(route.id), symbolView(store, route.id)]
    case "changes":
      return ["Changes", changesView(store, route.slice)]
  }
}

function footerOf(workspace: GraphWorkspace): HTMLElement {
  const generated = workspace.generatedAt === null ? "" : ` on ${workspace.generatedAt}`
  return h(
    "span",
    null,
    `${count(workspace.files.length, "file")} · written by ${workspace.generator}${generated}`,
  )
}

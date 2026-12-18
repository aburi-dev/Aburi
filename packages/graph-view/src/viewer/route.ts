/** What the page shows, as its address's fragment says. */
export type Route =
  | { readonly view: "components" }
  | { readonly view: "component"; readonly id: string }
  | { readonly view: "unassigned" }
  | { readonly view: "symbol"; readonly id: string }
  | { readonly view: "changes"; readonly slice?: string }

export function routeHash(route: Route): string {
  switch (route.view) {
    case "components":
      return "#/"
    case "component":
      return `#/component/${encodeURIComponent(route.id)}`
    case "unassigned":
      return "#/unassigned"
    case "symbol":
      return `#/symbol/${encodeURIComponent(route.id)}`
    case "changes":
      return route.slice === undefined
        ? "#/changes"
        : `#/changes/${encodeURIComponent(route.slice)}`
  }
}

/** The route a fragment names; the Component graph for one it does not. */
export function parseRoute(hash: string): Route {
  const [view = "", ...rest] = hash.replace(/^#\/?/, "").split("/")
  const argument = rest.join("/")
  if (view === "unassigned" && argument.length === 0) return { view }
  if (view === "component" || view === "symbol" || view === "changes") {
    if (argument.length === 0) return view === "changes" ? { view } : { view: "components" }
    let decoded: string
    try {
      decoded = decodeURIComponent(argument)
    } catch {
      return { view: "components" }
    }
    if (view === "changes") return { view, slice: decoded }
    return { view, id: decoded }
  }
  return { view: "components" }
}

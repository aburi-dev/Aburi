/** What the page shows, as its address's fragment says. */
export type Route =
  | { readonly view: "components" }
  | { readonly view: "component"; readonly index: number }
  | { readonly view: "unassigned" }
  | { readonly view: "symbol"; readonly id: string }
  | { readonly view: "changes"; readonly slice?: string }

export function routeHash(route: Route): string {
  switch (route.view) {
    case "components":
      return "#/"
    case "component":
      return `#/component/${route.index}`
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
  if (view === "component" && /^(0|[1-9][0-9]*)$/.test(argument)) {
    return { view, index: Number(argument) }
  }
  if (view === "unassigned" && argument.length === 0) return { view }
  if (view === "symbol" || view === "changes") {
    if (argument.length === 0) return view === "changes" ? { view } : { view: "components" }
    let decoded: string
    try {
      decoded = decodeURIComponent(argument)
    } catch {
      return { view: "components" }
    }
    return view === "symbol" ? { view, id: decoded } : { view, slice: decoded }
  }
  return { view: "components" }
}

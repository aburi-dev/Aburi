import type { GraphChange, GraphComponentSymbols, GraphSymbol, GraphWorkspace } from "../model"
import { chip, diffBlock, h, link, statusBadge } from "./dom"
import { routeHash } from "./route"
import { qualifiedNameOf } from "./search"

/** The most entries a list shows before it offers the rest. */
export const LIST_LIMIT = 200

/** `n` and the noun it counts, as `1 Symbol` and `3 Symbols`. */
export function count(n: number, noun: string, plural = `${noun}s`): string {
  return `${n.toLocaleString("en")} ${n === 1 ? noun : plural}`
}

export function lineRange(startLine: number, endLine: number): string {
  return startLine === endLine ? `L${startLine}` : `L${startLine}–${endLine}`
}

export function fileOf(workspace: GraphWorkspace, symbol: GraphSymbol): string {
  return workspace.files[symbol.file] ?? ""
}

/** A link to the Symbol `id`, named by its qualified name. */
export function symbolLink(id: string): HTMLAnchorElement {
  const anchor = link(routeHash({ view: "symbol", id }), qualifiedNameOf(id))
  anchor.title = id
  return anchor
}

/** The file part of a Symbol id, muted. */
export function fileNote(id: string): HTMLSpanElement | null {
  const file = /^[a-z][a-z0-9]*:([^#]+)#/.exec(id)?.[1]
  return file === undefined ? null : h("span", { class: "mono meta" }, ` ${file}`)
}

export function componentLink(workspace: GraphWorkspace, index: number | null): HTMLAnchorElement {
  if (index === null) return link(routeHash({ view: "unassigned" }), "no Component")
  return link(
    routeHash({ view: "component", index }),
    workspace.components[index]?.name ?? `#${index}`,
  )
}

/** The effects a set of Symbols performs, with how many do, the commonest first. */
export function effectCounts(
  summary: GraphComponentSymbols,
  limit: number = Number.POSITIVE_INFINITY,
): HTMLElement {
  const shown = summary.effects.slice(0, limit)
  const rest = summary.effects.length - shown.length
  return h(
    "span",
    { class: "chips" },
    ...shown.map(([id, n]) =>
      chip(`${id} × ${n}`, count(n, "Symbol performs it", "Symbols perform it")),
    ),
    rest > 0 ? h("span", { class: "meta" }, `+${rest} more`) : null,
  )
}

/** The effects a Symbol performs itself, each once. */
export function ownEffects(symbol: GraphSymbol): string[] {
  return [...new Set(symbol.effects.filter(({ via }) => via.length === 0).map(({ id }) => id))]
}

/** What a diff says of a Symbol: its status, the summary and the lines that changed. */
export function changeBlock(change: GraphChange): HTMLElement {
  return h(
    "div",
    { class: "change" },
    h("p", null, statusBadge(change.status), " ", change.summary),
    change.lines.length > 0 ? diffBlock(change.lines) : null,
  )
}

/**
 * The first `LIST_LIMIT` of `items` in `list`, then a button that adds the rest: a Symbol many others
 * call would otherwise put thousands of entries on the page at once.
 */
export function appendLimited<T>(
  list: HTMLElement,
  items: readonly T[],
  render: (item: T) => Node,
): void {
  for (const item of items.slice(0, LIST_LIMIT)) list.append(render(item))
  if (items.length <= LIST_LIMIT) return
  const more = h(
    "button",
    { type: "button", class: "more" },
    `Show ${count(items.length - LIST_LIMIT, "more")}`,
  )
  const holder = h(list.tagName === "UL" || list.tagName === "OL" ? "li" : "div", null, more)
  more.addEventListener("click", () => {
    holder.remove()
    for (const item of items.slice(LIST_LIMIT)) list.append(render(item))
  })
  list.append(holder)
}

/** A note that stands in for what failed to load. */
export function failure(error: unknown): HTMLParagraphElement {
  return h("p", { class: "note error" }, error instanceof Error ? error.message : String(error))
}

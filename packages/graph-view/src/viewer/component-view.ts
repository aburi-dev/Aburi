import type { GraphComponentSymbols, GraphSymbol } from "../model"
import { chip, h, statusBadge } from "./dom"
import {
  appendLimited,
  componentLink,
  count,
  effectCounts,
  failure,
  fileOf,
  lineRange,
  ownEffects,
  symbolLink,
} from "./parts"
import type { GraphStore } from "./store"

/** Up to this many Symbols, every file of a Component starts open. */
const OPEN_ALL_LIMIT = 300

/** A Component's dependencies, the effects it performs and its Symbols, by file; null for the Symbols no Component holds. */
export function componentView(store: GraphStore, index: number | null): HTMLElement {
  const { workspace } = store
  const component = index === null ? null : workspace.components[index]
  const summary: GraphComponentSymbols | null | undefined =
    index === null ? workspace.unassigned : component
  if (component === undefined || summary === null || summary === undefined) {
    return h(
      "section",
      null,
      h("h1", null, "Not found"),
      h("p", { class: "note" }, "The workspace holds no such Component."),
    )
  }

  const section = h(
    "section",
    null,
    h("h1", null, component?.name ?? "Symbols no Component holds"),
    component === null
      ? null
      : h(
          "p",
          { class: "meta" },
          h("span", { class: "mono" }, component.roots.join(", ")),
          " ",
          h(
            "span",
            { class: "chips" },
            ...[...component.languages, ...component.frameworks].map((name) => chip(name)),
          ),
        ),
    h(
      "p",
      { class: "meta" },
      count(summary.symbols, "Symbol"),
      workspace.changes === null ? "" : ` · ${summary.changed.toLocaleString("en")} changed`,
    ),
  )

  if (index !== null) {
    const out = workspace.edges.filter(({ from }) => from === index)
    const into = workspace.edges.filter(({ to }) => to === index)
    if (out.length > 0 || into.length > 0) {
      section.append(
        h(
          "div",
          { class: "columns" },
          dependencyList(
            "Depends on",
            out.map((edge) => ({ ...edge, other: edge.to })),
          ),
          dependencyList(
            "Used by",
            into.map((edge) => ({ ...edge, other: edge.from })),
          ),
        ),
      )
    }
  }
  if (summary.effects.length > 0)
    section.append(h("h2", null, "Effects its Symbols perform"), effectCounts(summary))

  const boundaries = h("div", null)
  const holder = h(
    "div",
    null,
    h("p", { class: "note" }, `Loading ${count(summary.symbols, "Symbol")}…`),
  )
  section.append(boundaries, h("h2", null, "Symbols"), holder)
  // Each chunk on its own account: one that fails takes nothing from those that loaded.
  void Promise.allSettled(summary.chunks.map((chunk) => store.chunk(chunk))).then((settled) => {
    const symbols = settled.flatMap((outcome) =>
      outcome.status === "fulfilled"
        ? outcome.value.symbols.filter((symbol) => symbol.component === index)
        : [],
    )
    const failures = settled.flatMap((outcome) =>
      outcome.status === "rejected" ? [failure(outcome.reason)] : [],
    )
    const entries = symbols.filter((symbol) => symbol.boundaries.length > 0 && !symbol.dropped)
    if (entries.length > 0) {
      boundaries.replaceChildren(
        h("h2", null, `Boundaries (${entries.length})`),
        boundaryTable(store, entries),
      )
    }
    holder.replaceChildren(...failures, symbolsByFile(store, symbols, summary.changed))
  })
  return section

  function dependencyList(
    title: string,
    edges: readonly {
      readonly other: number
      readonly via: readonly string[]
      readonly effects: readonly string[]
    }[],
  ): HTMLElement {
    const list = h("ul", { class: "plain" })
    for (const edge of edges) {
      list.append(
        h(
          "li",
          null,
          componentLink(workspace, edge.other),
          " ",
          h(
            "span",
            { class: "chips" },
            ...edge.via.map((via) => chip(via)),
            ...edge.effects.map((effect) => chip(effect)),
          ),
        ),
      )
    }
    return h(
      "div",
      null,
      h("h2", null, title),
      edges.length > 0 ? list : h("p", { class: "note" }, "None."),
    )
  }
}

function symbolsByFile(
  store: GraphStore,
  symbols: readonly GraphSymbol[],
  changed: number,
): HTMLElement {
  const container = h("div", null)
  const files = h("div", null)
  const render = (onlyChanged: boolean) => {
    const byFile = new Map<string, GraphSymbol[]>()
    for (const symbol of symbols) {
      if (onlyChanged && symbol.change === null) continue
      const file = fileOf(store.workspace, symbol)
      const inFile = byFile.get(file)
      if (inFile === undefined) byFile.set(file, [symbol])
      else inFile.push(symbol)
    }
    const shown = [...byFile.values()].reduce((sum, inFile) => sum + inFile.length, 0)
    const open = onlyChanged || shown <= OPEN_ALL_LIMIT
    files.replaceChildren(
      ...[...byFile].map(([file, inFile]) =>
        fileGroup(
          file,
          inFile.sort((a, b) => a.startLine - b.startLine),
          open,
        ),
      ),
    )
    if (byFile.size === 0) files.append(h("p", { class: "note" }, "No Symbol."))
  }
  if (changed > 0) {
    const toggle = h("input", { type: "checkbox" })
    toggle.addEventListener("change", () => render(toggle.checked))
    container.append(
      h("label", { class: "filter" }, toggle, ` Only the ${changed.toLocaleString("en")} changed`),
    )
  }
  container.append(files)
  render(false)
  return container
}

/** A file's Symbols, rendered the first time the group opens. */
function fileGroup(file: string, symbols: readonly GraphSymbol[], open: boolean): HTMLElement {
  const list = h("ul", { class: "plain symbols" })
  const group = h(
    "details",
    { class: "file-group" },
    h(
      "summary",
      null,
      h("span", { class: "mono" }, file),
      " ",
      h("span", { class: "meta" }, `(${symbols.length})`),
    ),
    list,
  )
  let rendered = false
  const renderList = () => {
    if (rendered) return
    rendered = true
    appendLimited(list, symbols, symbolRow)
  }
  group.addEventListener("toggle", () => {
    if (group.open) renderList()
  })
  if (open) {
    group.open = true
    renderList()
  }
  return group
}

function symbolRow(symbol: GraphSymbol): HTMLElement {
  return h(
    "li",
    { class: symbol.dropped ? "dropped" : undefined },
    symbolLink(symbol.id),
    " ",
    h("span", { class: "kind" }, symbol.extKind ?? symbol.kind),
    " ",
    h("span", { class: "line" }, lineRange(symbol.startLine, symbol.endLine)),
    " ",
    h(
      "span",
      { class: "chips" },
      symbol.change === null ? null : statusBadge(symbol.change.status),
      symbol.dropped ? chip("dropped", symbol.dropReason ?? undefined) : null,
      ...symbol.boundaries.map((boundary) => chip(boundary, "A boundary")),
      ...ownEffects(symbol).map((effect) => chip(effect)),
    ),
  )
}

/** The Symbols a route, a handler or a job enters by, and every effect each reaches. */
function boundaryTable(store: GraphStore, symbols: readonly GraphSymbol[]): HTMLElement {
  const body = h("tbody", null)
  appendLimited(body, symbols, (symbol) =>
    h(
      "tr",
      null,
      h(
        "td",
        null,
        h("span", { class: "chips" }, ...symbol.boundaries.map((boundary) => chip(boundary))),
      ),
      h("td", null, symbolLink(symbol.id)),
      h(
        "td",
        null,
        h(
          "span",
          { class: "chips" },
          ...[...new Set(symbol.effects.map(({ id }) => id))].map((id) => chip(id)),
        ),
      ),
      h("td", { class: "mono" }, `${fileOf(store.workspace, symbol)}:L${symbol.startLine}`),
    ),
  )
  return h(
    "table",
    null,
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        h("th", null, "Boundary"),
        h("th", null, "Symbol"),
        h("th", null, "Effects it reaches"),
        h("th", null, "Where"),
      ),
    ),
    body,
  )
}

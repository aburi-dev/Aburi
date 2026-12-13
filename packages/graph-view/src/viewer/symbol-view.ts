import type { GraphAbsent, GraphSymbol } from "../model"
import { chip, h, link } from "./dom"
import {
  appendLimited,
  changeBlock,
  componentLink,
  count,
  failure,
  fileNote,
  fileOf,
  lineRange,
  symbolLink,
} from "./parts"
import { routeHash } from "./route"
import { qualifiedNameOf } from "./search"
import type { GraphStore } from "./store"
import { TRACE_LIMIT, type TraceStep, traceEffect } from "./trace"

/** The Symbol `id`: its change, its effects and how it reaches them, and who calls it and whom it calls. */
export function symbolView(store: GraphStore, id: string): HTMLElement {
  const section = h("section", null, h("p", { class: "note" }, "Loading…"))
  store
    .symbol(id)
    .then((symbol) => {
      if (symbol !== null) {
        section.replaceChildren(...symbolParts(store, symbol))
        return
      }
      const absent = store.workspace.changes?.absent.find((entry) => entry.id === id)
      section.replaceChildren(
        ...(absent === undefined
          ? [
              h("h1", null, qualifiedNameOf(id)),
              h("p", { class: "note" }, "The workspace holds no Symbol with this id."),
            ]
          : absentParts(store, absent)),
      )
    })
    .catch((error: unknown) => section.replaceChildren(failure(error)))
  return section
}

function symbolParts(store: GraphStore, symbol: GraphSymbol): Node[] {
  const { workspace } = store
  const parts: Node[] = [
    h("h1", null, qualifiedNameOf(symbol.id)),
    h(
      "p",
      { class: "meta" },
      h("span", { class: "kind" }, symbol.extKind ?? symbol.kind),
      ` · ${symbol.visibility} · `,
      h(
        "span",
        { class: "mono" },
        `${fileOf(workspace, symbol)}:${lineRange(symbol.startLine, symbol.endLine)}`,
      ),
      " · ",
      componentLink(workspace, symbol.component),
    ),
  ]
  if (symbol.dropped || symbol.boundaries.length > 0) {
    parts.push(
      h(
        "p",
        { class: "chips" },
        symbol.dropped ? chip(`dropped: ${symbol.dropReason ?? "decoration"}`) : null,
        ...symbol.boundaries.map((boundary) => chip(boundary, "A boundary")),
      ),
    )
  }
  if (symbol.change !== null) {
    parts.push(h("h2", null, "Change"), changeBlock(symbol.change))
    const slice = workspace.changes?.slices.find(({ id }) => id === symbol.slice)
    if (slice !== undefined) {
      const others = slice.members.filter((member) => member !== symbol.id)
      const list = h("ul", { class: "plain" })
      appendLimited(list, others, (member) => h("li", null, symbolLink(member), fileNote(member)))
      parts.push(
        h(
          "p",
          null,
          "In ",
          link(routeHash({ view: "changes", slice: slice.id }), `Slice ${slice.id}`),
          others.length > 0 ? ` with ${count(others.length, "other Symbol")}:` : ", alone.",
        ),
        list,
      )
    }
  }
  parts.push(h("h2", null, "Effects"), effectsTable(store, symbol))
  parts.push(
    h(
      "div",
      { class: "columns" },
      h(
        "div",
        null,
        h("h2", null, `Callers (${symbol.callers.length})`),
        callTree(store, symbol, "callers"),
      ),
      h(
        "div",
        null,
        h("h2", null, `Calls (${calleesOf(symbol).length})`),
        callTree(store, symbol, "callees"),
      ),
    ),
  )
  return parts
}

function absentParts(store: GraphStore, absent: GraphAbsent): Node[] {
  const base = store.workspace.changes?.base ?? "the base"
  const head = store.workspace.changes?.head ?? "the head"
  return [
    h("h1", null, qualifiedNameOf(absent.id)),
    h(
      "p",
      { class: "meta" },
      h("span", { class: "kind" }, absent.kind),
      ` · in ${base} at `,
      h("span", { class: "mono" }, `${absent.file}:L${absent.line}`),
      absent.change.status === "removed"
        ? `; ${head} holds no such Symbol.`
        : `; the scan of ${head} did not read its file.`,
    ),
    h("h2", null, "Change"),
    changeBlock(absent.change),
  ]
}

function effectsTable(store: GraphStore, symbol: GraphSymbol): HTMLElement {
  if (symbol.effects.length === 0) return h("p", { class: "note" }, "None.")
  const body = h("tbody", null)
  for (const effect of symbol.effects) {
    const how = h("td", null)
    const row = h(
      "tr",
      null,
      h("td", null, chip(effect.id)),
      h("td", { class: "mono" }, effect.target),
      h("td", null, effect.confidence),
      how,
    )
    body.append(row)
    if (effect.via.length === 0) {
      how.append(effect.line === null ? "performs it" : `performs it at L${effect.line}`)
      continue
    }
    const trace = h("tr", { class: "trace", hidden: "" }, h("td", { colspan: "4" }))
    const button = h("button", { type: "button", class: "more", "aria-expanded": "false" }, "Trace")
    let traced = false
    button.addEventListener("click", () => {
      const expanded = button.getAttribute("aria-expanded") !== "true"
      button.setAttribute("aria-expanded", String(expanded))
      trace.hidden = !expanded
      if (!expanded || traced) return
      traced = true
      const cell = trace.firstElementChild
      cell?.replaceChildren(h("p", { class: "note" }, "Tracing…"))
      traceEffect(symbol, effect, (callee) => store.symbol(callee))
        .then((step) => cell?.replaceChildren(traceTree(store, step)))
        .catch((error: unknown) => {
          traced = false
          cell?.replaceChildren(failure(error))
        })
    })
    how.append(
      "through ",
      ...effect.via.flatMap((callee, at) => [at > 0 ? ", " : "", symbolLink(callee)]),
      " ",
      button,
    )
    body.append(trace)
  }
  return h(
    "table",
    null,
    h(
      "thead",
      null,
      h(
        "tr",
        null,
        h("th", null, "Effect"),
        h("th", null, "Target"),
        h("th", null, "Confidence"),
        h("th", null, "How"),
      ),
    ),
    body,
  )
}

/** The way a trace runs from the Symbol to the ones that perform the effect, a callee per level. */
function traceTree(store: GraphStore, root: TraceStep): HTMLElement {
  const item = (step: TraceStep): HTMLElement => {
    const performs = step.effect !== null && step.effect.via.length === 0
    const line = step.effect?.line ?? null
    const where =
      step.symbol === null
        ? h("span", { class: "meta" }, " (not in this view)")
        : h("span", { class: "mono meta" }, ` ${fileOf(store.workspace, step.symbol)}`)
    const what = step.repeated
      ? h("span", { class: "meta" }, " (followed above)")
      : step.cut
        ? h("span", { class: "meta" }, ` (not followed: the trace stops at ${TRACE_LIMIT} Symbols)`)
        : performs
          ? h("span", null, line === null ? " performs it" : ` performs it at L${line}`)
          : null
    const li = h("li", null, symbolLink(step.id), where, what)
    if (step.via.length > 0) li.append(h("ul", null, ...step.via.map(item)))
    return li
  }
  return h("ul", { class: "tree" }, item(root))
}

interface CallEntry {
  /** The Symbol, or null for a call that resolved to none. */
  readonly id: string | null
  readonly target: string
  readonly lines: readonly number[]
  /** How many entries opening it shows: the Symbol's own callers, or its own calls. */
  readonly next: number
}

function calleesOf(symbol: GraphSymbol): CallEntry[] {
  const byKey = new Map<
    string,
    { id: string | null; target: string; lines: number[]; next: number }
  >()
  for (const call of symbol.calls) {
    const key = call.to ?? `?${call.target}`
    const entry = byKey.get(key)
    if (entry === undefined)
      byKey.set(key, { id: call.to, target: call.target, lines: [call.line], next: call.calls })
    else if (!entry.lines.includes(call.line)) entry.lines.push(call.line)
  }
  return [...byKey.values()].map((entry) => ({
    ...entry,
    lines: entry.lines.sort((a, b) => a - b),
  }))
}

function entriesOf(symbol: GraphSymbol, direction: "callers" | "callees"): CallEntry[] {
  return direction === "callers"
    ? symbol.callers.map(({ from, lines, callers }) => ({
        id: from,
        target: from,
        lines,
        next: callers,
      }))
    : calleesOf(symbol)
}

/**
 * The Symbols that call `root`, or that it calls, each opening onto its own: loaded a level at a time,
 * and ending where a Symbol returns to one above it.
 */
function callTree(
  store: GraphStore,
  root: GraphSymbol,
  direction: "callers" | "callees",
): HTMLElement {
  const entries = entriesOf(root, direction)
  if (entries.length === 0) return h("p", { class: "note" }, "None.")
  const list = h("ul", { class: "tree" })
  fillLevel(store, list, entries, direction, new Set([root.id]))
  return list
}

function fillLevel(
  store: GraphStore,
  list: HTMLElement,
  entries: readonly CallEntry[],
  direction: "callers" | "callees",
  ancestors: ReadonlySet<string>,
): void {
  appendLimited(list, entries, (entry) => callItem(store, entry, direction, ancestors))
}

function callItem(
  store: GraphStore,
  entry: CallEntry,
  direction: "callers" | "callees",
  ancestors: ReadonlySet<string>,
): HTMLElement {
  const lines = h("span", { class: "line" }, ` ${entry.lines.map((line) => `L${line}`).join(", ")}`)
  const toggle = h(
    "button",
    { type: "button", class: "toggle", "aria-expanded": "false", disabled: "" },
    "▸",
  )
  if (entry.id === null) {
    return h(
      "li",
      null,
      toggle,
      h("span", { class: "mono" }, entry.target),
      " ",
      chip("unresolved"),
      lines,
    )
  }
  const id = entry.id
  const li = h("li", null, toggle, symbolLink(id), fileNote(id), lines)
  if (ancestors.has(id)) {
    li.append(" ", chip("recursive", "Already above in this tree"))
    return li
  }
  if (entry.next === 0) return li
  // The chunk that holds the Symbol is loaded on the first click, not to draw the toggle.
  let children: HTMLElement | null = null
  let loading = false
  toggle.disabled = false
  toggle.addEventListener("click", () => {
    if (loading) return
    const expanded = toggle.getAttribute("aria-expanded") !== "true"
    const show = (list: HTMLElement) => {
      toggle.setAttribute("aria-expanded", String(expanded))
      toggle.textContent = expanded ? "▾" : "▸"
      list.hidden = !expanded
    }
    if (children !== null) {
      show(children)
      return
    }
    loading = true
    store
      .symbol(id)
      .then((symbol) => {
        const list = h("ul", null)
        fillLevel(
          store,
          list,
          symbol === null ? [] : entriesOf(symbol, direction),
          direction,
          new Set([...ancestors, id]),
        )
        children = list
        li.querySelector(":scope > .error")?.remove()
        li.append(list)
        show(list)
      })
      .catch((error: unknown) => {
        li.querySelector(":scope > .error")?.remove()
        li.append(failure(error))
      })
      .finally(() => {
        loading = false
      })
  })
  return li
}

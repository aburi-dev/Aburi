import type { GraphRemoved, GraphSymbol } from "../model"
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
import { type TraceStep, traceEffect } from "./trace"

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
      const removed = store.workspace.changes?.removed.find((entry) => entry.id === id)
      section.replaceChildren(
        ...(removed === undefined
          ? [
              h("h1", null, qualifiedNameOf(id)),
              h("p", { class: "note" }, "The workspace holds no Symbol with this id."),
            ]
          : removedParts(store, removed)),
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

function removedParts(store: GraphStore, removed: GraphRemoved): Node[] {
  const base = store.workspace.changes?.base ?? "the base"
  return [
    h("h1", null, qualifiedNameOf(removed.id)),
    h(
      "p",
      { class: "meta" },
      h("span", { class: "kind" }, removed.kind),
      ` · in ${base} at `,
      h("span", { class: "mono" }, `${removed.file}:L${removed.line}`),
      "; the head holds no such Symbol.",
    ),
    h("h2", null, "Change"),
    changeBlock(removed.change),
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
}

function calleesOf(symbol: GraphSymbol): CallEntry[] {
  const byKey = new Map<string, { id: string | null; target: string; lines: number[] }>()
  for (const call of symbol.calls) {
    const key = call.to ?? `?${call.target}`
    const entry = byKey.get(key)
    if (entry === undefined)
      byKey.set(key, { id: call.to, target: call.target, lines: [call.line] })
    else if (!entry.lines.includes(call.line)) entry.lines.push(call.line)
  }
  return [...byKey.values()].map((entry) => ({
    ...entry,
    lines: entry.lines.sort((a, b) => a - b),
  }))
}

function entriesOf(symbol: GraphSymbol, direction: "callers" | "callees"): CallEntry[] {
  return direction === "callers"
    ? symbol.callers.map(({ from, lines }) => ({ id: from, target: from, lines }))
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
  let children: HTMLElement | null = null
  store
    .symbol(id)
    .then((symbol) => {
      const next = symbol === null ? [] : entriesOf(symbol, direction)
      if (next.length === 0) return
      toggle.disabled = false
      toggle.addEventListener("click", () => {
        const expanded = toggle.getAttribute("aria-expanded") !== "true"
        toggle.setAttribute("aria-expanded", String(expanded))
        toggle.textContent = expanded ? "▾" : "▸"
        if (children === null) {
          children = h("ul", null)
          fillLevel(store, children, next, direction, new Set([...ancestors, id]))
          li.append(children)
        }
        children.hidden = !expanded
      })
    })
    .catch(() => {
      li.append(h("span", { class: "meta" }, " (could not be loaded)"))
    })
  return li
}

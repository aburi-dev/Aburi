import type { GraphChangeCounts, GraphRemoved } from "../model"
import { h, statusBadge } from "./dom"
import { appendLimited, componentLink, count, fileNote, symbolLink } from "./parts"
import type { GraphStore } from "./store"

const STATUS_COUNTS: readonly (readonly [status: string, key: keyof GraphChangeCounts])[] = [
  ["added", "added"],
  ["removed", "removed"],
  ["changed", "changed"],
  ["moved", "moved"],
  ["moved+changed", "movedChanged"],
  ["dropped-toggled", "droppedToggled"],
  ["unknown", "unknown"],
]

/** What the diff found: its counts, the changed Symbols each Component holds, the Slices and the removed Symbols. */
export function changesView(store: GraphStore, slice: string | undefined): HTMLElement {
  const { workspace } = store
  const changes = workspace.changes
  if (changes === null) {
    return h(
      "section",
      null,
      h("h1", null, "Changes"),
      h(
        "p",
        { class: "note" },
        "This view is of one scan. `aburi diff --graph` writes one that shows what changed.",
      ),
    )
  }
  const section = h(
    "section",
    null,
    h("h1", null, "Changes"),
    h("p", { class: "meta mono" }, `${changes.base}..${changes.head}`),
    h(
      "p",
      { class: "counts" },
      ...STATUS_COUNTS.flatMap(([status, key]) =>
        changes.counts[key] > 0
          ? [h("span", null, statusBadge(status), ` ${changes.counts[key].toLocaleString("en")}`)]
          : [],
      ),
    ),
  )

  const touched = workspace.components.flatMap((component, index) =>
    component.changed > 0 ? [{ index, component }] : [],
  )
  if (touched.length > 0 || (workspace.unassigned?.changed ?? 0) > 0) {
    const body = h("tbody", null)
    for (const { index, component } of touched) {
      body.append(
        h(
          "tr",
          null,
          h("td", null, componentLink(workspace, index)),
          h("td", { class: "number" }, String(component.changed)),
        ),
      )
    }
    const unassigned = workspace.unassigned
    if (unassigned !== null && unassigned.changed > 0) {
      body.append(
        h(
          "tr",
          null,
          h("td", null, componentLink(workspace, null)),
          h("td", { class: "number" }, String(unassigned.changed)),
        ),
      )
    }
    section.append(
      h("h2", null, "Changed Symbols by Component"),
      h(
        "table",
        null,
        h(
          "thead",
          null,
          h("tr", null, h("th", null, "Component"), h("th", { class: "number" }, "Changed")),
        ),
        body,
      ),
    )
  }

  section.append(h("h2", null, `Slices (${changes.slices.length})`))
  if (changes.slices.length === 0) section.append(h("p", { class: "note" }, "None."))
  const removed = new Map(changes.removed.map((entry) => [entry.id, entry]))
  let target: HTMLElement | null = null
  for (const { id, members } of changes.slices) {
    const list = h("ul", { class: "plain" })
    appendLimited(list, members, (member) => memberItem(store, removed, member))
    const block = h(
      "div",
      { class: id === slice ? "slice target" : "slice", id: `slice-${id}` },
      h("h3", null, `Slice ${id} · ${count(members.length, "Symbol")}`),
      list,
    )
    if (id === slice) target = block
    section.append(block)
  }
  if (target !== null) {
    const scrolled = target
    requestAnimationFrame(() => scrolled.scrollIntoView({ block: "start" }))
  }

  if (changes.removed.length > 0) {
    const body = h("tbody", null)
    appendLimited(body, changes.removed, (entry) =>
      h(
        "tr",
        null,
        h("td", null, symbolLink(entry.id)),
        h("td", { class: "kind" }, entry.kind),
        h("td", { class: "mono" }, `${entry.file}:L${entry.line}`),
        h("td", null, entry.change.summary),
      ),
    )
    section.append(
      h("h2", null, `Removed (${changes.removed.length})`),
      h(
        "table",
        null,
        h(
          "thead",
          null,
          h(
            "tr",
            null,
            h("th", null, "Symbol"),
            h("th", null, "Kind"),
            h("th", null, `In ${changes.base}`),
            h("th", null, "Change"),
          ),
        ),
        body,
      ),
    )
  }
  return section
}

/** A Slice member, its status added once its chunk is loaded. */
function memberItem(
  store: GraphStore,
  removed: ReadonlyMap<string, GraphRemoved>,
  id: string,
): HTMLElement {
  const status = h("span", null)
  const gone = removed.get(id)
  if (gone !== undefined) status.append(statusBadge(gone.change.status), " ")
  else {
    store
      .symbol(id)
      .then((symbol) => {
        const change = symbol?.change ?? null
        if (change !== null) status.append(statusBadge(change.status), " ")
      })
      .catch(() => status.append(h("span", { class: "meta" }, "(not loaded) ")))
  }
  return h("li", null, status, symbolLink(id), fileNote(id))
}

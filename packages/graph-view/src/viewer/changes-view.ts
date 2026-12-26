import type { SymbolChangeStatus } from "@aburi/types"
import type { GraphAbsent, GraphChangeCounts } from "../model"
import { h, statusBadge } from "./dom"
import { appendLimited, componentLink, count, fileNote, symbolLink } from "./parts"
import type { GraphStore } from "./store"

// A Record, so that a status the schema adds is a compile error until it is counted here.
const COUNT_OF: Readonly<Record<SymbolChangeStatus, keyof GraphChangeCounts>> = {
  added: "added",
  removed: "removed",
  changed: "changed",
  moved: "moved",
  "moved+changed": "movedChanged",
  "dropped-toggled": "droppedToggled",
  unknown: "unknown",
}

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
      ...Object.entries(COUNT_OF).flatMap(([status, key]) =>
        changes.counts[key] > 0
          ? [h("span", null, statusBadge(status), ` ${changes.counts[key].toLocaleString("en")}`)]
          : [],
      ),
    ),
    changes.notCompared > 0
      ? h(
          "p",
          { class: "note" },
          `${count(changes.notCompared, "file")} neither scan read ${changes.notCompared === 1 ? "is" : "are"} left out of the comparison; diff.md names ${changes.notCompared === 1 ? "it" : "them"}.`,
        )
      : null,
    changes.partlyRead > 0
      ? h(
          "p",
          { class: "note" },
          `${count(changes.partlyRead, "file")} with parse errors ${changes.partlyRead === 1 ? "was" : "were"} read only in part; diff.md names ${changes.partlyRead === 1 ? "it" : "them"}.`,
        )
      : null,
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
  const absent = new Map(changes.absent.map((entry) => [entry.id, entry]))
  let target: HTMLElement | null = null
  for (const { id, members } of changes.slices) {
    const list = h("ul", { class: "plain" })
    appendLimited(list, members, (member) => memberItem(store, absent, member))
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

  const removed = changes.absent.filter(({ change }) => change.status === "removed")
  const unread = changes.absent.filter(({ change }) => change.status !== "removed")
  if (removed.length > 0) {
    section.append(h("h2", null, `Removed (${removed.length})`), absentTable(changes.base, removed))
  }
  if (unread.length > 0) {
    section.append(
      h("h2", null, `Not read in ${changes.head} (${unread.length})`),
      h(
        "p",
        { class: "note" },
        `The scan of ${changes.head} did not read these Symbols' files, so the diff cannot say whether they are still there.`,
      ),
      absentTable(changes.base, unread),
    )
  }
  return section
}

/** Symbols the head holds none of, as the base declared them. */
function absentTable(base: string, entries: readonly GraphAbsent[]): HTMLElement {
  const body = h("tbody", null)
  appendLimited(body, entries, (entry) =>
    h(
      "tr",
      null,
      h("td", null, statusBadge(entry.change.status), " ", symbolLink(entry.id)),
      h("td", { class: "kind" }, entry.kind),
      h("td", { class: "mono" }, `${entry.file}:L${entry.line}`),
      h("td", null, entry.change.summary),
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
        h("th", null, "Symbol"),
        h("th", null, "Kind"),
        h("th", null, `In ${base}`),
        h("th", null, "Change"),
      ),
    ),
    body,
  )
}

/** A Slice member, its status added once its chunk is loaded. */
function memberItem(
  store: GraphStore,
  absent: ReadonlyMap<string, GraphAbsent>,
  id: string,
): HTMLElement {
  const status = h("span", null)
  const gone = absent.get(id)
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
